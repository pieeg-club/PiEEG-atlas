/** The site's published path: the live viewer, and the development server. */
export const ASSET_BASE = '/';

/** Default S3-compatible CDN base URL serving `models/` and `diffusion/`. */
export const DEFAULT_DATA_BASE = 'https://pieeg.lon1.cdn.digitaloceanspaces.com/atlas/';

function normalizeBase(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) return DEFAULT_DATA_BASE;
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

const envDataBase =
  (import.meta as { env?: Record<string, string | undefined> }).env?.['VITE_DATA_BASE_URL'] ??
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[
    'VITE_DATA_BASE_URL'
  ];

/** Base URL where `models/` and `diffusion/` are hosted (S3 CDN by default, overridable via VITE_DATA_BASE_URL). */
export const DATA_BASE = normalizeBase(envDataBase);

