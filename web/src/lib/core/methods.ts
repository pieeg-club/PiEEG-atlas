import { ASSET_BASE } from '../../../build/site.ts';

/** The methods page, `docs/features/<page>.md`, that documents each tool and feature. */
export const METHODS_PAGES = {
  section: 'sections-and-cuts',
  lesion: 'lesion-report',
  coordinate: 'published-coordinates',
  overlay: 'overlays',
  functions: 'functions',
  deficits: 'deficits',
  tracts: 'tracts',
  anatomy: 'cortical-atlases',
  circuits: 'circuits',
  display: 'dissection-and-display',
} as const;

export type MethodsPage = keyof typeof METHODS_PAGES;

/** The methods site, which deploy.yml builds from docs/ into the published site's docs/. */
export function methodsHref(page?: MethodsPage): string {
  return page ? `${ASSET_BASE}docs/features/${METHODS_PAGES[page]}.html` : `${ASSET_BASE}docs/`;
}

/** Upstream Planum open-source project credited under AGPL-3.0-or-later. */
export const UPSTREAM_PLANUM_HREF = 'https://github.com/JoshuaDuq/planumatlas';

/** Source repository link (configurable via VITE_SOURCE_REPO_URL, defaults to PiEEG Atlas fork). */
export const SOURCE_HREF =
  (import.meta as { env?: Record<string, string | undefined> }).env?.['VITE_SOURCE_REPO_URL'] ||
  'https://github.com/pieeg-club/PiEEG-atlas';

/** Contact address (optional override via VITE_CONTACT_EMAIL). */
export const CONTACT_ADDRESS =
  (import.meta as { env?: Record<string, string | undefined> }).env?.['VITE_CONTACT_EMAIL'] || '';

/** The methods index's section on why Planum shows one brain; docs/index.md labels it. */
export const ONE_BRAIN_ANCHOR = 'why-one-brain';
export const oneBrainHref = (): string => `${methodsHref()}#${ONE_BRAIN_ANCHOR}`;
