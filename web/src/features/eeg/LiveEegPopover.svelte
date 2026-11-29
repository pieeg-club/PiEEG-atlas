<!--
  Live EEG popover: web-first connection (JS Mock, Web Bluetooth, Web Serial,
  or PiEEG-server WebSocket), montage & Octopus-16 patch placement, band/metric
  selection, heatmap display controls, and Researcher Workbench toggle.
-->
<script lang="ts">
  import { FREQUENCY_BANDS, type MetricId } from '../../lib/core/eeg/dsp.ts';
  import type { MockPreset } from '../../lib/core/eeg/mock.ts';
  import {
    OCTOPUS_ANCHORS,
    siteOptionKeysForKind,
    type MontageKind,
    type OctopusAnchorId,
  } from '../../lib/core/eeg/montage.ts';
  import { COLOUR_SCALE_IDS, type ColourScale } from '../../lib/core/user-map/display.ts';
  import {
    isWebBluetoothSupported,
    isWebSerialSupported,
    type BleDeviceKind,
    type TransportKind,
  } from '../../lib/eeg/transports.ts';
  import type { LiveEegStore } from '../../lib/state/live-eeg.svelte.ts';
  import type { Language } from '../../lib/types/index.ts';
  import ChoiceGroup from '../../lib/ui/ChoiceGroup.svelte';
  import Disclosure from '../../lib/ui/Disclosure.svelte';
  import RangeField from '../../lib/ui/RangeField.svelte';
  import Select from '../../lib/ui/Select.svelte';
  import Switch from '../../lib/ui/Switch.svelte';

  let {
    eeg,
    lang,
  }: {
    eeg: LiveEegStore;
    lang: Language;
  } = $props();

  const uid = $props.id();
  const bleSupported = isWebBluetoothSupported();
  const serialSupported = isWebSerialSupported();

  const fr = $derived(lang === 'fr');
  const connected = $derived(eeg.status === 'connected');
  const connecting = $derived(eeg.status === 'connecting');

  const sourceOptions = $derived([
    { value: 'mock' as const, label: fr ? 'Simulé' : 'Mock' },
    { value: 'ble' as const, label: 'Bluetooth' },
    { value: 'serial' as const, label: 'Serial' },
    { value: 'websocket' as const, label: 'WS' },
  ]);

  const mockChannelOptions = [
    { value: '8', label: '8 ch' },
    { value: '16', label: '16 ch' },
    { value: '32', label: '32 ch' },
  ];

  const mockPresetOptions = $derived([
    { value: 'alpha', label: fr ? 'Alpha relaxé' : 'Relaxed Alpha' },
    { value: 'focus', label: fr ? 'Beta focalisé' : 'Focused Beta' },
    { value: 'drowsy', label: fr ? 'Thêta somnolent' : 'Drowsy Theta' },
    { value: 'balanced', label: fr ? 'Équilibré' : 'Balanced' },
  ]);

  const bleDeviceOptions = [
    { value: 'octopus-16', label: 'Octopus-16 (16 ch BLE)' },
    { value: 'ironbci-8', label: 'IronBCI-8 (8 ch BLE)' },
    { value: 'ironbci-16', label: 'IronBCI-16 (16 ch BLE)' },
  ];

  const montageOptions = $derived([
    { value: 'octopus', label: fr ? 'Patch Octopus-16 (16 broches)' : 'Octopus-16 Patch (16-pin)' },
    { value: 'scalp', label: fr ? 'Casque 10-20 / 10-10' : '10-20 / 10-10 Scalp' },
    { value: 'xr', label: fr ? 'PiEEG XR-8 (Visage)' : 'PiEEG XR-8 (Face)' },
    { value: 'xr16', label: fr ? 'PiEEG XR-16 (Visage + Occipital)' : 'PiEEG XR-16 (Face + Back)' },
  ]);

  const anchorOptions = $derived([
    ...OCTOPUS_ANCHORS.map((a) => ({
      value: a.id,
      label: fr ? a.labelFr : a.labelEn,
    })),
    ...(eeg.octopusPatch.anchor === 'custom'
      ? [{ value: 'custom', label: fr ? 'Personnalisé (clic 3D)' : 'Custom (3D Click)' }]
      : []),
  ]);

  const metricOptions = $derived([
    ...FREQUENCY_BANDS.map((b) => ({ value: b.id, label: b.label })),
    { value: 'focus_ratio', label: fr ? 'Ratio Beta / (Alpha + Thêta)' : 'Focus Ratio (Beta / A+T)' },
    { value: 'rms', label: fr ? 'Amplitude RMS (µV)' : 'RMS Amplitude (µV)' },
  ]);

  const colourOptions = $derived(
    COLOUR_SCALE_IDS.map((id) => ({
      value: id,
      label: id === 'red-yellow' ? (fr ? 'Rouge-Jaune' : 'Red-Yellow') : (fr ? 'Vert-Magenta' : 'Green-Magenta'),
    })),
  );

  const siteOptions = $derived(
    siteOptionKeysForKind(eeg.montageKind).map((key) => ({ value: key, label: key })),
  );
</script>

<div class="eeg-popover">
  <div class="eeg-section">
    <span class="eeg-label">{fr ? 'Source EEG' : 'EEG source'}</span>
    <ChoiceGroup
      label={fr ? 'Source EEG' : 'EEG source'}
      options={sourceOptions}
      ariaDisabled={connected || connecting}
      bind:value={
        () => eeg.sourceKind,
        (next) => {
          if (!connected && !connecting) eeg.sourceKind = next as TransportKind;
        }
      }
    />
  </div>

  {#if eeg.sourceKind === 'mock'}
    <div class="eeg-row eeg-row-ch">
      <div class="eeg-field">
        <label class="stage-field-label" for="eeg-mock-ch-{uid}">{fr ? 'Canaux' : 'Channels'}</label>
        <Select
          id="eeg-mock-ch-{uid}"
          options={mockChannelOptions}
          disabled={connecting}
          bind:value={
            () => String(eeg.mockChannels),
            (v) => void eeg.setMockChannels(Number(v) as 8 | 16 | 32)
          }
        />
      </div>
      <div class="eeg-field">
        <label class="stage-field-label" for="eeg-mock-preset-{uid}">{fr ? 'État simulé' : 'State'}</label>
        <Select
          id="eeg-mock-preset-{uid}"
          options={mockPresetOptions}
          bind:value={() => eeg.mockPreset, (v) => eeg.setMockPreset(v as MockPreset)}
        />
      </div>
    </div>
  {:else if eeg.sourceKind === 'ble'}
    <div class="eeg-field">
      <label class="stage-field-label" for="eeg-ble-dev-{uid}">{fr ? 'Appareil Bluetooth' : 'Bluetooth device'}</label>
      <Select
        id="eeg-ble-dev-{uid}"
        options={bleDeviceOptions}
        disabled={connected || connecting}
        bind:value={
          () => eeg.bleDevice,
          (next) => {
            const dev = next as BleDeviceKind;
            eeg.bleDevice = dev;
            if (dev === 'octopus-16') eeg.setMontageKind('octopus');
            else if (eeg.montageKind === 'octopus') eeg.setMontageKind('scalp');
          }
        }
      />
    </div>
    {#if !bleSupported}
      <p class="eeg-note eeg-warn">
        {fr
          ? 'Web Bluetooth nécessite Chrome ou Edge en HTTPS (ou localhost).'
          : 'Web Bluetooth requires Chrome or Edge over HTTPS (or localhost).'}
      </p>
    {/if}
  {:else if eeg.sourceKind === 'serial'}
    <p class="eeg-note">
      {fr
        ? 'IronBCI-32 (USB série, 921600 bauds).'
        : 'IronBCI-32 (USB serial, 921600 baud).'}
    </p>
    {#if !serialSupported}
      <p class="eeg-note eeg-warn">
        {fr
          ? 'Web Serial nécessite Chrome ou Edge.'
          : 'Web Serial requires Chrome or Edge.'}
      </p>
    {/if}
  {:else}
    <div class="eeg-field">
      <label class="stage-field-label" for="eeg-ws-url-{uid}">PiEEG-server WebSocket</label>
      <input
        id="eeg-ws-url-{uid}"
        class="eeg-input"
        type="text"
        bind:value={eeg.wsUrl}
        disabled={connected || connecting}
        placeholder="ws://localhost:1616"
      />
    </div>
  {/if}

  <div class="eeg-actions">
    {#if connected}
      <button type="button" class="eeg-btn" onclick={() => eeg.togglePaused()}>
        {eeg.paused ? (fr ? 'Reprendre' : 'Resume') : (fr ? 'Pause' : 'Pause')}
      </button>
      <button type="button" class="eeg-btn eeg-btn-danger" onclick={() => void eeg.disconnect()}>
        {fr ? 'Déconnecter' : 'Disconnect'}
      </button>
    {:else}
      <button
        type="button"
        class="eeg-btn eeg-btn-primary"
        disabled={
          connecting ||
          (eeg.sourceKind === 'ble' && !bleSupported) ||
          (eeg.sourceKind === 'serial' && !serialSupported)
        }
        onclick={() => void eeg.connect()}
      >
        {connecting
          ? (fr ? 'Connexion…' : 'Connecting…')
          : (fr ? 'Connecter et afficher' : 'Connect & stream')}
      </button>
    {/if}
  </div>

  {#if connected}
    <button
      type="button"
      class="eeg-btn eeg-btn-workbench"
      class:active={eeg.workbenchOpen}
      onclick={() => (eeg.workbenchOpen = !eeg.workbenchOpen)}
    >
      {eeg.workbenchOpen
        ? (fr ? 'Masquer l’atelier chercheur' : 'Hide Researcher Workbench')
        : (fr ? 'Ouvrir l’atelier chercheur (Ondes / PSD / CSV)' : 'Open Researcher Workbench (Waves / PSD / CSV)')}
    </button>
  {/if}

  {#if eeg.errorMessage}
    <p class="eeg-note eeg-warn" role="alert">{eeg.errorMessage}</p>
  {/if}

  <hr class="eeg-rule" />

  <div class="eeg-field">
    <label class="stage-field-label" for="eeg-montage-{uid}">{fr ? 'Montage / Disposition' : 'Montage / Placement'}</label>
    <Select
      id="eeg-montage-{uid}"
      options={montageOptions}
      bind:value={() => eeg.montageKind, (v) => eeg.setMontageKind(v as MontageKind)}
    />
  </div>

  {#if eeg.montageKind === 'octopus'}
    <div class="eeg-patch-box">
      <div class="eeg-field">
        <label class="stage-field-label" for="eeg-oct-anchor-{uid}">{fr ? 'Zone du patch' : 'Patch region'}</label>
        <Select
          id="eeg-oct-anchor-{uid}"
          options={anchorOptions}
          bind:value={
            () => eeg.octopusPatch.anchor,
            (val) => {
              const anchor = val as OctopusAnchorId;
              if (anchor !== 'custom') eeg.setOctopusAnchor(anchor);
            }
          }
        />
      </div>

      {#if connected}
        <button
          type="button"
          class="eeg-btn eeg-btn-place"
          class:active={eeg.clickPlaceTarget === 'patch'}
          onclick={() => eeg.startClickPlace('patch')}
        >
          {eeg.clickPlaceTarget === 'patch'
            ? (fr ? 'Cliquez sur le cortex 3D… (Annuler)' : 'Click 3D cortex to place… (Cancel)')
            : (fr ? 'Cliquer sur le cerveau 3D pour placer' : 'Click 3D brain to place patch')}
        </button>
      {/if}

      {#if eeg.lastPlacedRegion}
        <p class="eeg-note">
          {fr ? 'Placé sur : ' : 'Placed on: '}<strong>{eeg.lastPlacedRegion}</strong>
        </p>
      {/if}

      <RangeField
        label={fr ? 'Rotation du patch' : 'Patch rotation'}
        min={-180}
        max={180}
        step={5}
        value={eeg.octopusPatch.rotationDeg}
        format={(v) => `${Math.round(v)}°`}
        oninput={(v) => eeg.setOctopusRotation(v)}
      />

      <RangeField
        label={fr ? 'Ouverture angulaire' : 'Patch spread'}
        min={8}
        max={28}
        step={1}
        value={eeg.octopusPatch.radiusDeg}
        format={(v) => `${Math.round(v)}°`}
        oninput={(v) => eeg.setOctopusRadius(v)}
      />
    </div>
  {/if}

  <hr class="eeg-rule" />

  <div class="eeg-field">
    <label class="stage-field-label" for="eeg-metric-{uid}">{fr ? 'Bande / Métrique' : 'Band / Metric'}</label>
    <Select
      id="eeg-metric-{uid}"
      options={metricOptions}
      bind:value={() => eeg.metric, (v) => eeg.setMetric(v as MetricId)}
    />
  </div>

  <div class="eeg-field">
    <label class="stage-field-label" for="eeg-colour-{uid}">{fr ? 'Échelle de couleurs' : 'Colour scale'}</label>
    <Select
      id="eeg-colour-{uid}"
      options={colourOptions}
      bind:value={() => eeg.colours, (v) => eeg.setColours(v as ColourScale)}
    />
  </div>

  <RangeField
    label={fr ? 'Opacité' : 'Opacity'}
    min={0.15}
    max={1}
    step={0.05}
    value={eeg.opacity}
    format={(v) => `${Math.round(v * 100)}%`}
    oninput={(v) => eeg.setOpacity(v)}
  />

  <RangeField
    label={fr ? 'Lissage spatial (mm)' : 'Spatial spread (mm)'}
    min={10}
    max={55}
    step={1}
    value={eeg.sigmaMm}
    format={(v) => `${Math.round(v)} mm`}
    oninput={(v) => eeg.setSigmaMm(v)}
  />

  <div class="eeg-switches">
    <Switch
      label={fr ? 'Électrodes 3D' : '3D Electrode markers'}
      bind:checked={() => eeg.showMarkers, (v) => eeg.setShowMarkers(v)}
    />
    <Switch
      label={fr ? 'Échelle auto' : 'Auto-scale'}
      bind:checked={() => eeg.autoScale, (v) => eeg.setAutoScale(v)}
    />
  </div>

  {#if !eeg.autoScale}
    <RangeField
      label={fr ? 'Max (µV²)' : 'Max (µV²)'}
      min={5}
      max={200}
      step={5}
      value={eeg.manualMax}
      format={(v) => String(Math.round(v))}
      oninput={(v) => eeg.setManualMax(v)}
    />
  {/if}

  {#if connected}
    <Disclosure summary={fr ? `Canaux rapides (${eeg.numChannels})` : `Quick channels (${eeg.numChannels})`}>
      <div class="eeg-channels">
        {#each eeg.montage as site, idx (idx)}
          {@const val = eeg.channelValues[idx] ?? 0}
          {@const pct = Math.min(100, Math.round((val / Math.max(1e-3, eeg.currentMax)) * 100))}
          <div class="eeg-ch-row" class:disabled={!site.enabled}>
            <span class="eeg-ch-idx">Ch {idx + 1}</span>
            {#if eeg.montageKind === 'octopus'}
              <span class="eeg-ch-tag">{site.label}</span>
            {:else}
              <select
                class="eeg-ch-select"
                aria-label={`Channel ${idx + 1} site`}
                value={site.key}
                onchange={(e) => eeg.setChannelSite(idx, e.currentTarget.value)}
              >
                {#each siteOptions as opt (opt.value)}
                  <option value={opt.value}>{opt.label}</option>
                {/each}
              </select>
            {/if}
            <div class="eeg-ch-bar-wrap" title={`${val.toFixed(1)}`}>
              <div class="eeg-ch-bar" style:width={`${pct}%`}></div>
            </div>
            <button
              type="button"
              class="eeg-ch-pin"
              class:active={eeg.clickPlaceTarget === idx}
              title={fr ? 'Placer sur le cerveau 3D' : 'Place on 3D brain'}
              onclick={() => eeg.startClickPlace(idx)}
            >
              ⌖
            </button>
          </div>
        {/each}
      </div>
    </Disclosure>
  {/if}

  <p class="eeg-disclaimer">
    {fr
      ? 'Topographie projetée du cuir chevelu (non une localisation de source inverse).'
      : 'Scalp-projected topography (not inverse source localization).'}
  </p>
</div>

<style>
  .eeg-popover {
    display: grid;
    gap: 10px;
    font-size: 13px;
  }
  .eeg-section {
    display: grid;
    gap: 6px;
  }
  .eeg-label {
    font-size: var(--text-caption, 12px);
    font-weight: 500;
    color: var(--overlay-ink-muted, var(--ink-muted));
  }
  .eeg-row-ch {
    display: grid;
    grid-template-columns: 78px 1fr;
    gap: 8px;
    align-items: end;
  }
  .eeg-field {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  .eeg-field :global(.stage-field-label) {
    margin: 0;
  }
  .eeg-patch-box {
    display: grid;
    gap: 8px;
    padding: 8px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--overlay-track, #222428) 70%, transparent);
    border: 1px solid var(--overlay-border, #3d4046);
  }
  .eeg-input {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--overlay-control-border, var(--border-control));
    background: var(--overlay-track, var(--surface));
    color: var(--overlay-ink, var(--ink));
    font: inherit;
    font-size: 12.5px;
  }
  .eeg-actions {
    display: flex;
    gap: 8px;
  }
  .eeg-btn {
    flex: 1;
    padding: 7px 10px;
    border-radius: 6px;
    border: 1px solid var(--overlay-control-border, var(--border-control));
    background: var(--overlay-track, var(--surface));
    color: var(--overlay-ink, var(--ink));
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 120ms ease;
  }
  .eeg-btn:hover:not(:disabled) {
    background: var(--overlay-track-hover, var(--overlay-plate-hover));
  }
  .eeg-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .eeg-btn-primary {
    background: var(--primary-fill);
    color: #fff;
    border-color: transparent;
  }
  .eeg-btn-primary:hover:not(:disabled) {
    background: var(--primary-fill-hover);
  }
  .eeg-btn-danger {
    color: var(--overlay-danger, #f1928f);
    border-color: color-mix(in srgb, var(--overlay-danger, #f1928f) 40%, transparent);
  }
  .eeg-btn-workbench.active,
  .eeg-btn-place.active {
    border-color: var(--overlay-accent, #7fd0cc);
    background: color-mix(in srgb, var(--overlay-accent, #7fd0cc) 18%, transparent);
    color: var(--overlay-accent, #7fd0cc);
  }
  .eeg-rule {
    border: 0;
    border-top: 1px solid var(--overlay-border, var(--line));
    margin: 2px 0;
  }
  .eeg-switches {
    display: grid;
    gap: 8px;
  }
  .eeg-note {
    margin: 0;
    font-size: 12px;
    color: var(--overlay-ink-muted, var(--ink-muted));
  }
  .eeg-warn {
    color: var(--overlay-danger, #ef4444);
  }
  .eeg-channels {
    display: grid;
    gap: 6px;
    max-height: 180px;
    overflow-y: auto;
    padding-right: 4px;
    margin-top: 6px;
  }
  .eeg-ch-row {
    display: grid;
    grid-template-columns: 36px 64px 1fr 24px;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
  }
  .eeg-ch-row.disabled {
    opacity: 0.45;
  }
  .eeg-ch-idx {
    color: var(--overlay-ink-muted, var(--ink-muted));
    font-variant-numeric: tabular-nums;
  }
  .eeg-ch-tag {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--overlay-ink);
  }
  .eeg-ch-select {
    padding: 2px 4px;
    border-radius: 4px;
    border: 1px solid var(--overlay-control-border, var(--border-control));
    background: var(--overlay-track, var(--surface));
    color: var(--overlay-ink, var(--ink));
    font: inherit;
    font-size: 11.5px;
  }
  .eeg-ch-bar-wrap {
    height: 6px;
    border-radius: 999px;
    background: var(--overlay-track, rgba(255, 255, 255, 0.1));
    overflow: hidden;
  }
  .eeg-ch-bar {
    height: 100%;
    border-radius: 999px;
    background: var(--overlay-accent, var(--accent));
    transition: width 120ms linear;
  }
  .eeg-ch-pin {
    border: 1px solid var(--overlay-border, #3d4046);
    background: transparent;
    color: var(--overlay-ink-muted);
    border-radius: 4px;
    padding: 1px 0;
    cursor: pointer;
    font-size: 12px;
  }
  .eeg-ch-pin.active {
    border-color: var(--overlay-accent);
    color: var(--overlay-accent);
  }
  .eeg-disclaimer {
    margin: 0;
    font-size: 11px;
    color: var(--overlay-ink-faint, var(--ink-muted));
  }
</style>
