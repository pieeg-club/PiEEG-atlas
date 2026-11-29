<script lang="ts">
  import { OWN_KEYS_ATTRIBUTE } from '../../lib/core/keyboard.ts';
  import type { OfflineTier } from '../../lib/core/assets/offline-cache.ts';
  import type { OfflineCacheStore } from '../../lib/state/offline-cache.svelte.ts';
  import type { Language } from '../../lib/types/index.ts';
  import IconButton from '../../lib/ui/IconButton.svelte';
  import Popover from '../../lib/ui/Popover.svelte';

  interface Props {
    lang: Language;
    store: OfflineCacheStore;
    anatomyLabel: string;
    open?: boolean;
  }

  let { lang, store, anatomyLabel, open = $bindable(false) }: Props = $props();

  const COPY = {
    en: {
      button: 'Offline access',
      title: 'Offline access',
      online: 'Online',
      offline: 'Offline',
      ready: 'Available offline',
      partial: 'Partially cached',
      notCached: 'Not saved for offline use',
      unsupported: 'Offline storage is unavailable in this browser.',
      needOnline: 'Connect to the internet to download.',
      currentAnatomy: (name: string) => `Current anatomy (${name})`,
      fullAtlas: 'Full atlas (all anatomies & tracts)',
      cached: 'Cached',
      downloading: 'Downloading…',
      cancel: 'Cancel download',
      clear: 'Clear offline cache',
      files: (done: number, total: number) => `${done} / ${total} files`,
    },
    fr: {
      button: 'Accès hors ligne',
      title: 'Accès hors ligne',
      online: 'En ligne',
      offline: 'Hors ligne',
      ready: 'Disponible hors ligne',
      partial: 'Partiellement en cache',
      notCached: 'Non enregistré hors ligne',
      unsupported: 'Le stockage hors ligne est indisponible dans ce navigateur.',
      needOnline: 'Connectez-vous à Internet pour télécharger.',
      currentAnatomy: (name: string) => `Anatomie actuelle (${name})`,
      fullAtlas: 'Atlas complet (toutes anatomies et faisceaux)',
      cached: 'En cache',
      downloading: 'Téléchargement…',
      cancel: 'Annuler le téléchargement',
      clear: 'Vider le cache hors ligne',
      files: (done: number, total: number) => `${done} / ${total} fichiers`,
    },
  } as const;

  const copy = $derived(COPY[lang]);

  $effect(() => {
    if (open) void store.refresh();
  });

  function formatSize(bytes: number): string {
    if (bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb >= 1000) return `${(mb / 1024).toFixed(2)} GB`;
    if (mb >= 10) return `${Math.round(mb)} MB`;
    return `${mb.toFixed(1)} MB`;
  }

  const inv = $derived(store.inventory);
  const anatomyDone = $derived(
    Boolean(
      inv?.shellCached &&
        inv.anatomy.files > 0 &&
        inv.anatomy.cachedFiles >= inv.anatomy.files,
    ),
  );
  const fullDone = $derived(
    Boolean(
      inv?.shellCached && inv.full.files > 0 && inv.full.cachedFiles >= inv.full.files,
    ),
  );
  const hasAnyCached = $derived(
    Boolean(inv && (inv.shellCached || inv.full.cachedBytes > 0)),
  );
  const statusText = $derived.by(() => {
    if (!inv) return copy.notCached;
    if (!inv.supported) return copy.unsupported;
    if (anatomyDone) return copy.ready;
    if (inv.full.cachedBytes > 0) return copy.partial;
    return copy.notCached;
  });

  const progressPercent = $derived.by(() => {
    const p = store.progress;
    if (!p || p.totalBytes <= 0) return 0;
    return Math.min(100, Math.round((p.loadedBytes / p.totalBytes) * 100));
  });

  function start(tier: OfflineTier) {
    void store.download(tier);
  }
</script>

<Popover bind:open class="masthead-menu offline-menu">
  {#snippet trigger({ props })}
    <IconButton
      {...props}
      aria-haspopup={undefined}
      class="offline-button"
      icon={anatomyDone ? 'check' : 'offline'}
      data-cached={anatomyDone || undefined}
      data-downloading={store.status === 'downloading' || undefined}
      label={copy.button}
      data-tooltip={copy.button}
      {...{ [OWN_KEYS_ATTRIBUTE]: '' }}
    />
  {/snippet}
  {#snippet children()}
    <div class="offline-panel" {...{ [OWN_KEYS_ATTRIBUTE]: '' }}>
      <div class="offline-header">
        <span class="offline-title">{copy.title}</span>
        <span class="offline-badge" data-online={store.online}>
          {store.online ? copy.online : copy.offline}
        </span>
      </div>
      <p class="offline-status">{statusText}</p>

      {#if store.status === 'downloading' && store.progress}
        <div class="offline-progress">
          <div class="offline-progress-row">
            <span>{copy.downloading}</span>
            <span>{progressPercent}%</span>
          </div>
          <div
            class="offline-bar"
            role="progressbar"
            aria-valuenow={progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div class="offline-bar-fill" style:width="{progressPercent}%"></div>
          </div>
          <div class="offline-progress-meta">
            <span>{formatSize(store.progress.loadedBytes)} / {formatSize(store.progress.totalBytes)}</span>
            <span>{copy.files(store.progress.completedFiles, store.progress.totalFiles)}</span>
          </div>
          <button type="button" class="offline-action secondary" onclick={() => store.cancel()}>
            {copy.cancel}
          </button>
        </div>
      {:else if inv?.supported}
        <div class="offline-tiers">
          <button
            type="button"
            class="offline-tier"
            disabled={!store.online || anatomyDone}
            onclick={() => start('anatomy')}
          >
            <span class="tier-name">{copy.currentAnatomy(anatomyLabel)}</span>
            <span class="tier-size">
              {#if anatomyDone}
                {copy.cached} · {formatSize(inv.anatomy.totalBytes)}
              {:else if inv.anatomy.cachedBytes > 0}
                {formatSize(inv.anatomy.cachedBytes)} / {formatSize(inv.anatomy.totalBytes)}
              {:else}
                {formatSize(inv.anatomy.totalBytes)}
              {/if}
            </span>
          </button>

          <button
            type="button"
            class="offline-tier"
            disabled={!store.online || fullDone}
            onclick={() => start('full')}
          >
            <span class="tier-name">{copy.fullAtlas}</span>
            <span class="tier-size">
              {#if fullDone}
                {copy.cached} · {formatSize(inv.full.totalBytes)}
              {:else if inv.full.cachedBytes > 0}
                {formatSize(inv.full.cachedBytes)} / {formatSize(inv.full.totalBytes)}
              {:else}
                {formatSize(inv.full.totalBytes)}
              {/if}
            </span>
          </button>
        </div>

        {#if !store.online}
          <p class="offline-note">{copy.needOnline}</p>
        {/if}
      {/if}

      {#if store.error}
        <p class="offline-error" role="alert">{store.error}</p>
      {/if}

      {#if hasAnyCached && store.status !== 'downloading'}
        <button type="button" class="offline-action danger" onclick={() => void store.clear()}>
          {copy.clear}
        </button>
      {/if}
    </div>
  {/snippet}
</Popover>

<style>
  @layer features {
    :global(.masthead-end .offline-button[data-cached]) {
      color: var(--accent);
    }
    :global(.masthead-end .offline-button[data-downloading]) {
      color: var(--accent);
      animation: offline-pulse 1.4s ease-in-out infinite;
    }
    @keyframes offline-pulse {
      0%,
      100% {
        opacity: 1;
      }
      50% {
        opacity: 0.45;
      }
    }
    :global(.popover.offline-menu) {
      width: min(20rem, calc(100vw - 2 * var(--space-3)));
    }
    .offline-panel {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
      padding: var(--space-3);
    }
    .offline-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-2);
    }
    .offline-title {
      font-size: var(--text-ui);
      font-weight: 600;
      color: var(--text-primary);
    }
    .offline-badge {
      padding: 1px var(--space-2);
      border-radius: 999px;
      font-size: var(--text-caption);
      background: var(--surface-tonal);
      color: var(--text-secondary);
    }
    .offline-badge[data-online='true'] {
      color: var(--accent);
    }
    .offline-status {
      margin: 0;
      font-size: var(--text-caption);
      color: var(--text-secondary);
    }
    .offline-tiers {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }
    .offline-tier {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      width: 100%;
      padding: var(--space-2);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-control);
      background: var(--surface-base);
      color: var(--text-primary);
      font: inherit;
      text-align: left;
      cursor: pointer;
    }
    .offline-tier:hover:not(:disabled) {
      background: var(--surface-hover);
      border-color: var(--border-strong, var(--border-subtle));
    }
    .offline-tier:disabled {
      opacity: 0.65;
      cursor: default;
    }
    .tier-name {
      font-size: var(--text-ui);
      font-weight: 500;
    }
    .tier-size {
      font-size: var(--text-caption);
      color: var(--text-secondary);
    }
    .offline-progress {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }
    .offline-progress-row,
    .offline-progress-meta {
      display: flex;
      justify-content: space-between;
      font-size: var(--text-caption);
      color: var(--text-secondary);
    }
    .offline-bar {
      width: 100%;
      height: 6px;
      border-radius: 999px;
      background: var(--surface-tonal);
      overflow: hidden;
    }
    .offline-bar-fill {
      height: 100%;
      background: var(--accent);
      transition: width 150ms linear;
    }
    .offline-action {
      width: 100%;
      min-height: var(--control-height);
      padding: var(--space-1) var(--space-2);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-control);
      background: none;
      color: var(--text-primary);
      font: inherit;
      font-size: var(--text-ui);
      cursor: pointer;
    }
    .offline-action:hover {
      background: var(--surface-hover);
    }
    .offline-action.danger {
      color: var(--text-secondary);
    }
    .offline-note,
    .offline-error {
      margin: 0;
      font-size: var(--text-caption);
      color: var(--text-secondary);
    }
    .offline-error {
      color: var(--danger, #c62828);
    }
  }
</style>
