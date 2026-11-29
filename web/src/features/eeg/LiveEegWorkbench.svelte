<!--
  Researcher Workbench Drawer: collapsible bottom panel on the stage providing
  live multi-channel µV waveforms, FFT PSD spectrum, Montage & Signal Quality
  (including Octopus-16 2D honeycomb pad view + 3D brain click-placement),
  live DSP filter controls, event markers, and CSV export.
-->
<script lang="ts">
  import { FREQUENCY_BANDS } from '../../lib/core/eeg/dsp.ts';
  import { OCTOPUS_PADS, siteOptionKeysForKind } from '../../lib/core/eeg/montage.ts';
  import type { LiveEegStore } from '../../lib/state/live-eeg.svelte.ts';
  import type { Language } from '../../lib/types/index.ts';

  type WorkbenchTab = 'waves' | 'psd' | 'montage' | 'dsp';

  let {
    eeg,
    lang,
  }: {
    eeg: LiveEegStore;
    lang: Language;
  } = $props();

  const fr = $derived(lang === 'fr');

  let tab = $state<WorkbenchTab>('waves');
  let uvScale = $state<number>(100); // ±µV per channel lane (0 = auto)
  let customMarker = $state('');

  let waveCanvas = $state<HTMLCanvasElement | null>(null);
  let psdCanvas = $state<HTMLCanvasElement | null>(null);

  const siteOptions = $derived(siteOptionKeysForKind(eeg.montageKind));

  const CHANNEL_COLORS = [
    '#38bdf8', '#34d399', '#fbbf24', '#f87171',
    '#a78bfa', '#f472b6', '#2dd4bf', '#fb923c',
  ] as const;

  // Live waveform oscilloscope loop (runs only while connected + workbench open + waves tab)
  $effect(() => {
    if (eeg.status !== 'connected' || !eeg.workbenchOpen || tab !== 'waves' || !waveCanvas) {
      return;
    }
    const canvas = waveCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let scratch: Float64Array = new Float64Array(1024);

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(100, Math.floor(rect.width));
      const h = Math.max(80, Math.floor(rect.height));
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const nCh = eeg.numChannels;
      const labelW = 68;
      const plotW = Math.max(40, w - labelW - 8);
      const laneH = h / Math.max(1, nCh);

      // Vertical time grid lines
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 1;
      for (let s = 1; s < 4; s++) {
        const gx = labelW + (plotW * s) / 4;
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }

      for (let ch = 0; ch < nCh; ch++) {
        const site = eeg.montage[ch];
        const yMid = (ch + 0.5) * laneH;
        const isSel = eeg.selectedChannel === ch;
        const enabled = site?.enabled ?? true;

        if (isSel) {
          ctx.fillStyle = 'rgba(127, 208, 204, 0.12)';
          ctx.fillRect(0, ch * laneH, w, laneH);
        }

        // Baseline
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.beginPath();
        ctx.moveTo(labelW, yMid);
        ctx.lineTo(labelW + plotW, yMid);
        ctx.stroke();

        // Channel label
        ctx.fillStyle = !enabled
          ? 'rgba(148, 163, 184, 0.45)'
          : isSel
            ? '#7fd0cc'
            : '#cbd5e1';
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${ch + 1}:${site?.label ?? ''}`, 6, yMid);

        const buf = eeg.getWaveform(ch, scratch);
        if (buf.length !== scratch.length) scratch = buf;
        const len = buf.length;
        if (len < 2 || !enabled) continue;

        let scaleUv = uvScale;
        if (scaleUv <= 0) {
          let peak = 10;
          for (let i = 0; i < len; i++) {
            const av = Math.abs(buf[i]!);
            if (av > peak) peak = av;
          }
          scaleUv = peak * 1.15;
        }

        const halfAmp = Math.max(4, laneH * 0.44);
        ctx.strokeStyle = CHANNEL_COLORS[ch % CHANNEL_COLORS.length]!;
        ctx.lineWidth = isSel ? 1.8 : 1.15;
        ctx.beginPath();
        const step = Math.max(1, Math.floor(len / plotW));
        for (let i = 0; i < len; i += step) {
          const x = labelW + (i / (len - 1)) * plotW;
          const norm = Math.max(-1, Math.min(1, buf[i]! / scaleUv));
          const y = yMid - norm * halfAmp;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  });

  // PSD Spectrum canvas draw (updates reactively whenever meanPsd updates)
  $effect(() => {
    if (eeg.status !== 'connected' || !eeg.workbenchOpen || tab !== 'psd' || !psdCanvas) {
      return;
    }
    const psd = eeg.meanPsd;
    const freqRes = eeg.freqRes;
    const canvas = psdCanvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(160, Math.floor(rect.width));
    const h = Math.max(100, Math.floor(rect.height));
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const padL = 36;
    const padR = 12;
    const padT = 12;
    const padB = 22;
    const plotW = Math.max(40, w - padL - padR);
    const plotH = Math.max(40, h - padT - padB);
    const maxHz = 60;

    // Shaded EEG frequency bands
    for (const band of FREQUENCY_BANDS) {
      if (band.low >= maxHz) continue;
      const x0 = padL + (band.low / maxHz) * plotW;
      const x1 = padL + (Math.min(maxHz, band.high) / maxHz) * plotW;
      ctx.fillStyle = `${band.color}22`;
      ctx.fillRect(x0, padT, x1 - x0, plotH);
      ctx.fillStyle = band.color;
      ctx.font = '10px sans-serif';
      ctx.fillText(band.id.slice(0, 1).toUpperCase(), x0 + 4, padT + 11);
    }

    // Determine log/linear max power across 1..60 Hz
    const maxBin = Math.min(psd.length - 1, Math.ceil(maxHz / Math.max(1e-3, freqRes)));
    let maxDb = 1;
    const dbVals = new Float64Array(maxBin + 1);
    for (let k = 1; k <= maxBin; k++) {
      const db = Math.log10(1 + psd[k]!);
      dbVals[k] = db;
      if (db > maxDb) maxDb = db;
    }

    // Plot spectrum curve
    ctx.strokeStyle = '#7fd0cc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 1; k <= maxBin; k++) {
      const hz = k * freqRes;
      const x = padL + (hz / maxHz) * plotW;
      const y = padT + plotH - (dbVals[k]! / maxDb) * plotH;
      if (k === 1) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Axes labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    for (const hz of [0, 10, 20, 30, 40, 50, 60]) {
      const x = padL + (hz / maxHz) * plotW;
      ctx.fillText(`${hz}`, x - 6, h - 6);
    }
    ctx.fillText('Hz', w - 20, h - 6);
  });

  function handleWaveClick(ev: MouseEvent) {
    if (!waveCanvas) return;
    const rect = waveCanvas.getBoundingClientRect();
    const y = ev.clientY - rect.top;
    const ch = Math.floor((y / Math.max(1, rect.height)) * eeg.numChannels);
    if (ch >= 0 && ch < eeg.numChannels) {
      eeg.selectedChannel = eeg.selectedChannel === ch ? null : ch;
    }
  }

  function qualityLabel(q: string): string {
    if (q === 'flat') return fr ? 'Plat' : 'Flat';
    if (q === 'railed') return fr ? 'Saturé' : 'Railed';
    if (q === 'noisy') return fr ? 'Bruité' : 'Noisy';
    return fr ? 'OK' : 'Good';
  }

  function meanBandPower(idx: number): number {
    if (!eeg.bandPowers.length) return 0;
    const bandId = FREQUENCY_BANDS[idx]!.id;
    let sum = 0;
    let count = 0;
    for (let ch = 0; ch < eeg.numChannels; ch++) {
      if (!eeg.montage[ch]?.enabled) continue;
      sum += eeg.bandPowers[ch]?.[bandId] ?? 0;
      count++;
    }
    return count > 0 ? sum / count : 0;
  }

  function addCustomMarker() {
    const trimmed = customMarker.trim();
    if (!trimmed) return;
    eeg.addMarker(trimmed);
    customMarker = '';
  }
</script>

{#if eeg.status === 'connected' && eeg.workbenchOpen}
  <section class="wb" aria-label={fr ? 'Atelier chercheur EEG' : 'EEG Researcher Workbench'}>
    <header class="wb-head">
      <div class="wb-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'waves'} class:active={tab === 'waves'} onclick={() => (tab = 'waves')}>
          {fr ? 'Ondes (µV)' : 'Waveforms (µV)'}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'psd'} class:active={tab === 'psd'} onclick={() => (tab = 'psd')}>
          {fr ? 'Spectre PSD' : 'Spectrum (PSD)'}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'montage'} class:active={tab === 'montage'} onclick={() => (tab = 'montage')}>
          {fr ? 'Montage & Qualité' : 'Montage & Quality'}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'dsp'} class:active={tab === 'dsp'} onclick={() => (tab = 'dsp')}>
          {fr ? 'Filtres & Export CSV' : 'DSP & CSV Export'}
        </button>
      </div>

      <div class="wb-meta">
        <span>{eeg.numChannels} ch · {eeg.samplesPerSec || eeg.sampleRate} Hz</span>
        {#if eeg.recording}
          <span class="wb-rec-badge">● REC {eeg.recordedCount}</span>
        {/if}
        <button type="button" class="wb-close" onclick={() => (eeg.workbenchOpen = false)} aria-label={fr ? 'Fermer' : 'Close'}>
          ✕
        </button>
      </div>
    </header>

    <div class="wb-body">
      {#if tab === 'waves'}
        <div class="wb-toolbar">
          <label class="wb-inline">
            <span>{fr ? 'Échelle:' : 'Scale:'}</span>
            <select bind:value={uvScale}>
              <option value={25}>±25 µV</option>
              <option value={50}>±50 µV</option>
              <option value={100}>±100 µV</option>
              <option value={250}>±250 µV</option>
              <option value={0}>{fr ? 'Auto' : 'Auto'}</option>
            </select>
          </label>
          <button type="button" class="wb-mini-btn" onclick={() => eeg.togglePaused()}>
            {eeg.paused ? (fr ? 'Reprendre' : 'Resume') : (fr ? 'Geler' : 'Freeze')}
          </button>
          <span class="wb-hint">
            {fr ? 'Cliquez sur une trace pour la cibler en 3D.' : 'Click a trace to highlight on 3D brain.'}
          </span>
        </div>
        <canvas bind:this={waveCanvas} class="wb-canvas" onclick={handleWaveClick}></canvas>

      {:else if tab === 'psd'}
        <div class="wb-psd-layout">
          <canvas bind:this={psdCanvas} class="wb-canvas wb-psd-canvas"></canvas>
          <div class="wb-band-cards">
            {#each FREQUENCY_BANDS as band, idx (band.id)}
              <button
                type="button"
                class="wb-band-card"
                class:active={eeg.metric === band.id}
                style:--band-col={band.color}
                onclick={() => eeg.setMetric(band.id)}
              >
                <span class="wb-band-name">{band.label}</span>
                <span class="wb-band-val">{meanBandPower(idx).toFixed(1)} µV²</span>
              </button>
            {/each}
          </div>
        </div>

      {:else if tab === 'montage'}
        <div class="wb-montage-layout" class:has-coin={eeg.montageKind === 'octopus'}>
          {#if eeg.montageKind === 'octopus'}
            <div class="wb-coin-panel">
              <div class="wb-coin-title">Octopus-16 {fr ? 'Broches' : 'Pins'}</div>
              <svg viewBox="-1.08 -1.08 2.16 2.16" class="wb-coin-svg">
                <circle cx="0" cy="0" r="1.02" fill="#1e293b" stroke="#475569" stroke-width="0.03" />
                {#each OCTOPUS_PADS as pad (pad.index)}
                  {@const val = eeg.channelValues[pad.index] ?? 0}
                  {@const norm = Math.min(1, val / Math.max(1e-3, eeg.currentMax))}
                  {@const enabled = eeg.montage[pad.index]?.enabled ?? true}
                  {@const sel = eeg.selectedChannel === pad.index}
                  <g
                    class="wb-coin-pad"
                    role="button"
                    tabindex="0"
                    aria-label={`Channel ${pad.index + 1} (${pad.label})`}
                    onclick={() => (eeg.selectedChannel = sel ? null : pad.index)}
                    onkeydown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        eeg.selectedChannel = sel ? null : pad.index;
                      }
                    }}
                  >
                    <circle
                      cx={pad.x}
                      cy={pad.y}
                      r={sel ? 0.14 : 0.115}
                      fill={!enabled ? '#334155' : `hsl(${Math.round(200 - norm * 160)}, 85%, ${Math.round(40 + norm * 22)}%)`}
                      stroke={sel ? '#7fd0cc' : '#0f172a'}
                      stroke-width={sel ? 0.04 : 0.02}
                    />
                    <text
                      x={pad.x}
                      y={pad.y + 0.03}
                      text-anchor="middle"
                      font-size="0.09"
                      fill="#fff"
                      font-family="monospace"
                    >
                      {pad.label}
                    </text>
                  </g>
                {/each}
              </svg>
              <button type="button" class="wb-mini-btn" onclick={() => eeg.startClickPlace('patch')}>
                {eeg.clickPlaceTarget === 'patch'
                  ? (fr ? 'Annuler placement' : 'Cancel 3D place')
                  : (fr ? 'Placer sur 3D' : 'Place Patch on 3D')}
              </button>
            </div>
          {/if}

          <div class="wb-table-wrap">
            <div class="wb-toolbar">
              <button type="button" class="wb-mini-btn" onclick={() => eeg.resetMontage()}>
                {fr ? 'Réinitialiser montage' : 'Reset montage'}
              </button>
              <span class="wb-hint">
                {fr ? 'Cliquez ⌖ puis cliquez sur le cortex 3D pour placer un canal.' : 'Click ⌖ then click the 3D cortex to place any channel.'}
              </span>
            </div>
            <table class="wb-table">
              <thead>
                <tr>
                  <th>On</th>
                  <th>Ch</th>
                  <th>{fr ? 'Position / Nom' : 'Site / Label'}</th>
                  <th>3D</th>
                  <th>{fr ? 'Qualité' : 'Quality'}</th>
                  <th>Dom Hz</th>
                  <th>RMS</th>
                  <th>{eeg.metric}</th>
                </tr>
              </thead>
              <tbody>
                {#each eeg.montage as site, idx (idx)}
                  {@const q = eeg.quality[idx] ?? 'good'}
                  <tr class:selected={eeg.selectedChannel === idx}>
                    <td>
                      <input
                        type="checkbox"
                        checked={site.enabled}
                        onchange={(e) => eeg.setChannelEnabled(idx, e.currentTarget.checked)}
                      />
                    </td>
                    <td class="mono">{idx + 1}</td>
                    <td>
                      {#if eeg.montageKind === 'octopus'}
                        <input
                          type="text"
                          class="wb-label-input"
                          value={site.label}
                          onchange={(e) => eeg.setChannelLabel(idx, e.currentTarget.value)}
                        />
                      {:else}
                        <select
                          class="wb-site-select"
                          value={site.key}
                          onchange={(e) => eeg.setChannelSite(idx, e.currentTarget.value)}
                        >
                          {#each siteOptions as key (key)}
                            <option value={key}>{key}</option>
                          {/each}
                        </select>
                      {/if}
                    </td>
                    <td>
                      <button
                        type="button"
                        class="wb-pin-btn"
                        class:active={eeg.clickPlaceTarget === idx}
                        onclick={() => eeg.startClickPlace(idx)}
                        title={fr ? 'Placer sur le cerveau 3D' : 'Place on 3D brain'}
                      >
                        ⌖
                      </button>
                    </td>
                    <td><span class={`wb-q wb-q-${q}`}>{qualityLabel(q)}</span></td>
                    <td class="mono">{(eeg.dominantFreqs[idx] ?? 0).toFixed(1)}</td>
                    <td class="mono">{(eeg.rmsValues[idx] ?? 0).toFixed(1)}</td>
                    <td class="mono">{(eeg.channelValues[idx] ?? 0).toFixed(1)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>

      {:else}
        <div class="wb-dsp-grid">
          <div class="wb-dsp-card">
            <h4>{fr ? 'Chaîne DSP temps réel' : 'Real-Time DSP Chain'}</h4>
            <label class="wb-check">
              <input
                type="checkbox"
                checked={eeg.hampelEnabled}
                onchange={(e) => eeg.setHampelEnabled(e.currentTarget.checked)}
              />
              <span>{fr ? 'Filtre anti-pics Hampel (MAD)' : 'Hampel Spike Removal (MAD)'}</span>
            </label>
            <label class="wb-check">
              <input
                type="checkbox"
                checked={eeg.filterEnabled}
                onchange={(e) => eeg.setFilterEnabled(e.currentTarget.checked)}
              />
              <span>{fr ? 'Passe-bande Butterworth (ordre 4)' : 'Butterworth Bandpass (4th order)'}</span>
            </label>
            <div class="wb-btn-row">
              <button type="button" class="wb-mini-btn" class:active={eeg.lowcut === 1 && eeg.highcut === 40} onclick={() => eeg.setBandpassRange(1, 40)}>1–40 Hz</button>
              <button type="button" class="wb-mini-btn" class:active={eeg.lowcut === 0.5 && eeg.highcut === 45} onclick={() => eeg.setBandpassRange(0.5, 45)}>0.5–45 Hz</button>
              <button type="button" class="wb-mini-btn" class:active={eeg.lowcut === 1 && eeg.highcut === 100} onclick={() => eeg.setBandpassRange(1, 100)}>1–100 Hz</button>
            </div>
            <div class="wb-btn-row">
              <span class="wb-sub">{fr ? 'Coupe-bande secteur :' : 'Mains Notch:'}</span>
              <button type="button" class="wb-mini-btn" class:active={eeg.notchHz === null} onclick={() => eeg.setNotchHz(null)}>Off</button>
              <button type="button" class="wb-mini-btn" class:active={eeg.notchHz === 50} onclick={() => eeg.setNotchHz(50)}>50 Hz</button>
              <button type="button" class="wb-mini-btn" class:active={eeg.notchHz === 60} onclick={() => eeg.setNotchHz(60)}>60 Hz</button>
            </div>
          </div>

          <div class="wb-dsp-card">
            <h4>{fr ? 'Enregistrement & Marqueurs' : 'Recording & Event Markers'}</h4>
            <div class="wb-btn-row">
              {#if eeg.recording}
                <button type="button" class="wb-mini-btn wb-rec-stop" onclick={() => eeg.stopRecording()}>
                  ■ {fr ? 'Arrêter' : 'Stop'} ({eeg.recordedCount})
                </button>
              {:else}
                <button type="button" class="wb-mini-btn wb-rec-start" onclick={() => eeg.startRecording()}>
                  ● {fr ? 'Enregistrer' : 'Record'}
                </button>
              {/if}
              <button
                type="button"
                class="wb-mini-btn"
                disabled={eeg.recordedCount === 0}
                onclick={() => eeg.exportCsv()}
              >
                {fr ? 'Télécharger CSV' : 'Export CSV'} ({eeg.recordedCount})
              </button>
            </div>

            <div class="wb-btn-row">
              {#each ['Eyes Open', 'Eyes Closed', 'Jaw Clench', 'Focus'] as preset (preset)}
                <button type="button" class="wb-mini-btn" onclick={() => eeg.addMarker(preset)}>
                  + {preset}
                </button>
              {/each}
            </div>

            <form class="wb-marker-form" onsubmit={(e) => { e.preventDefault(); addCustomMarker(); }}>
              <input
                type="text"
                bind:value={customMarker}
                placeholder={fr ? 'Marqueur personnalisé…' : 'Custom event marker…'}
              />
              <button type="submit" class="wb-mini-btn">+ Tag</button>
            </form>

            {#if eeg.markers.length > 0}
              <div class="wb-markers-list">
                {eeg.markers.slice(-4).map((m) => `${m.timeSec.toFixed(1)}s: ${m.label}`).join(' | ')}
              </div>
            {/if}
          </div>
        </div>
      {/if}
    </div>
  </section>
{/if}

<style>
  .wb {
    position: absolute;
    left: var(--stage-gutter, 20px);
    right: var(--stage-gutter, 20px);
    bottom: 66px;
    height: 236px;
    z-index: 10;
    display: flex;
    flex-direction: column;
    border-radius: 8px;
    border: 1px solid var(--overlay-border, #3d4046);
    background: color-mix(in srgb, var(--overlay-plate, #16171a) 94%, transparent);
    backdrop-filter: blur(12px);
    color: var(--overlay-ink, #f1f2f4);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
    overflow: hidden;
    font-size: 12px;
  }
  .wb-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 10px;
    border-bottom: 1px solid var(--overlay-border, #3d4046);
    background: rgba(0, 0, 0, 0.22);
    gap: 8px;
  }
  .wb-tabs {
    display: flex;
    gap: 4px;
    overflow-x: auto;
  }
  .wb-tabs button {
    border: 0;
    background: transparent;
    color: var(--overlay-ink-muted, #aeb3ba);
    font: inherit;
    font-weight: 600;
    padding: 5px 10px;
    border-radius: 5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .wb-tabs button.active {
    background: color-mix(in srgb, var(--overlay-accent, #7fd0cc) 18%, transparent);
    color: var(--overlay-accent, #7fd0cc);
  }
  .wb-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--overlay-ink-muted);
    white-space: nowrap;
  }
  .wb-rec-badge {
    color: #ef4444;
    font-weight: 700;
  }
  .wb-close {
    border: 0;
    background: transparent;
    color: var(--overlay-ink-muted);
    font-size: 13px;
    cursor: pointer;
    padding: 2px 6px;
  }
  .wb-close:hover {
    color: var(--overlay-ink);
  }
  .wb-body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 6px 10px 8px;
    gap: 6px;
  }
  .wb-toolbar {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .wb-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .wb-inline select,
  .wb-site-select,
  .wb-label-input {
    background: var(--overlay-track, #222428);
    color: var(--overlay-ink);
    border: 1px solid var(--overlay-control-border, #70777f);
    border-radius: 4px;
    padding: 2px 6px;
    font: inherit;
    font-size: 11.5px;
  }
  .wb-label-input {
    width: 64px;
    font-family: var(--font-mono);
  }
  .wb-hint {
    font-size: 11px;
    color: var(--overlay-ink-muted);
  }
  .wb-canvas {
    flex: 1;
    width: 100%;
    min-height: 0;
    border-radius: 4px;
    background: rgba(0, 0, 0, 0.35);
    cursor: pointer;
  }
  .wb-psd-layout {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 220px;
    gap: 10px;
  }
  .wb-psd-canvas {
    height: 100%;
    cursor: default;
  }
  .wb-band-cards {
    display: grid;
    gap: 4px;
    overflow-y: auto;
  }
  .wb-band-card {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 5px 8px;
    border-radius: 5px;
    border: 1px solid var(--overlay-border);
    background: rgba(255, 255, 255, 0.03);
    color: var(--overlay-ink);
    font: inherit;
    font-size: 11.5px;
    cursor: pointer;
  }
  .wb-band-card.active {
    border-color: var(--band-col);
    background: color-mix(in srgb, var(--band-col) 18%, transparent);
  }
  .wb-band-val {
    font-family: var(--font-mono);
    font-weight: 600;
  }
  .wb-montage-layout {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .wb-montage-layout.has-coin {
    grid-template-columns: 150px 1fr;
  }
  .wb-coin-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }
  .wb-coin-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--overlay-ink-muted);
  }
  .wb-coin-svg {
    width: 122px;
    height: 122px;
  }
  .wb-coin-pad {
    cursor: pointer;
  }
  .wb-table-wrap {
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .wb-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11.5px;
  }
  .wb-table th {
    text-align: left;
    color: var(--overlay-ink-muted);
    font-weight: 500;
    padding: 3px 6px;
    border-bottom: 1px solid var(--overlay-border);
  }
  .wb-table td {
    padding: 3px 6px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  }
  .wb-table tr.selected {
    background: rgba(127, 208, 204, 0.12);
  }
  .mono {
    font-family: var(--font-mono);
  }
  .wb-pin-btn {
    border: 1px solid var(--overlay-border);
    background: transparent;
    color: var(--overlay-ink-muted);
    border-radius: 4px;
    padding: 1px 6px;
    cursor: pointer;
  }
  .wb-pin-btn.active {
    border-color: var(--overlay-accent);
    color: var(--overlay-accent);
  }
  .wb-q {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
  }
  .wb-q-good {
    background: rgba(34, 197, 94, 0.2);
    color: #4ade80;
  }
  .wb-q-noisy {
    background: rgba(245, 158, 11, 0.2);
    color: #fbbf24;
  }
  .wb-q-flat {
    background: rgba(148, 163, 184, 0.2);
    color: #94a3b8;
  }
  .wb-q-railed {
    background: rgba(239, 68, 68, 0.2);
    color: #f87171;
  }
  .wb-dsp-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    overflow-y: auto;
  }
  .wb-dsp-card {
    display: grid;
    gap: 8px;
    align-content: start;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid var(--overlay-border);
    background: rgba(255, 255, 255, 0.03);
  }
  .wb-dsp-card h4 {
    margin: 0;
    font-size: 12px;
    color: var(--overlay-ink);
  }
  .wb-check {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
  }
  .wb-btn-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .wb-sub {
    color: var(--overlay-ink-muted);
    font-size: 11px;
  }
  .wb-mini-btn {
    padding: 3px 8px;
    border-radius: 5px;
    border: 1px solid var(--overlay-control-border, #70777f);
    background: var(--overlay-track, #222428);
    color: var(--overlay-ink);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }
  .wb-mini-btn.active {
    border-color: var(--overlay-accent);
    color: var(--overlay-accent);
    background: color-mix(in srgb, var(--overlay-accent) 16%, transparent);
  }
  .wb-mini-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .wb-rec-start {
    border-color: #22c55e;
    color: #4ade80;
  }
  .wb-rec-stop {
    border-color: #ef4444;
    color: #f87171;
  }
  .wb-marker-form {
    display: flex;
    gap: 6px;
  }
  .wb-marker-form input {
    flex: 1;
    padding: 3px 8px;
    border-radius: 4px;
    border: 1px solid var(--overlay-control-border);
    background: var(--overlay-track);
    color: var(--overlay-ink);
    font: inherit;
    font-size: 11.5px;
  }
  .wb-markers-list {
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--overlay-ink-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @media (max-width: 720px) {
    .wb-psd-layout,
    .wb-dsp-grid,
    .wb-montage-layout.has-coin {
      grid-template-columns: 1fr;
    }
  }
</style>
