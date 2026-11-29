/**
 * Reactive Live EEG session store:
 *   - Web-first transports (JS Mock, Web Bluetooth, Web Serial, WebSocket)
 *   - Multi-family placement & montage (10-20 Scalp, Octopus-16 Honeycomb Patch,
 *     PiEEG XR-8, PiEEG XR-16) + interactive 3D click-on-brain placement
 *   - Real-time DSP (Hampel, Butterworth bandpass, IIR notch, FFT/PSD, quality)
 *   - Live waveform buffer, event markers, and CSV export
 *   - Throttled ~8 Hz cortical heatmap + 3D marker updates via `engine.liveEeg`
 */

import {
  EegSignalProcessor,
  type BandPowers,
  type ChannelQuality,
  type MetricId,
} from '../core/eeg/dsp.ts';
import type { MockPreset } from '../core/eeg/mock.ts';
import {
  OCTOPUS_ANCHORS,
  defaultMontage,
  defaultOctopusPatch,
  defaultSigmaForMontage,
  nearestNamedSite,
  resolveMontage,
  type ChannelOverrides,
  type ElectrodeSite,
  type MontageKind,
  type OctopusAnchorId,
  type OctopusPatchConfig,
} from '../core/eeg/montage.ts';
import type { ColourScale } from '../core/user-map/display.ts';
import {
  connectBleTransport,
  connectMockTransport,
  connectSerialTransport,
  connectWebSocketTransport,
  type ActiveTransport,
  type BleDeviceKind,
  type TransportCallbacks,
  type TransportKind,
} from '../eeg/transports.ts';
import type { EngineLiveEeg } from '../engine/api.ts';
import type { SurfaceColor, Vec3 } from '../types/index.ts';

export type LiveEegStatus = 'disconnected' | 'connecting' | 'connected' | 'error';
export type ClickPlaceTarget = null | 'patch' | number;

export interface EventMarker {
  readonly timeSec: number;
  readonly sampleIndex: number;
  readonly label: string;
}

const UPDATE_INTERVAL_MS = 125; // 8 Hz heatmap & analysis refresh
const OVERRIDE_PREFIX = 'atlas:live-eeg-placement:v2:';
const OCTOPUS_PATCH_KEY = 'atlas:live-eeg-octopus-patch:v1';

function loadOverrides(kind: MontageKind, numChannels: number): ChannelOverrides {
  try {
    const raw = localStorage.getItem(`${OVERRIDE_PREFIX}${kind}:${numChannels}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as ChannelOverrides;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveOverrides(kind: MontageKind, numChannels: number, overrides: ChannelOverrides): void {
  try {
    localStorage.setItem(`${OVERRIDE_PREFIX}${kind}:${numChannels}`, JSON.stringify(overrides));
  } catch {
    // Ignore storage quota errors.
  }
}

function loadOctopusPatch(): OctopusPatchConfig {
  try {
    const raw = localStorage.getItem(OCTOPUS_PATCH_KEY);
    if (!raw) return defaultOctopusPatch();
    const parsed = JSON.parse(raw) as Partial<OctopusPatchConfig>;
    const base = defaultOctopusPatch();
    return {
      anchor: parsed.anchor ?? base.anchor,
      centerDir: Array.isArray(parsed.centerDir) && parsed.centerDir.length === 3 ? (parsed.centerDir as Vec3) : base.centerDir,
      rotationDeg: typeof parsed.rotationDeg === 'number' ? parsed.rotationDeg : base.rotationDeg,
      radiusDeg: typeof parsed.radiusDeg === 'number' ? parsed.radiusDeg : base.radiusDeg,
    };
  } catch {
    return defaultOctopusPatch();
  }
}

function saveOctopusPatch(patch: OctopusPatchConfig): void {
  try {
    localStorage.setItem(OCTOPUS_PATCH_KEY, JSON.stringify(patch));
  } catch {
    // Ignore storage quota errors.
  }
}

export function createLiveEegStore({
  engine,
  display,
}: {
  engine: EngineLiveEeg;
  display: { readonly color: SurfaceColor; setColor(color: SurfaceColor): void };
}) {
  let status = $state<LiveEegStatus>('disconnected');
  let sourceKind = $state<TransportKind>('mock');
  let bleDevice = $state<BleDeviceKind>('octopus-16');
  let wsUrl = $state('ws://localhost:1616');
  let mockChannels = $state<8 | 16 | 32>(16);
  let mockPreset = $state<MockPreset>('alpha');

  let deviceName = $state('');
  let sampleRate = $state(250);
  let numChannels = $state(16);
  let errorMessage = $state<string | null>(null);

  // Montage & placement
  let montageKind = $state<MontageKind>('octopus');
  let octopusPatch = $state<OctopusPatchConfig>(loadOctopusPatch());
  let overrides = $state<ChannelOverrides>(loadOverrides('octopus', 16));
  let montage = $state<ElectrodeSite[]>(
    resolveMontage(16, 'octopus', loadOctopusPatch(), loadOverrides('octopus', 16)),
  );
  let clickPlaceTarget = $state<ClickPlaceTarget>(null);
  let lastPlacedRegion = $state<string | null>(null);
  let selectedChannel = $state<number | null>(null);

  // Heatmap & display
  let metric = $state<MetricId>('alpha');
  let colours = $state<ColourScale>('red-yellow');
  let opacity = $state(0.9);
  let sigmaMm = $state(defaultSigmaForMontage('octopus', 16));
  let autoScale = $state(true);
  let manualMax = $state(40);
  let showMarkers = $state(true);
  let paused = $state(false);
  let workbenchOpen = $state(false);

  // DSP filter settings
  let filterEnabled = $state(true);
  let hampelEnabled = $state(true);
  let lowcut = $state(1.0);
  let highcut = $state(40.0);
  let notchHz = $state<50 | 60 | null>(60);

  // Live metrics & telemetry
  let channelValues = $state<number[]>(new Array(16).fill(0));
  let rmsValues = $state<number[]>(new Array(16).fill(0));
  let bandPowers = $state<BandPowers[]>(
    Array.from({ length: 16 }, () => ({ delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 })),
  );
  let dominantFreqs = $state<number[]>(new Array(16).fill(0));
  let quality = $state<ChannelQuality[]>(new Array(16).fill('good'));
  let meanPsd = $state<Float64Array>(new Float64Array(128));
  let freqRes = $state(250 / 256);
  let currentMax = $state(40);
  let sampleCount = $state(0);
  let samplesPerSec = $state(0);

  // Recording & markers
  let recording = $state(false);
  let recordedCount = $state(0);
  let markers = $state<EventMarker[]>([]);
  let recordedRows: { tSec: number; channels: number[] }[] = [];
  let recordStartTime = 0;

  let transport: ActiveTransport | null = null;
  let processor: EegSignalProcessor | null = null;
  let renderTimer: ReturnType<typeof setInterval> | null = null;
  let heldColor: SurfaceColor | null = null;
  let smoothedMin = 0;
  let smoothedPeak = 20;
  let rateWindowSamples = 0;
  let rateWindowStart = 0;

  function acquireTissueColor(): void {
    if (heldColor !== null || display.color === 'tissue' || display.color === 'mri') return;
    heldColor = display.color;
    display.setColor('tissue');
  }

  function releaseTissueColor(): void {
    const prev = heldColor;
    heldColor = null;
    if (prev !== null && display.color === 'tissue') {
      display.setColor(prev);
    }
  }

  function stopRenderLoop(): void {
    if (renderTimer !== null) {
      clearInterval(renderTimer);
      renderTimer = null;
    }
  }

  function rebuildMontage(): void {
    montage = resolveMontage(numChannels, montageKind, octopusPatch, overrides);
    transport?.setMockSites?.(
      montage.map((s) => s.key),
      montage.map((s) => s.dir),
    );
    if (status === 'connected') pushFrame();
  }

  function pushFrame(): void {
    if (!processor || status !== 'connected' || paused) return;
    const enabledMask = montage.map((s) => s.enabled);
    const analysis = processor.analyze(metric, enabledMask);

    channelValues = analysis.metricValues;
    rmsValues = analysis.rmsValues;
    bandPowers = analysis.bandPowers;
    dominantFreqs = analysis.dominantFreqs;
    quality = analysis.quality;
    meanPsd = new Float64Array(analysis.meanPsd);
    freqRes = analysis.freqRes;

    const now = performance.now();
    if (now - rateWindowStart >= 1000) {
      samplesPerSec = Math.round((rateWindowSamples * 1000) / Math.max(1, now - rateWindowStart));
      rateWindowSamples = 0;
      rateWindowStart = now;
    }

    let frameMin = Infinity;
    let frameMax = 0;
    for (let i = 0; i < analysis.metricValues.length; i++) {
      if (!enabledMask[i]) continue;
      const v = analysis.metricValues[i]!;
      if (v < frameMin) frameMin = v;
      if (v > frameMax) frameMax = v;
    }
    if (!Number.isFinite(frameMin)) frameMin = 0;

    let threshold = 0;
    if (autoScale) {
      smoothedMin = smoothedMin * 0.75 + frameMin * 0.25;
      const targetPeak = Math.max(smoothedMin + 1, frameMax * 0.96);
      smoothedPeak = smoothedPeak * 0.75 + targetPeak * 0.25;
      currentMax = smoothedPeak;
      const span = Math.max(0.5, currentMax - smoothedMin);
      threshold = smoothedMin + span * 0.08;
    } else {
      currentMax = Math.max(1, manualMax);
      threshold = currentMax * 0.15;
    }

    engine.update(montage, analysis.metricValues, {
      display: {
        threshold,
        max: currentMax,
        opacity,
        colours,
      },
      sigmaMm,
      selectedChannel,
    });
  }

  function startRenderLoop(): void {
    stopRenderLoop();
    rateWindowSamples = 0;
    rateWindowStart = performance.now();
    renderTimer = setInterval(pushFrame, UPDATE_INTERVAL_MS);
  }

  function syncDspFilters(): void {
    processor?.configureFilters({
      filterEnabled,
      hampelEnabled,
      lowcut,
      highcut,
      notchHz,
    });
  }

  const callbacks: TransportCallbacks = {
    onConnected(info) {
      numChannels = info.numChannels;
      sampleRate = info.sampleRate;
      deviceName = info.deviceName;
      overrides = loadOverrides(montageKind, info.numChannels);
      montage = resolveMontage(info.numChannels, montageKind, octopusPatch, overrides);
      channelValues = new Array(info.numChannels).fill(0);
      rmsValues = new Array(info.numChannels).fill(0);
      bandPowers = Array.from({ length: info.numChannels }, () => ({
        delta: 0,
        theta: 0,
        alpha: 0,
        beta: 0,
        gamma: 0,
      }));
      dominantFreqs = new Array(info.numChannels).fill(0);
      quality = new Array(info.numChannels).fill('good');
      sampleCount = 0;
      samplesPerSec = 0;
      smoothedPeak = 20;
      selectedChannel = null;
      clickPlaceTarget = null;
      engine.setPlacing(false);

      const fftSize = info.sampleRate >= 400 ? 512 : 256;
      processor = new EegSignalProcessor({
        numChannels: info.numChannels,
        sampleRate: info.sampleRate,
        filterEnabled: info.prefiltered ? false : filterEnabled,
        hampelEnabled: info.prefiltered ? false : hampelEnabled,
        lowcut,
        highcut,
        notchHz,
        fftSize,
        waveformSeconds: 4,
      });

      status = 'connected';
      errorMessage = null;
      paused = false;
      acquireTissueColor();
      engine.setMarkersVisible(showMarkers);
      pushFrame();
      startRenderLoop();
    },
    onSample(channels, t) {
      if (paused || !processor) return;
      const filtered = processor.pushSample(channels);
      sampleCount++;
      rateWindowSamples++;
      if (recording) {
        if (recordedRows.length === 0) recordStartTime = t;
        recordedRows.push({ tSec: t - recordStartTime, channels: filtered });
        recordedCount = recordedRows.length;
      }
    },
    onDisconnected(reason) {
      stopRenderLoop();
      transport = null;
      processor = null;
      clickPlaceTarget = null;
      engine.setPlacing(false);
      recording = false;
      status = reason ? 'error' : 'disconnected';
      if (reason) errorMessage = reason;
      engine.clear();
      releaseTissueColor();
    },
    onError(msg) {
      errorMessage = msg;
    },
  };

  async function connect(): Promise<void> {
    if (status === 'connecting' || status === 'connected') {
      await disconnect();
    }
    status = 'connecting';
    errorMessage = null;

    // Auto-select appropriate montage when connecting specific BLE hardware
    if (sourceKind === 'ble') {
      if (bleDevice === 'octopus-16' && montageKind === 'scalp') {
        setMontageKind('octopus');
      } else if (bleDevice === 'ironbci-8' && (montageKind === 'octopus' || montageKind === 'xr16')) {
        setMontageKind('scalp');
      }
    }

    try {
      if (sourceKind === 'mock') {
        const currentSites = resolveMontage(mockChannels, montageKind, octopusPatch, loadOverrides(montageKind, mockChannels));
        transport = connectMockTransport(
          {
            numChannels: mockChannels,
            preset: mockPreset,
            siteKeys: currentSites.map((s) => s.key),
            siteDirs: currentSites.map((s) => s.dir),
          },
          callbacks,
        );
      } else if (sourceKind === 'ble') {
        transport = await connectBleTransport(bleDevice, callbacks);
      } else if (sourceKind === 'serial') {
        transport = await connectSerialTransport(callbacks);
      } else {
        transport = await connectWebSocketTransport(wsUrl.trim(), callbacks);
      }
    } catch (err) {
      stopRenderLoop();
      transport = null;
      processor = null;
      status = 'error';
      errorMessage = err instanceof Error ? err.message : String(err);
      engine.clear();
      releaseTissueColor();
    }
  }

  async function disconnect(): Promise<void> {
    stopRenderLoop();
    const active = transport;
    transport = null;
    processor = null;
    clickPlaceTarget = null;
    engine.setPlacing(false);
    recording = false;
    if (active) {
      await active.disconnect();
    } else {
      status = 'disconnected';
      engine.clear();
      releaseTissueColor();
    }
  }

  function setMontageKind(next: MontageKind): void {
    montageKind = next;
    sigmaMm = defaultSigmaForMontage(next, numChannels);
    overrides = loadOverrides(next, numChannels);
    rebuildMontage();
  }

  function setOctopusAnchor(anchor: Exclude<OctopusAnchorId, 'custom'>): void {
    const preset = OCTOPUS_ANCHORS.find((a) => a.id === anchor);
    if (!preset) return;
    octopusPatch = { ...octopusPatch, anchor, centerDir: preset.dir };
    lastPlacedRegion = null;
    saveOctopusPatch(octopusPatch);
    rebuildMontage();
  }

  function setOctopusRotation(deg: number): void {
    octopusPatch = { ...octopusPatch, rotationDeg: deg };
    saveOctopusPatch(octopusPatch);
    rebuildMontage();
  }

  function setOctopusRadius(deg: number): void {
    octopusPatch = { ...octopusPatch, radiusDeg: Math.max(6, Math.min(32, deg)) };
    saveOctopusPatch(octopusPatch);
    rebuildMontage();
  }

  function setChannelSite(channelIndex: number, key: string): void {
    const next = { ...overrides };
    next[channelIndex] = { ...next[channelIndex], key, dir: undefined };
    overrides = next;
    saveOverrides(montageKind, numChannels, next);
    rebuildMontage();
  }

  function setChannelLabel(channelIndex: number, label: string): void {
    const next = { ...overrides };
    next[channelIndex] = { ...next[channelIndex], label };
    overrides = next;
    saveOverrides(montageKind, numChannels, next);
    rebuildMontage();
  }

  function setChannelEnabled(channelIndex: number, enabled: boolean): void {
    const next = { ...overrides };
    next[channelIndex] = { ...next[channelIndex], enabled };
    overrides = next;
    saveOverrides(montageKind, numChannels, next);
    rebuildMontage();
  }

  function resetMontage(): void {
    overrides = {};
    saveOverrides(montageKind, numChannels, {});
    if (montageKind === 'octopus') {
      octopusPatch = defaultOctopusPatch();
      saveOctopusPatch(octopusPatch);
    }
    lastPlacedRegion = null;
    rebuildMontage();
  }

  function startClickPlace(target: Exclude<ClickPlaceTarget, null>): void {
    if (clickPlaceTarget === target) {
      cancelClickPlace();
      return;
    }
    clickPlaceTarget = target;
    if (typeof target === 'number') selectedChannel = target;
    engine.setPlacing(true);
  }

  function cancelClickPlace(): void {
    clickPlaceTarget = null;
    engine.setPlacing(false);
  }

  function handlePlacementPoint(ev: { point: Vec3; dir: Vec3; regionId: string | null }): void {
    if (clickPlaceTarget === null) return;
    const nearest = nearestNamedSite(ev.dir);
    lastPlacedRegion = ev.regionId ? `${ev.regionId} (~${nearest.key})` : nearest.key;

    if (clickPlaceTarget === 'patch') {
      octopusPatch = {
        ...octopusPatch,
        anchor: 'custom',
        centerDir: ev.dir,
      };
      saveOctopusPatch(octopusPatch);
      rebuildMontage();
    } else if (typeof clickPlaceTarget === 'number') {
      const ch = clickPlaceTarget;
      const next = { ...overrides };
      next[ch] = {
        ...next[ch],
        key: nearest.key,
        dir: ev.dir,
      };
      overrides = next;
      saveOverrides(montageKind, numChannels, next);
      rebuildMontage();
    }
    clickPlaceTarget = null;
    engine.setPlacing(false);
  }

  function setMockPreset(preset: MockPreset): void {
    mockPreset = preset;
    transport?.setMockPreset?.(preset);
  }

  async function setMockChannels(next: 8 | 16 | 32): Promise<void> {
    mockChannels = next;
    if (next === 8 && montageKind === 'xr16') setMontageKind('xr');
    if (status === 'connected' && sourceKind === 'mock') {
      await connect();
    } else {
      numChannels = next;
      overrides = loadOverrides(montageKind, next);
      montage = resolveMontage(next, montageKind, octopusPatch, overrides);
    }
  }

  function setShowMarkers(visible: boolean): void {
    showMarkers = visible;
    engine.setMarkersVisible(visible);
  }

  function setMetric(next: MetricId): void {
    metric = next;
    smoothedPeak = next === 'focus_ratio' ? 2.5 : 20;
    if (status === 'connected') pushFrame();
  }

  function setColours(next: ColourScale): void {
    colours = next;
    if (status === 'connected') pushFrame();
  }

  function setOpacity(next: number): void {
    opacity = Math.min(1, Math.max(0.1, next));
    if (status === 'connected') pushFrame();
  }

  function setSigmaMm(next: number): void {
    sigmaMm = Math.max(8, Math.min(65, next));
    if (status === 'connected') pushFrame();
  }

  function setAutoScale(next: boolean): void {
    autoScale = next;
    if (status === 'connected') pushFrame();
  }

  function setManualMax(next: number): void {
    manualMax = Math.max(1, next);
    if (status === 'connected') pushFrame();
  }

  function togglePaused(): void {
    paused = !paused;
  }

  function setFilterEnabled(next: boolean): void {
    filterEnabled = next;
    syncDspFilters();
  }

  function setHampelEnabled(next: boolean): void {
    hampelEnabled = next;
    syncDspFilters();
  }

  function setBandpassRange(low: number, high: number): void {
    lowcut = Math.max(0.5, Math.min(low, high - 1));
    highcut = Math.max(lowcut + 1, Math.min(100, high));
    syncDspFilters();
  }

  function setNotchHz(next: 50 | 60 | null): void {
    notchHz = next;
    syncDspFilters();
  }

  function getWaveform(ch: number, out?: Float64Array): Float64Array {
    if (!processor) return out ?? new Float64Array(0);
    return processor.getWaveform(ch, out);
  }

  function startRecording(): void {
    recordedRows = [];
    recordedCount = 0;
    markers = [];
    recording = true;
  }

  function stopRecording(): void {
    recording = false;
  }

  function addMarker(label: string): void {
    const tSec = recordedRows.length > 0 ? recordedRows[recordedRows.length - 1]!.tSec : 0;
    markers = [...markers, { timeSec: tSec, sampleIndex: recordedRows.length, label }];
  }

  function exportCsv(): void {
    if (recordedRows.length === 0) return;
    const markerByIdx = new Map<number, string>();
    for (const m of markers) {
      const existing = markerByIdx.get(m.sampleIndex);
      markerByIdx.set(m.sampleIndex, existing ? `${existing}; ${m.label}` : m.label);
    }
    const headers = [
      'time_s',
      'marker',
      ...montage.map((s, i) => `ch${i + 1}_${s.label.replace(/[^a-zA-Z0-9_-]/g, '')}`),
    ];
    const lines = [headers.join(',')];
    for (let i = 0; i < recordedRows.length; i++) {
      const row = recordedRows[i]!;
      const mark = markerByIdx.get(i) ?? '';
      lines.push(`${row.tSec.toFixed(4)},${mark},${row.channels.map((v) => v.toFixed(2)).join(',')}`);
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pieeg-atlas-${montageKind}-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return {
    get status() { return status; },
    get sourceKind() { return sourceKind; },
    set sourceKind(v: TransportKind) { sourceKind = v; },
    get bleDevice() { return bleDevice; },
    set bleDevice(v: BleDeviceKind) { bleDevice = v; },
    get wsUrl() { return wsUrl; },
    set wsUrl(v: string) { wsUrl = v; },
    get mockChannels() { return mockChannels; },
    set mockChannels(v: 8 | 16 | 32) { mockChannels = v; },
    get mockPreset() { return mockPreset; },
    get deviceName() { return deviceName; },
    get sampleRate() { return sampleRate; },
    get numChannels() { return numChannels; },
    get errorMessage() { return errorMessage; },

    get montageKind() { return montageKind; },
    get octopusPatch() { return octopusPatch; },
    get montage() { return montage; },
    get clickPlaceTarget() { return clickPlaceTarget; },
    get lastPlacedRegion() { return lastPlacedRegion; },
    get selectedChannel() { return selectedChannel; },
    set selectedChannel(v: number | null) {
      selectedChannel = v;
      if (status === 'connected') pushFrame();
    },

    get metric() { return metric; },
    get colours() { return colours; },
    get opacity() { return opacity; },
    get sigmaMm() { return sigmaMm; },
    get autoScale() { return autoScale; },
    get manualMax() { return manualMax; },
    get currentMax() { return currentMax; },
    get showMarkers() { return showMarkers; },
    get paused() { return paused; },
    get workbenchOpen() { return workbenchOpen; },
    set workbenchOpen(v: boolean) { workbenchOpen = v; },

    get filterEnabled() { return filterEnabled; },
    get hampelEnabled() { return hampelEnabled; },
    get lowcut() { return lowcut; },
    get highcut() { return highcut; },
    get notchHz() { return notchHz; },

    get channelValues() { return channelValues; },
    get rmsValues() { return rmsValues; },
    get bandPowers() { return bandPowers; },
    get dominantFreqs() { return dominantFreqs; },
    get quality() { return quality; },
    get meanPsd() { return meanPsd; },
    get freqRes() { return freqRes; },
    get sampleCount() { return sampleCount; },
    get samplesPerSec() { return samplesPerSec; },

    get recording() { return recording; },
    get recordedCount() { return recordedCount; },
    get markers() { return markers; },

    connect,
    disconnect,
    setMontageKind,
    setOctopusAnchor,
    setOctopusRotation,
    setOctopusRadius,
    setChannelSite,
    setChannelLabel,
    setChannelEnabled,
    resetMontage,
    startClickPlace,
    cancelClickPlace,
    handlePlacementPoint,
    setMockPreset,
    setMockChannels,
    setShowMarkers,
    setMetric,
    setColours,
    setOpacity,
    setSigmaMm,
    setAutoScale,
    setManualMax,
    togglePaused,
    setFilterEnabled,
    setHampelEnabled,
    setBandpassRange,
    setNotchHz,
    getWaveform,
    startRecording,
    stopRecording,
    addMarker,
    exportCsv,
    dispose() {
      void disconnect();
    },
  };
}

export type LiveEegStore = ReturnType<typeof createLiveEegStore>;
