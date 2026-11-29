/**
 * Reactive Live EEG session store: manages connection lifecycle (JS Mock,
 * Web Bluetooth, Web Serial, or PiEEG-server WebSocket), runs real-time DSP,
 * and pushes ~8 Hz cortical heatmap updates to `engine.liveEeg`.
 */

import { EegSignalProcessor, type MetricId } from '../core/eeg/dsp.ts';
import type { MockPreset } from '../core/eeg/mock.ts';
import {
  defaultMontage,
  siteForKey,
  type ElectrodeSite,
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
import type { SurfaceColor } from '../types/index.ts';

export type LiveEegStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

const UPDATE_INTERVAL_MS = 125; // 8 Hz heatmap refresh
const STORAGE_PREFIX = 'atlas:live-eeg-montage:';

function loadMontage(numChannels: number): ElectrodeSite[] {
  const base = defaultMontage(numChannels);
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${numChannels}`);
    if (!raw) return base;
    const saved = JSON.parse(raw) as string[];
    if (!Array.isArray(saved)) return base;
    return base.map((site, i) => {
      const key = saved[i];
      return typeof key === 'string' ? siteForKey(key) : site;
    });
  } catch {
    return base;
  }
}

function saveMontage(montage: readonly ElectrodeSite[]): void {
  try {
    localStorage.setItem(
      `${STORAGE_PREFIX}${montage.length}`,
      JSON.stringify(montage.map((s) => s.key)),
    );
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
  let bleDevice = $state<BleDeviceKind>('ironbci-8');
  let wsUrl = $state('ws://localhost:1616');
  let mockChannels = $state<8 | 16 | 32>(8);
  let mockPreset = $state<MockPreset>('alpha');

  let deviceName = $state('');
  let sampleRate = $state(250);
  let numChannels = $state(8);
  let errorMessage = $state<string | null>(null);

  let metric = $state<MetricId>('alpha');
  let colours = $state<ColourScale>('red-yellow');
  let opacity = $state(0.9);
  let autoScale = $state(true);
  let manualMax = $state(40);
  let showMarkers = $state(true);
  let paused = $state(false);

  let montage = $state<ElectrodeSite[]>(loadMontage(8));
  let channelValues = $state<number[]>(new Array(8).fill(0));
  let currentMax = $state(40);
  let sampleCount = $state(0);

  let transport: ActiveTransport | null = null;
  let processor: EegSignalProcessor | null = null;
  let renderTimer: ReturnType<typeof setInterval> | null = null;
  let heldColor: SurfaceColor | null = null;
  let smoothedMin = 0;
  let smoothedPeak = 20;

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

  function pushFrame(): void {
    if (!processor || status !== 'connected' || paused) return;
    const values = processor.computeMetrics(metric);
    channelValues = values;

    let frameMin = Infinity;
    let frameMax = 0;
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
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
      threshold = smoothedMin + span * 0.22;
    } else {
      currentMax = Math.max(1, manualMax);
      threshold = currentMax * 0.15;
    }

    engine.update(montage, values, {
      threshold,
      max: currentMax,
      opacity,
      colours,
    });
  }

  function startRenderLoop(): void {
    stopRenderLoop();
    renderTimer = setInterval(pushFrame, UPDATE_INTERVAL_MS);
  }

  const callbacks: TransportCallbacks = {
    onConnected(info) {
      numChannels = info.numChannels;
      sampleRate = info.sampleRate;
      deviceName = info.deviceName;
      montage = loadMontage(info.numChannels);
      channelValues = new Array(info.numChannels).fill(0);
      sampleCount = 0;
      smoothedPeak = 20;

      processor = new EegSignalProcessor({
        numChannels: info.numChannels,
        sampleRate: info.sampleRate,
        filterEnabled: !info.prefiltered,
        lowcut: 1.0,
        highcut: 40.0,
        notchHz: 60.0,
        fftSize: info.sampleRate >= 400 ? 512 : 256,
      });

      status = 'connected';
      errorMessage = null;
      paused = false;
      acquireTissueColor();
      engine.setMarkersVisible(showMarkers);
      pushFrame();
      startRenderLoop();
    },
    onSample(channels) {
      if (paused || !processor) return;
      processor.pushSample(channels);
      sampleCount++;
    },
    onDisconnected(reason) {
      stopRenderLoop();
      transport = null;
      processor = null;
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

    try {
      if (sourceKind === 'mock') {
        const nextMontage = loadMontage(mockChannels);
        transport = connectMockTransport(
          {
            numChannels: mockChannels,
            preset: mockPreset,
            siteKeys: nextMontage.map((s) => s.key),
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
    if (active) {
      await active.disconnect();
    } else {
      status = 'disconnected';
      engine.clear();
      releaseTissueColor();
    }
  }

  function setChannelSite(channelIndex: number, key: string): void {
    const next = [...montage];
    next[channelIndex] = siteForKey(key);
    montage = next;
    saveMontage(next);
    if (status === 'connected') pushFrame();
  }

  function setMockPreset(preset: MockPreset): void {
    mockPreset = preset;
    transport?.setMockPreset?.(preset);
  }

  async function setMockChannels(next: 8 | 16 | 32): Promise<void> {
    mockChannels = next;
    if (status === 'connected' && sourceKind === 'mock') {
      await connect();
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
    get metric() { return metric; },
    get colours() { return colours; },
    get opacity() { return opacity; },
    get autoScale() { return autoScale; },
    get manualMax() { return manualMax; },
    get currentMax() { return currentMax; },
    get showMarkers() { return showMarkers; },
    get paused() { return paused; },
    get montage() { return montage; },
    get channelValues() { return channelValues; },
    get sampleCount() { return sampleCount; },
    connect,
    disconnect,
    setChannelSite,
    setMockPreset,
    setMockChannels,
    setShowMarkers,
    setMetric,
    setColours,
    setOpacity,
    setAutoScale,
    setManualMax,
    togglePaused,
    dispose() {
      void disconnect();
    },
  };
}

export type LiveEegStore = ReturnType<typeof createLiveEegStore>;
