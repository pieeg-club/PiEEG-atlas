import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformWithOxc, type Plugin, type ResolvedConfig } from 'vite';
import {
  PUBLISHED_TREES,
  publishedFiles,
  publishedRecord,
  recordOf,
} from '../../scripts/published-version.mjs';
import type { PublishedRecord } from '../src/lib/core/assets/published-files.ts';
import { compressGlb, modelLayers } from './meshopt-glb.ts';
import { ASSET_BASE, DATA_BASE } from './site.ts';

const webRoot = fileURLToPath(new URL('../', import.meta.url));
const publicDirectory = resolve(webRoot, '../public');
const remoteManifestPath = resolve(webRoot, '../config/s3-assets-manifest.json');
const publishedModule = resolve(webRoot, 'src/lib/core/assets/published-files.ts');
const elsewhereModule = resolve(webRoot, 'src/lib/core/assets/published-elsewhere.ts');
const serviceWorkerSource = resolve(webRoot, 'src/service-worker.ts');
const prefetchSource = resolve(webRoot, 'src/boot/prefetch.js');

/** The build's record: the app's, with the version the head script and the service worker are given. */
type Published = Record<string, PublishedRecord & { version: string }>;

interface RemoteManifest {
  anatomies: { default: string; anatomies?: { id: string }[] };
  files: Published;
}

function loadPublishedState(dir = publicDirectory): {
  hasLocalTrees: boolean;
  anatomies: { default: string; anatomies?: { id: string }[] };
  published: Published;
} {
  const localIndex = resolve(dir, 'models/anatomies.json');
  if (existsSync(localIndex)) {
    return {
      hasLocalTrees: true,
      anatomies: JSON.parse(readFileSync(localIndex, 'utf8')) as RemoteManifest['anatomies'],
      published: publishedFiles(dir) as Published,
    };
  }
  const remote = JSON.parse(readFileSync(remoteManifestPath, 'utf8')) as RemoteManifest;
  return {
    hasLocalTrees: false,
    anatomies: remote.anatomies,
    published: structuredClone(remote.files),
  };
}

export interface WorkerVersions {
  base: string;
  dataBase?: string;
  files: Record<string, string>;
  gunzipped: Record<string, string>;
  buildAssets?: string[];
}

/** The map the service worker is built with: every file's version, and the contents' version of each `.gz`. */
export function workerVersions(
  published: Published,
  dataBase = DATA_BASE,
  buildAssets?: string[],
): WorkerVersions {
  return {
    base: ASSET_BASE,
    dataBase,
    files: Object.fromEntries(
      Object.entries(published).map(([path, { version }]) => [path, version]),
    ),
    gunzipped: Object.fromEntries(
      Object.entries(published).flatMap(([path, { gunzipped }]) =>
        gunzipped ? [[path, gunzipped.sha256.slice(0, 16)]] : [],
      ),
    ),
    ...(buildAssets ? { buildAssets } : {}),
  };
}

/** The head script starts anatomy downloads only, so it needs no diffusion versions. */
export function headVersions(published: Published): Record<string, string> {
  return Object.fromEntries(
    Object.entries(workerVersions(published).files).filter(([path]) => path.startsWith('models/')),
  );
}

/** The head prefetch script with the published root and the anatomy versions written in. */
export function prefetchScript(versions: Record<string, string>, dataBase = DATA_BASE): string {
  return readFileSync(prefetchSource, 'utf8')
    .replace('__ASSET_BASE__', () => JSON.stringify(dataBase))
    .replace('__PUBLISHED_VERSIONS__', () => JSON.stringify(versions));
}

/** The service worker type-stripped to plain JavaScript, with the version map written in. */
export async function serviceWorkerCode(versions: WorkerVersions): Promise<string> {
  const { code } = await transformWithOxc(
    readFileSync(serviceWorkerSource, 'utf8'),
    serviceWorkerSource,
    { lang: 'ts' },
  );
  return code.replace('__PUBLISHED_VERSIONS__', () => JSON.stringify(versions));
}

/**
 * Every published file's version, sha256 and decoded size. The app imports
 * the map in place of `published-files.ts`; the head script and the service
 * worker get the versions alone.
 */
export function publishedAssets(options?: { publicDir?: string; dataBase?: string }): Plugin {
  const activePublicDir = options?.publicDir ?? publicDirectory;
  const activeDataBase = options?.dataBase ?? DATA_BASE;
  const {
    hasLocalTrees,
    anatomies: initialAnatomies,
    published,
  } = loadPublishedState(activePublicDir);
  /** What the site serves in place of each model layer `public/` holds (meshopt-glb.ts). */
  const compressed = new Map<string, Uint8Array>();
  let outDir: string;
  let building = false;

  return {
    name: 'published-files',
    enforce: 'pre',
    load(id) {
      const file = id.split('?')[0];
      if (file !== publishedModule && file !== elsewhereModule) return null;
      // The anatomies other than the default go to their own chunk, off the first visit's entry.
      const localIndex = resolve(activePublicDir, 'models/anatomies.json');
      const index = existsSync(localIndex)
        ? (JSON.parse(readFileSync(localIndex, 'utf8')) as {
            default: string;
            anatomies?: { id: string }[];
          })
        : initialAnatomies;
      const others = (index.anatomies ?? [])
        .map(({ id }) => `models/${id}/`)
        .filter((prefix) => prefix !== `models/${index.default}/`);
      // No first visit draws tracts, the default anatomy's included, or another atlas's borders,
      // so those files stay off the entry too.
      const elsewhere = (path: string) =>
        others.some((prefix) => path.startsWith(prefix)) ||
        path.startsWith('diffusion/') ||
        /\/borders-[^/]+\.field$/.test(path);
      // The app derives each version from the sha256 (`versionOf`), so neither map carries it.
      const files = Object.fromEntries(
        Object.entries(published)
          .filter(([path]) => elsewhere(path) === (file === elsewhereModule))
          .map(([path, { version: _version, ...record }]) => [path, record]),
      );
      return file === publishedModule
        ? `export default ${JSON.stringify({ base: ASSET_BASE, dataBase: activeDataBase, files })};`
        : `export default ${JSON.stringify(files)};`;
    },
    // Appended to <head> before Vite adds the stylesheet link, so the script still starts
    // ahead of the CSS while <meta charset> stays within the first 1024 bytes (HTML Standard 4.2.5.4).
    transformIndexHtml: {
      order: 'pre',
      handler: () => [
        {
          tag: 'script',
          children: prefetchScript(headVersions(published), activeDataBase),
          injectTo: 'head',
        },
      ],
    },
    // In development a rebuilt asset gets its new version on the next reload.
    configureServer(server) {
      if (!hasLocalTrees) return;
      server.watcher.add(PUBLISHED_TREES.map((tree) => resolve(activePublicDir, tree)));
      server.watcher.on('all', (event, file) => {
        const path = relative(activePublicDir, file).split(sep).join('/');
        if (!PUBLISHED_TREES.some((tree) => path.startsWith(`${tree}/`))) return;
        if (event === 'add' || event === 'change')
          published[path] = publishedRecord(activePublicDir, path);
        else if (event === 'unlink') delete published[path];
        else return;
        for (const id of [publishedModule, elsewhereModule]) {
          const module = server.moduleGraph.getModuleById(id);
          if (module) server.moduleGraph.invalidateModule(module);
        }
        server.ws.send({ type: 'full-reload' });
      });
    },
    // Wherever this build writes, including an `--outDir` given on the command line.
    configResolved(config: ResolvedConfig) {
      outDir = resolve(config.root, config.build.outDir);
      building = config.command === 'build';
    },
    // The site serves the model layers meshopt-compressed and versions them by what it serves;
    // when assets live on S3, `config/s3-assets-manifest.json` already records their compressed hashes.
    async buildStart() {
      if (!building || !hasLocalTrees) return;
      for (const path of modelLayers(activePublicDir)) {
        const bytes = await compressGlb(readFileSync(resolve(activePublicDir, path)));
        compressed.set(path, bytes);
        published[path] = recordOf(bytes, path);
      }
    },
    async closeBundle() {
      // A development server calls this on close, and has no build to write into.
      if (!building) return;
      for (const [path, bytes] of compressed) {
        const target = resolve(outDir, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, bytes);
      }
      writeFileSync(
        resolve(outDir, 'sw.js'),
        await serviceWorkerCode(
          workerVersions(published, activeDataBase, collectBuildAssets(outDir)),
        ),
      );
    },
  };
}

function collectBuildAssets(outDir: string): string[] {
  const assetsDir = resolve(outDir, 'assets');
  if (!existsSync(assetsDir)) return [];
  const results: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else results.push(relative(outDir, full).split(sep).join('/'));
    }
  };
  walk(assetsDir);
  return results;
}
