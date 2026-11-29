<!--
  Compact floating status pill shown on the stage while Live EEG is streaming,
  allowing quick band switching, pause/resume, or disconnect without keeping
  the full popover open.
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
  <div class="eeg-pill" role="region" aria-label={fr ? 'EEG en direct' : 'Live EEG'}>
    <button
      type="button"
      class="eeg-pill-head"
      onclick={() => onOpen?.()}
      title={fr ? 'Ouvrir les réglages EEG' : 'Open Live EEG controls'}
    >
      <span class="eeg-dot" class:paused={eeg.paused} aria-hidden="true"></span>
      <span class="eeg-dev">{eeg.deviceName}</span>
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
{/if}

<style>
  .eeg-pill {
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 12;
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
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
  @media (max-width: 640px) {
    .eeg-bands {
      display: none;
    }
  }
</style>
