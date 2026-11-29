import PUBLISHED, { type PublishedRecord } from './published-files.ts';

export type AssetErrorCode = 'asset-fetch' | 'asset-updated';

/** Thrown for any published download: `asset-fetch` (network or HTTP) or `asset-updated` (bytes from another deploy). */
export class AssetError extends Error {
  code: AssetErrorCode;
  status?: number;

  constructor(
    code: AssetErrorCode,
    message: string,
    { status, cause }: { status?: number; cause?: unknown } = {},
  ) {
    super(message, { cause });
    this.name = 'AssetError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

/**
 * Revalidate same-origin GitHub Pages URLs; allow standard HTTP caching for external
 * content-versioned S3/CDN URLs (`?v=<sha256>`).
 */
const REVALIDATE = { cache: 'no-cache', priority: 'high' } as const;
const CDN_FETCH = { cache: 'default', priority: 'high' } as const;

function resolvePublishedPath(address: URL): string | null {
  const dataBase = PUBLISHED.dataBase;
  if (dataBase && /^https?:\/\//.test(dataBase)) {
    const root = new URL(dataBase).href;
    const clean = `${address.origin}${address.pathname}`;
    if (clean.startsWith(root)) return decodeURIComponent(clean.slice(root.length));
  }
  const effectiveBase = dataBase && !/^https?:\/\//.test(dataBase) ? dataBase : PUBLISHED.base;
  if (address.pathname.startsWith(effectiveBase)) {
    return decodeURIComponent(address.pathname.slice(effectiveBase.length));
  }
  if (address.pathname.startsWith(PUBLISHED.base)) {
    return decodeURIComponent(address.pathname.slice(PUBLISHED.base.length));
  }
  return null;
}

/**
 * The build's record of a published file, or null when there is no published
 * map. A file the map does not list is an error: the viewer only asks for
 * what the manifests name, and those are in the map.
 */
export function publishedRecord(url: string | URL): PublishedRecord | null {
  if (!PUBLISHED.files) return null;
  const address = new URL(url, globalThis.location?.href ?? 'http://localhost/');
  const path = resolvePublishedPath(address);
  const record = path === null ? undefined : PUBLISHED.files[path];
  if (!record) throw new AssetError('asset-fetch', `Not a published file: ${address.pathname}`);
  return record;
}

/**
 * The 16-hex-digit version a published file's URL carries: its sha256's first digits
 * (scripts/published-version.mjs), so the map the app loads does not carry it twice.
 */
export const versionOf = (record: PublishedRecord): string => record.sha256.slice(0, 16);

/**
 * Adds the published files kept off the first visit's map: the anatomies other than the default,
 * before one of them is opened, every tract dataset, before its files are read, and every
 * anatomy's atlas borders, before one is drawn.
 */
export async function loadOtherAnatomyFiles(): Promise<void> {
  if (!PUBLISHED.files) return;
  Object.assign(PUBLISHED.files, (await import('./published-elsewhere.ts')).default);
}

/** Each file carries its own content version, so a deploy re-downloads only what changed. */
function versioned(url: string | URL): string {
  const record = publishedRecord(url);
  if (!record) return String(url);
  const pinned = new URL(url, globalThis.location?.href);
  pinned.searchParams.set('v', versionOf(record));
  return pinned.href;
}

export const fetchPublished = (url: string | URL, options?: RequestInit): Promise<Response> => {
  const target = versioned(url);
  const isRemote = /^https?:\/\//.test(PUBLISHED.dataBase ?? '') && target.startsWith('http');
  return fetch(target, { ...(isRemote ? CDN_FETCH : REVALIDATE), ...options });
};

/**
 * Reload without the stored anatomy. A retry follows a failure the reader
 * cannot diagnose, and a bad stored copy would otherwise fail the same way.
 */
export async function reloadWithoutStoredModels(): Promise<void> {
  if ('caches' in globalThis) {
    try {
      for (const name of await caches.keys()) {
        if (name.startsWith('planum-models')) await caches.delete(name);
      }
    } catch (error) {
      // Cache Storage blocked by the browser's storage settings: a plain reload is all there is.
      if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error;
    }
  }
  globalThis.location.reload();
}

/** The same instruction, for loaders that build their own request. */
export const REVALIDATE_HEADER = { 'Cache-Control': 'no-cache' };
