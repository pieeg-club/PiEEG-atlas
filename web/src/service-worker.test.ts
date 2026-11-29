import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { serviceWorkerCode } from '../build/published-files.ts';
import type { WorkerVersions } from '../build/published-files.ts';

describe('the service worker', () => {
  const ORIGIN = 'https://example.org';
  const versionOf = (body: string) => createHash('sha256').update(body).digest('hex').slice(0, 16);
  const bodyOf = (path: string) => `bytes:${path}`;

  /** The deploy's files, each published with the hash of the body the stub server returns for it. */
  function deploy(paths: string[]): WorkerVersions {
    return {
      base: '/neuroatlas/',
      files: Object.fromEntries(paths.map((path) => [path, versionOf(bodyOf(path))])),
      gunzipped: {},
    };
  }

  const DEFAULT_FILES = [
    'models/bert/cortex-destrieux.glb',
    'models/bert/manifest.json',
    'models/bert/nextbrain.glb',
    'models/bert/structures.glb',
    'diffusion/snail-subject-1/bundles_af.left.trk.gz',
  ];

  type Handler = (event: unknown) => void;

  /** Loads the type-stripped worker the build writes into a stub of a worker scope. */
  async function bootWorker(published = deploy(DEFAULT_FILES)) {
    const listeners = new Map<string, Handler>();
    const storage = new Map<string, Map<string, Response>>();
    const fetched: string[] = [];
    const fetchOptions: (RequestInit | undefined)[] = [];
    const fetchedRequests: Request[] = [];
    const responses = new Map<string, { status: number; body: string }>();

    const cacheFor = (name: string) => {
      if (!storage.has(name)) storage.set(name, new Map());
      const entries = storage.get(name)!;
      return {
        // A key as the page's code passes it, or as `keys()` lists it.
        match: async (key: string | { key: string }) =>
          entries.get(typeof key === 'string' ? key : key.key)?.clone(),
        put: async (key: string, value: Response) => {
          entries.set(String(key), value);
        },
        keys: async () =>
          [...entries.keys()].map((key) => ({ url: new URL(key, ORIGIN).href, key })),
        delete: async (request: { key: string }) => entries.delete(request.key),
      };
    };
    const caches = {
      open: async (name: string) => cacheFor(name),
      has: async (name: string) => storage.has(name),
      keys: async () => [...storage.keys()],
      delete: async (name: string) => storage.delete(name),
    };
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (type: string, handler: Handler) => listeners.set(type, handler),
      skipped: false,
      claimed: false,
      skipWaiting: () => {
        self.skipped = true;
      },
      clients: {
        claim: async () => {
          self.claimed = true;
        },
      },
    };
    const fetchStub = async (url: string | { url: string }, options?: RequestInit) => {
      const address = typeof url === 'string' ? url : url.url;
      fetched.push(address);
      fetchOptions.push(options);
      if (url instanceof Request) fetchedRequests.push(url);
      const path = new URL(address, ORIGIN).pathname.replace('/neuroatlas/', '');
      const made = responses.get(path) ?? { status: 200, body: bodyOf(path) };
      return new Response(made.body, { status: made.status });
    };

    new Function('self', 'caches', 'fetch', await serviceWorkerCode(published))(
      self,
      caches,
      fetchStub,
    );

    /** The answer the page gets, after anything the worker kept alive to store has finished. */
    const request = async (url: string, method = 'GET', mode = 'cors', headers?: HeadersInit) => {
      let answered: Promise<Response> | undefined;
      const lifetime: Promise<unknown>[] = [];
      listeners.get('fetch')!({
        // A page's request; a navigation cannot be constructed outside a browser.
        request:
          mode === 'navigate' ? { method, url, mode } : new Request(url, { method, headers }),
        respondWith: (promise: Promise<Response>) => {
          answered = promise;
        },
        waitUntil: (promise: Promise<unknown>) => {
          lifetime.push(promise);
        },
      });
      if (!answered) return undefined;
      const response = await answered;
      await Promise.all(lifetime);
      return response;
    };
    /** The page hands over a file it downloaded before the worker controlled it. */
    const handOver = async (url: string, body: string, headers: [string, string][] = []) => {
      const lifetime: Promise<unknown>[] = [];
      listeners.get('message')!({
        data: { url, headers, body: new Blob([body]) },
        waitUntil: (promise: Promise<unknown>) => lifetime.push(promise),
      });
      await Promise.all(lifetime);
    };
    const activate = async () => {
      let finished: Promise<unknown> | undefined;
      listeners.get('activate')!({
        waitUntil: (promise: Promise<unknown>) => (finished = promise),
      });
      await finished;
    };
    return {
      self,
      listeners,
      storage,
      fetched,
      fetchOptions,
      fetchedRequests,
      responses,
      request,
      handOver,
      activate,
      published,
    };
  }
  type Worker = Awaited<ReturnType<typeof bootWorker>>;

  const urlOf = (
    worker: Worker,
    path: string,
    version: string | null = worker.published.files[path],
  ) => `${ORIGIN}/neuroatlas/${path}${version === null ? '' : `?v=${version}`}`;
  const stored = (worker: Worker) => [...(worker.storage.get('planum-models')?.keys() ?? [])];

  it('SW-02 stores a published file on first request and serves it from storage after', async () => {
    const worker = await bootWorker();
    const url = urlOf(worker, 'models/bert/cortex-destrieux.glb');
    await worker.request(url);
    expect(worker.fetched).toHaveLength(1);
    const again = await worker.request(url);
    expect(worker.fetched).toHaveLength(1);
    expect(await again!.text()).toBe(bodyOf('models/bert/cortex-destrieux.glb'));
  });

  it('SW-02 stores metadata and diffusion files, which are content-versioned too', async () => {
    const worker = await bootWorker();
    for (const path of [
      'models/bert/manifest.json',
      'diffusion/snail-subject-1/bundles_af.left.trk.gz',
    ]) {
      expect(await worker.request(urlOf(worker, path))).toBeTruthy();
    }
    expect(stored(worker)).toHaveLength(2);
  });

  it('SW-03 intercepts only this deploy’s version of a published file and the build’s own files', async () => {
    const worker = await bootWorker();
    const path = 'models/bert/cortex-destrieux.glb';
    expect(await worker.request(urlOf(worker, path, null))).toBeUndefined();
    expect(await worker.request(urlOf(worker, path, 'previousdeploy00'))).toBeUndefined();
    expect(
      await worker.request(`${ORIGIN}/neuroatlas/models/bert/unpublished.glb?v=1`),
    ).toBeUndefined();
    expect(
      await worker.request(
        `https://elsewhere.test/neuroatlas/${path}?v=${worker.published.files[path]}`,
      ),
    ).toBeUndefined();
    expect(await worker.request(urlOf(worker, path), 'POST')).toBeUndefined();
    expect(await worker.request(`https://elsewhere.test/neuroatlas/assets/a-1.js`)).toBeUndefined();
    expect(await worker.request(`${ORIGIN}/assets/outside-the-base.js`)).toBeUndefined();
    expect(await worker.request(`${ORIGIN}/neuroatlas/assets/a-1.js`, 'POST')).toBeUndefined();
    expect(await worker.request(`${ORIGIN}/neuroatlas/sw.js`)).toBeUndefined();
    expect(worker.fetched).toEqual([]);
    expect(await worker.request(`${ORIGIN}/neuroatlas/assets/index-abc.js`)).toBeTruthy();
  });

  it('SW-04 never stores a failed, partial or mismatched download', async () => {
    const worker = await bootWorker();
    const path = 'models/bert/nextbrain.glb';
    for (const made of [
      { status: 502, body: 'gateway' },
      { status: 206, body: 'half' },
      { status: 200, body: 'bytes from another deploy' },
    ]) {
      worker.responses.set(path, made);
      await worker.request(urlOf(worker, path));
      expect(stored(worker)).toEqual([]);
    }
    worker.responses.delete(path);
    await worker.request(urlOf(worker, path));
    expect(stored(worker)).toHaveLength(1);
  });

  it('SW-06 deletes on a new deploy only the files it no longer publishes', async () => {
    const first = await bootWorker();
    for (const path of ['models/bert/cortex-destrieux.glb', 'models/bert/structures.glb']) {
      await first.request(urlOf(first, path));
    }
    const second = await bootWorker({
      ...first.published,
      files: { ...first.published.files, 'models/bert/structures.glb': 'changedstructure' },
    });
    second.storage.set('planum-models', first.storage.get('planum-models')!);
    second.storage.set('neuroatlas-models', new Map([['/old.glb', new Response('')]]));
    second.storage.set('neuroatlas-models-oldglobal', new Map([['/old.glb', new Response('')]]));
    second.storage.set('something-else', new Map([['/keep', new Response('')]]));
    await second.activate();
    expect([...second.storage.keys()].sort()).toEqual(['planum-models', 'something-else']);
    expect(stored(second)).toEqual([
      `/neuroatlas/models/bert/cortex-destrieux.glb?v=${first.published.files['models/bert/cortex-destrieux.glb']}`,
    ]);
    expect(second.self.claimed).toBe(true);
  });

  it('SW-07 takes over immediately rather than waiting for every tab to close', async () => {
    const worker = await bootWorker();
    worker.listeners.get('install')!({});
    expect(worker.self.skipped).toBe(true);
  });

  it('SW-08 revalidates when filling the cache instead of trusting the HTTP cache', async () => {
    const worker = await bootWorker();
    const url = urlOf(worker, 'models/bert/structures.glb');
    await worker.request(url, 'GET', 'cors', { 'X-Page': 'mine' });
    expect(worker.fetchedRequests[0]?.cache).toBe('no-cache');
    // The page's own request, rebuilt: a browser carries its priority over as it does its headers.
    expect(worker.fetchedRequests[0]?.url).toBe(url);
    expect(worker.fetchedRequests[0]?.headers.get('X-Page')).toBe('mine');
  });

  it('SW-09 always revalidates the page itself, whatever the build files it holds', async () => {
    const worker = await bootWorker();
    await worker.request(`${ORIGIN}/neuroatlas/assets/index-abc.js`);
    expect(await worker.request(`${ORIGIN}/neuroatlas/`, 'GET', 'navigate')).toBeTruthy();
    expect(worker.fetched).toEqual([
      `${ORIGIN}/neuroatlas/assets/index-abc.js`,
      `${ORIGIN}/neuroatlas/`,
    ]);
    expect(worker.fetchOptions[1]?.cache).toBe('no-cache');
    expect(await worker.request(`${ORIGIN}/neuroatlas/`, 'GET', 'navigate')).toBeTruthy();
    expect(worker.fetched).toHaveLength(3);
  });

  it('SW-05 stores a .gz file a server decodes on the way by the hash of its contents', async () => {
    const path = 'diffusion/snail-subject-1/bundles_af.left.trk.gz';
    const published = deploy(DEFAULT_FILES);
    published.gunzipped[path] = versionOf('decoded tract');
    const worker = await bootWorker(published);
    worker.responses.set(path, { status: 200, body: 'decoded tract' });
    await worker.request(urlOf(worker, path));
    expect(stored(worker)).toHaveLength(1);
  });

  it('SW-11 stores a file the page downloaded before it took control, on its own check, and serves it after', async () => {
    const worker = await bootWorker();
    const path = 'models/bert/cortex-destrieux.glb';
    const url = urlOf(worker, path);
    await worker.handOver(url, bodyOf(path), [['content-type', 'model/gltf-binary']]);
    expect(stored(worker)).toEqual([new URL(url).pathname + new URL(url).search]);
    const served = await worker.request(url);
    expect(worker.fetched).toEqual([]);
    expect(await served!.text()).toBe(bodyOf(path));
    expect(served!.headers.get('content-type')).toBe('model/gltf-binary');
  });

  it('SW-11 refuses handed-over bytes that are not this deploy’s version of a published file', async () => {
    const worker = await bootWorker();
    const path = 'models/bert/structures.glb';
    await worker.handOver(urlOf(worker, path), 'bytes from another deploy');
    await worker.handOver(urlOf(worker, path, 'previousdeploy00'), bodyOf(path));
    await worker.handOver(`${ORIGIN}/neuroatlas/models/bert/unpublished.glb?v=1`, bodyOf(path));
    await worker.handOver(
      `https://elsewhere.test/neuroatlas/${path}?v=${worker.published.files[path]}`,
      bodyOf(path),
    );
    expect(stored(worker)).toEqual([]);
    expect(worker.fetched).toEqual([]);
  });

  it('SW-11 keeps the copy it already stored rather than a handed-over one', async () => {
    const worker = await bootWorker();
    const path = 'models/bert/manifest.json';
    const url = urlOf(worker, path);
    await worker.request(url);
    const key = stored(worker)[0]!;
    const kept = worker.storage.get('planum-models')!.get(key);
    await worker.handOver(url, bodyOf(path));
    expect(worker.storage.get('planum-models')!.get(key)).toBe(kept);
  });

  describe('SW-12 the build’s hashed files', () => {
    const chunk = 'assets/tracts-Ab12Cd34.js';
    const builtFiles = (worker: Worker) => [...(worker.storage.get('planum-assets')?.keys() ?? [])];

    it('are fetched once, as the page asked, and served from storage after', async () => {
      const worker = await bootWorker();
      const first = await worker.request(`${ORIGIN}/neuroatlas/${chunk}`, 'GET', 'cors', {
        'X-Page': 'mine',
      });
      expect(await first!.text()).toBe(bodyOf(chunk));
      // The name is the version: no revalidation, and the page's own request with its priority.
      expect(worker.fetchedRequests[0]?.cache).toBe('default');
      expect(worker.fetchedRequests[0]?.headers.get('X-Page')).toBe('mine');
      expect(builtFiles(worker)).toEqual([`/neuroatlas/${chunk}`]);
      const again = await worker.request(`${ORIGIN}/neuroatlas/${chunk}`);
      expect(worker.fetched).toHaveLength(1);
      expect(await again!.text()).toBe(bodyOf(chunk));
    });

    it('still load in a tab left open across a deploy that removed them from the server', async () => {
      const worker = await bootWorker();
      await worker.request(`${ORIGIN}/neuroatlas/${chunk}`);
      worker.responses.set(chunk, { status: 404, body: 'gone' });
      const later = await worker.request(`${ORIGIN}/neuroatlas/${chunk}`);
      expect(later!.status).toBe(200);
      expect(await later!.text()).toBe(bodyOf(chunk));
      expect(worker.fetched).toHaveLength(1);
    });

    it('are never stored from a failed or partial answer, which the page still gets', async () => {
      const worker = await bootWorker();
      for (const made of [
        { status: 404, body: 'gone' },
        { status: 206, body: 'half' },
      ]) {
        worker.responses.set(chunk, made);
        expect((await worker.request(`${ORIGIN}/neuroatlas/${chunk}`))!.status).toBe(made.status);
        expect(builtFiles(worker)).toEqual([]);
      }
    });

    it('are kept to the 100 stored last, trimmed at each page load', async () => {
      const worker = await bootWorker();
      let now = 0;
      vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
      const names = Array.from({ length: 102 }, (_, index) => `assets/chunk-${index}.js`);
      for (const name of names) await worker.request(`${ORIGIN}/neuroatlas/${name}`);
      expect(builtFiles(worker)).toHaveLength(102);
      await worker.request(`${ORIGIN}/neuroatlas/`, 'GET', 'navigate');
      expect(builtFiles(worker).sort()).toEqual(
        names
          .slice(2)
          .map((name) => `/neuroatlas/${name}`)
          .sort(),
      );
    });

    it('leave no store behind a page load that found none', async () => {
      const worker = await bootWorker();
      await worker.request(`${ORIGIN}/neuroatlas/`, 'GET', 'navigate');
      expect([...worker.storage.keys()]).toEqual([]);
    });
  });

  it('caches and serves verified cross-origin S3 CDN assets', async () => {
    const cdnBase = 'https://cdn.example.com/atlas/';
    const path = 'models/bert/manifest.json';
    const version = versionOf(bodyOf(path));
    const worker = await bootWorker({
      base: '/',
      dataBase: cdnBase,
      files: { [path]: version },
      gunzipped: {},
    });
    worker.responses.set(`/atlas/${path}`, { status: 200, body: bodyOf(path) });
    const url = `${cdnBase}${path}?v=${version}`;
    const first = await worker.request(url);
    expect(first!.status).toBe(200);
    expect(await first!.text()).toBe(bodyOf(path));
    const second = await worker.request(url);
    expect(await second!.text()).toBe(bodyOf(path));
    expect(worker.fetched).toHaveLength(1);
    await worker.activate();
    expect([...(worker.storage.get('planum-models')?.keys() ?? [])]).toEqual([url]);
  });

  it('caches the shell on cache-shell message and serves navigation offline', async () => {
    const published = {
      ...deploy(DEFAULT_FILES),
      buildAssets: ['assets/index-abc.js'],
    };
    const worker = await bootWorker(published);
    const lifetime: Promise<unknown>[] = [];
    let replied = false;
    worker.listeners.get('message')!({
      data: { type: 'cache-shell' },
      ports: [{ postMessage: () => (replied = true) }],
      waitUntil: (promise: Promise<unknown>) => lifetime.push(promise),
    });
    await Promise.all(lifetime);
    expect(replied).toBe(true);
    expect(worker.storage.has('planum-shell')).toBe(true);
    expect(worker.storage.get('planum-assets')?.has('/neuroatlas/assets/index-abc.js')).toBe(true);

    // Simulate going offline by making the stub fetch reject.
    const origFetch = worker.listeners.get('fetch')!;
    const offlineSelf: Record<string, unknown> = {};
    expect(origFetch).toBeDefined();
    expect(offlineSelf).toBeDefined();
    // Replace response with a network failure via a fresh worker sharing storage.
    const offlineWorker = await bootWorker(published);
    offlineWorker.storage.set('planum-shell', worker.storage.get('planum-shell')!);
    offlineWorker.responses.set('', { status: 200, body: 'unreachable' });
    // Trigger offline by throwing in fetch:
    let answered: Promise<Response> | undefined;
    const swScope: Record<string, Handler> = {};
    new Function('self', 'caches', 'fetch', await serviceWorkerCode(published))(
      {
        location: { origin: ORIGIN },
        addEventListener: (type: string, handler: Handler) => (swScope[type] = handler),
        skipWaiting: () => {},
        clients: { claim: async () => {} },
      },
      {
        open: async (name: string) => ({
          match: async (key: string | { key: string }) =>
            worker.storage
              .get(name)
              ?.get(typeof key === 'string' ? key : key.key)
              ?.clone(),
          put: async (key: string, value: Response) => {
            worker.storage.get(name)?.set(String(key), value);
          },
          keys: async () => [],
          delete: async () => false,
        }),
        has: async (name: string) => worker.storage.has(name),
        keys: async () => [...worker.storage.keys()],
        delete: async (name: string) => worker.storage.delete(name),
      },
      async () => {
        throw new TypeError('Failed to fetch');
      },
    );
    swScope['fetch']!({
      request: { method: 'GET', url: `${ORIGIN}/neuroatlas/`, mode: 'navigate' },
      respondWith: (p: Promise<Response>) => (answered = p),
      waitUntil: () => {},
    });
    const res = await answered!;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(bodyOf(''));
  });
});
