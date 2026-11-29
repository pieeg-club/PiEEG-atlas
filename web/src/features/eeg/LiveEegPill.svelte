<!--
  Compact floating status pill shown on the stage while Live EEG is streaming,
  allowing quick band switching, Researcher Workbench toggle, pause/resume,
  or disconnect, plus a clear prompt when 3D click-placement is active.
-->
<script lang="ts">
  import { FREQUENCY_BANDS, type BandId } from '../../lib/core/eeg/dsp.ts';
  import type { LiveEegStore } from '../../lib/state/live-eeg.svelte.ts';
  import type { Language } from '../../lib/types/index.ts';

  let {
    eeg,
    lang,
    onOpen,
  }: {
    eeg: LiveEegStore;
    lang: Language;
    onOpen?: () => void;
  } = $props();

  const fr = $derived(lang === 'fr');
</script>

{#if eeg.status === 'connected'}
  <div class="eeg-pill-stack">
    <div class="eeg-pill" role="region" aria-label={fr ? 'EEG en direct' : 'Live EEG'}>
      <button
        type="button"
        class="eeg-pill-head"
        onclick={() => onOpen?.()}
        title={fr ? 'Ouvrir les réglages EEG' : 'Open Live EEG controls'}
      >
        <span class="eeg-dot" class:paused={eeg.paused} aria-hidden="true"></span>
        <span class="eeg-dev">{eeg.deviceName}</span>
        {#if eeg.samplesPerSec > 0}
          <span class="eeg-rate">{eeg.samplesPerSec} Hz</span>
        {/if}
      </button>

      <div class="eeg-bands" role="group" aria-label={fr ? 'Bande' : 'Band'}>
        {#each FREQUENCY_BANDS as band (band.id)}
          <button
            type="button"
            class="eeg-band-btn"
            class:active={eeg.metric === band.id}
            style:--band-color={band.color}
            onclick={() => eeg.setMetric(band.id as BandId)}
          >
            {band.id[0]!.toUpperCase() + band.id.slice(1)}
          </button>
        {/each}
      </div>

      <button
        type="button"
        class="eeg-pill-workbench"
        class:active={eeg.workbenchOpen}
        onclick={() => (eeg.workbenchOpen = !eeg.workbenchOpen)}
        title={fr ? 'Atelier chercheur (Ondes, PSD, Montage, CSV)' : 'Researcher Workbench (Waves, PSD, Montage, CSV)'}
      >
        {fr ? 'Atelier' : 'Workbench'}
      </button>

      <button
        type="button"
        class="eeg-pill-act"
        onclick={() => eeg.togglePaused()}
        aria-label={eeg.paused ? (fr ? 'Reprendre' : 'Resume') : (fr ? 'Pause' : 'Pause')}
      >
        {eeg.paused ? '▶' : '⏸'}
      </button>
      <button
        type="button"
        class="eeg-pill-act eeg-pill-stop"
        onclick={() => void eeg.disconnect()}
        aria-label={fr ? 'Déconnecter' : 'Disconnect'}
      >
        ✕
      </button>
    </div>

    {#if eeg.clickPlaceTarget !== null}
      <div class="eeg-place-banner" role="status">
        <span>
          {eeg.clickPlaceTarget === 'patch'
            ? (fr ? 'Cliquez sur le cortex 3D pour placer le patch Octopus-16' : 'Click on the 3D cortex to place the Octopus-16 patch')
            : (fr
                ? `Cliquez sur le cortex 3D pour placer Ch ${eeg.clickPlaceTarget + 1}`
                : `Click on the 3D cortex to place Ch ${eeg.clickPlaceTarget + 1}`)}
        </span>
        <button type="button" class="eeg-place-cancel" onclick={() => eeg.cancelClickPlace()}>
          {fr ? 'Annuler' : 'Cancel'}
        </button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .eeg-pill-stack {
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 12;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    pointer-events: none;
  }
  .eeg-pill {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--overlay-border, var(--line));
    background: color-mix(in srgb, var(--overlay-plate, var(--surface)) 92%, transparent);
    color: var(--overlay-ink, var(--ink));
    backdrop-filter: blur(10px);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
    font-size: 12px;
    pointer-events: auto;
  }
  .eeg-pill-head {
    display: flex;
    align-items: center;
    gap: 6px;
    border: 0;
    background: none;
    color: var(--overlay-ink, var(--ink));
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    padding: 2px 4px;
  }
  .eeg-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #22c55e;
    box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.25);
  }
  .eeg-dot.paused {
    background: #f59e0b;
    box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.25);
  }
  .eeg-dev {
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .eeg-rate {
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--overlay-ink-muted);
  }
  .eeg-bands {
    display: flex;
    gap: 2px;
    padding: 0 4px;
    border-left: 1px solid var(--overlay-border, var(--line));
    border-right: 1px solid var(--overlay-border, var(--line));
  }
  .eeg-band-btn {
    border: 0;
    background: transparent;
    color: var(--overlay-ink-muted, var(--ink-muted));
    font: inherit;
    font-size: 11px;
    padding: 2px 6px;
    border-radius: 999px;
    cursor: pointer;
  }
  .eeg-band-btn.active {
    background: color-mix(in srgb, var(--band-color) 24%, transparent);
    color: var(--overlay-ink, var(--ink));
    font-weight: 600;
  }
  .eeg-pill-workbench {
    border: 1px solid var(--overlay-border, var(--line));
    background: transparent;
    color: var(--overlay-ink-muted, var(--ink-muted));
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    cursor: pointer;
  }
  .eeg-pill-workbench.active {
    border-color: var(--overlay-accent, #7fd0cc);
    color: var(--overlay-accent, #7fd0cc);
    background: color-mix(in srgb, var(--overlay-accent, #7fd0cc) 15%, transparent);
  }
  .eeg-pill-act {
    border: 0;
    background: transparent;
    color: var(--overlay-ink-muted, var(--ink-muted));
    font-size: 12px;
    cursor: pointer;
    padding: 2px 5px;
    border-radius: 4px;
  }
  .eeg-pill-act:hover {
    color: var(--overlay-ink, var(--ink));
  }
  .eeg-pill-stop:hover {
    color: var(--overlay-danger, #ef4444);
  }
  .eeg-place-banner {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px 12px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--overlay-accent, #7fd0cc) 20%, var(--overlay-plate, #16171a));
    border: 1px solid var(--overlay-accent, #7fd0cc);
    color: var(--overlay-ink);
    font-size: 12px;
    font-weight: 500;
    pointer-events: auto;
  }
  .eeg-place-cancel {
    border: 0;
    background: rgba(255, 255, 255, 0.14);
    color: var(--overlay-ink);
    border-radius: 999px;
    padding: 2px 8px;
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }
  @media (max-width: 720px) {
    .eeg-bands,
    .eeg-rate {
      display: none;
    }
  }
</style>
