<!--
  Live EEG popover: web-first connection (JS Mock, Web Bluetooth, Web Serial,
  or secondary PiEEG-server WebSocket), band/metric selection, heatmap display
  controls, and per-channel 10-20 montage with live power meters.
-->
<script lang="ts">
  import { FREQUENCY_BANDS, type MetricId } from '../../lib/core/eeg/dsp.ts';
  import type { MockPreset } from '../../lib/core/eeg/mock.ts';
  import { ALL_SITE_KEYS } from '../../lib/core/eeg/montage.ts';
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
    { value: 'ironbci-8', label: 'IronBCI-8 (8 ch BLE)' },
    { value: 'ironbci-16', label: 'IronBCI-16 (16 ch BLE)' },
    { value: 'octopus-16', label: 'Octopus-16 (16 ch BLE)' },
  ];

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

  const siteOptions = ALL_SITE_KEYS.map((key) => ({ value: key, label: key }));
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
        value={eeg.bleDevice}
        options={bleDeviceOptions}
        disabled={connected || connecting}
        onchange={(e) => {
          eeg.bleDevice = e.currentTarget.value as BleDeviceKind;
        }}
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

  {#if eeg.errorMessage}
    <p class="eeg-note eeg-warn" role="alert">{eeg.errorMessage}</p>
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

  <div class="eeg-switches">
    <Switch
      label={fr ? 'Électrodes 3D (10-20)' : '3D Electrode markers'}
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
    <Disclosure summary={fr ? `Montage & canaux (${eeg.numChannels})` : `Montage & channels (${eeg.numChannels})`}>
      <div class="eeg-channels">
        {#each eeg.montage as site, idx (idx)}
          {@const val = eeg.channelValues[idx] ?? 0}
          {@const pct = Math.min(100, Math.round((val / Math.max(1e-3, eeg.currentMax)) * 100))}
          <div class="eeg-ch-row">
            <span class="eeg-ch-idx">Ch {idx + 1}</span>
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
            <div class="eeg-ch-bar-wrap" title={`${val.toFixed(1)}`}>
              <div class="eeg-ch-bar" style:width={`${pct}%`}></div>
            </div>
            <span class="eeg-ch-val">{val.toFixed(1)}</span>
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
    gap: 12px;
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
    padding: 8px 12px;
    border-radius: 7px;
    border: 1px solid var(--overlay-control-border, var(--border-control));
    background: var(--overlay-track, var(--surface));
    color: var(--overlay-ink, var(--ink));
    font: inherit;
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
    grid-template-columns: 38px 64px 1fr 38px;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
  }
  .eeg-ch-idx {
    color: var(--overlay-ink-muted, var(--ink-muted));
    font-variant-numeric: tabular-nums;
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
  .eeg-ch-val {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--overlay-ink-muted, var(--ink-muted));
  }
  .eeg-disclaimer {
    margin: 0;
    font-size: 11px;
    color: var(--overlay-ink-faint, var(--ink-muted));
  }
</style>
