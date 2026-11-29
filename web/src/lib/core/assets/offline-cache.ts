import PUBLISHED, { type PublishedRecord } from './published-files.ts';
import { loadOtherAnatomyFiles, versionOf } from './published-assets.ts';

export const MODEL_CACHE = 'planum-models';
export const SHELL_CACHE = 'planum-shell';
export const ASSET_CACHE = 'planum-assets';

export type OfflineTier = 'anatomy' | 'full';

export interface TierSummary {
  files: number;
  cachedFiles: number;
  totalBytes: number;
  cachedBytes: number;
}

export interface OfflineInventory {
  supported: boolean;
  shellCached: boolean;
  anatomy: TierSummary;
  full: TierSummary;
}

export interface OfflineDownloadProgress {
  loadedBytes: number;
  totalBytes: number;
  completedFiles: number;
  totalFiles: number;
}

const CONCURRENCY = 4;

function dataRootUrl(): URL {
  const base = PUBLISHED.dataBase ?? PUBLISHED.base;
  return new URL(base, globalThis.location?.href ?? 'http://localhost/');
}

export function publishedUrl(path: string, record: PublishedRecord): URL {
  const url = new URL(path, dataRootUrl());
  url.searchParams.set('v', versionOf(record));
  return url;
}

/** Matches `service-worker.ts` `cacheKey`: pathname+search for same-origin, full href for cross-origin. */
export function publishedCacheKey(url: URL): string {
  const origin = globalThis.location?.origin;
  return origin && url.origin === origin ? url.pathname + url.search : url.href;
}

function isAnatomyPath(path: string, anatomyId: string): boolean {
  return path === 'models/anatomies.json' || path.startsWith(`models/${anatomyId}/`);
}

function cacheKeyFromRequestUrl(requestUrl: string): string {
  const url = new URL(requestUrl, globalThis.location?.href ?? 'http://localhost/');
  return publishedCacheKey(url);
}

export async function inspectOfflineCache(anatomyId: string): Promise<OfflineInventory> {
  if (typeof caches === 'undefined' || !PUBLISHED.files) {
    const empty: TierSummary = { files: 0, cachedFiles: 0, totalBytes: 0, cachedBytes: 0 };
    return { supported: false, shellCached: false, anatomy: empty, full: empty };
  }
  await loadOtherAnatomyFiles();
  const entries = Object.entries(PUBLISHED.files);
  const cachedKeys = new Set<string>();
  if (await caches.has(MODEL_CACHE)) {
    const cache = await caches.open(MODEL_CACHE);
    for (const req of await cache.keys()) {
      cachedKeys.add(cacheKeyFromRequestUrl(req.url));
    }
  }
  let shellCached = false;
  if (await caches.has(SHELL_CACHE)) {
    const shell = await caches.open(SHELL_CACHE);
    shellCached = (await shell.match(PUBLISHED.base)) !== undefined;
  }

  const anatomy: TierSummary = { files: 0, cachedFiles: 0, totalBytes: 0, cachedBytes: 0 };
  const full: TierSummary = { files: 0, cachedFiles: 0, totalBytes: 0, cachedBytes: 0 };

  for (const [path, record] of entries) {
    const key = publishedCacheKey(publishedUrl(path, record));
    const hit = cachedKeys.has(key);
    full.files += 1;
    full.totalBytes += record.size;
    if (hit) {
      full.cachedFiles += 1;
      full.cachedBytes += record.size;
    }
    if (isAnatomyPath(path, anatomyId)) {
      anatomy.files += 1;
      anatomy.totalBytes += record.size;
      if (hit) {
        anatomy.cachedFiles += 1;
        anatomy.cachedBytes += record.size;
      }
    }
  }

  return { supported: true, shellCached, anatomy, full };
}

async function cacheShellViaWorker(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  const target = registration?.active;
  if (!target) return;
  await new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(resolve, 15_000);
    channel.port1.onmessage = () => {
      clearTimeout(timer);
      resolve();
    };
    target.postMessage({ type: 'cache-shell' }, [channel.port2]);
  });
}

async function cacheShellFallback(): Promise<void> {
  if (typeof caches === 'undefined') return;
  const shell = await caches.open(SHELL_CACHE);
  if (await shell.match(PUBLISHED.base)) return;
  try {
    const response = await fetch(PUBLISHED.base, {
      cache: 'no-cache',
      credentials: 'same-origin',
    });
    if (response.ok && response.status === 200) {
      await shell.put(PUBLISHED.base, response);
    }
  } catch {
    // Offline or unavailable; leave for service worker navigation.
  }
}

export async function downloadOfflineTier(
  tier: OfflineTier,
  anatomyId: string,
  options: {
    signal?: AbortSignal;
    onProgress?: (progress: OfflineDownloadProgress) => void;
  } = {},
): Promise<void> {
  if (typeof caches === 'undefined' || !PUBLISHED.files) {
    throw new Error('Offline storage is unavailable in this browser.');
  }
  const { signal, onProgress } = options;
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  // Ask the browser to mark origin storage persistent so large model caches are not evicted.
  void navigator.storage?.persist?.().catch(() => false);

  await loadOtherAnatomyFiles();
  await Promise.all([cacheShellViaWorker(), cacheShellFallback()]);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const entries = Object.entries(PUBLISHED.files).filter(
    ([path]) => tier === 'full' || isAnatomyPath(path, anatomyId),
  );
  const cache = await caches.open(MODEL_CACHE);
  const existingKeys = new Set(
    (await cache.keys()).map((req) => cacheKeyFromRequestUrl(req.url)),
  );

  let totalBytes = 0;
  let baseLoadedBytes = 0;
  let completedFiles = 0;
  const totalFiles = entries.length;
  const queue: { path: string; record: PublishedRecord; url: URL; key: string }[] = [];

  for (const [path, record] of entries) {
    const url = publishedUrl(path, record);
    const key = publishedCacheKey(url);
    totalBytes += record.size;
    if (existingKeys.has(key)) {
      baseLoadedBytes += record.size;
      completedFiles += 1;
    } else {
      queue.push({ path, record, url, key });
    }
  }

  const inflightBytes = new Map<string, number>();
  const emit = () => {
    let active = 0;
    for (const bytes of inflightBytes.values()) active += bytes;
    onProgress?.({
      loadedBytes: Math.min(totalBytes, baseLoadedBytes + active),
      totalBytes,
      completedFiles,
      totalFiles,
    });
  };
  emit();

  if (queue.length === 0) return;

  let cursor = 0;
  const isRemoteOrigin = /^https?:\/\//.test(PUBLISHED.dataBase ?? '');

  const worker = async () => {
    for (;;) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const item = queue[cursor++];
      if (!item) return;

      const remote = isRemoteOrigin && item.url.origin !== globalThis.location?.origin;
      const response = await fetch(item.url.href, {
        ...(signal ? { signal } : {}),
        cache: remote ? 'default' : 'no-cache',
        ...(remote ? { mode: 'cors', credentials: 'omit' } : {}),
      });
      if (!response.ok || response.status !== 200) {
        throw new Error(`HTTP ${response.status} while caching ${item.path}`);
      }

      let bytes: ArrayBuffer;
      if (response.body) {
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.byteLength;
          inflightBytes.set(item.key, Math.min(item.record.size, received));
          emit();
        }
        const merged = new Uint8Array(received);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        bytes = merged.buffer;
      } else {
        bytes = await response.arrayBuffer();
      }

      inflightBytes.delete(item.key);
      await cache.put(item.key, new Response(bytes, { status: 200, headers: response.headers }));
      baseLoadedBytes += item.record.size;
      completedFiles += 1;
      emit();
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
}

export async function clearOfflineCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await Promise.all([
    caches.delete(MODEL_CACHE),
    caches.delete(SHELL_CACHE),
    caches.delete(ASSET_CACHE),
  ]);
}
