import {
  clearOfflineCache,
  downloadOfflineTier,
  inspectOfflineCache,
  type OfflineDownloadProgress,
  type OfflineInventory,
  type OfflineTier,
} from '../core/assets/offline-cache.ts';

export type OfflineStatus = 'idle' | 'downloading' | 'error';

export function createOfflineCacheStore(getAnatomyId: () => string) {
  let inventory = $state<OfflineInventory | null>(null);
  let status = $state<OfflineStatus>('idle');
  let activeTier = $state<OfflineTier | null>(null);
  let progress = $state<OfflineDownloadProgress | null>(null);
  let error = $state<string | null>(null);
  let online = $state(typeof navigator !== 'undefined' ? navigator.onLine : true);
  let controller: AbortController | null = null;

  if (typeof window !== 'undefined') {
    const syncOnline = () => {
      online = navigator.onLine;
    };
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
  }

  async function refresh(): Promise<void> {
    inventory = await inspectOfflineCache(getAnatomyId());
  }

  async function download(tier: OfflineTier): Promise<void> {
    if (status === 'downloading') return;
    controller?.abort();
    const nextController = new AbortController();
    controller = nextController;
    status = 'downloading';
    activeTier = tier;
    error = null;
    progress = null;
    try {
      await downloadOfflineTier(tier, getAnatomyId(), {
        signal: nextController.signal,
        onProgress: (next) => {
          progress = next;
        },
      });
      status = 'idle';
      activeTier = null;
      await refresh();
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        status = 'idle';
        activeTier = null;
        await refresh();
        return;
      }
      status = 'error';
      activeTier = null;
      error = (err as Error).message || 'Download failed';
      await refresh();
    } finally {
      if (controller === nextController) controller = null;
    }
  }

  function cancel(): void {
    controller?.abort();
  }

  async function clear(): Promise<void> {
    if (status === 'downloading') cancel();
    error = null;
    await clearOfflineCache();
    await refresh();
  }

  return {
    get inventory() {
      return inventory;
    },
    get status() {
      return status;
    },
    get activeTier() {
      return activeTier;
    },
    get progress() {
      return progress;
    },
    get error() {
      return error;
    },
    get online() {
      return online;
    },
    refresh,
    download,
    cancel,
    clear,
  };
}

export type OfflineCacheStore = ReturnType<typeof createOfflineCacheStore>;
