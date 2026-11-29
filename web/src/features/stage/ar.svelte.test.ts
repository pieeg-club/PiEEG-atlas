import { afterEach, describe, expect, test, vi } from 'vitest';
import { createArView } from './ar.ts';
import type { Engine } from '../../lib/engine/api.ts';
import type { Notice } from '../../lib/types/index.ts';

function fakeEngine(xrStop: (() => Promise<void>) | null = null) {
  return {
    setArBackground: vi.fn(),
    startXrSession: vi.fn(async () => xrStop),
  } as unknown as Engine;
}

describe('createArView', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('uses WebXR session when available and cleans up on toggle off', async () => {
    const host = document.createElement('main');
    const stopXr = vi.fn(async () => {});
    const engine = fakeEngine(stopXr);
    const notify = vi.fn<(n: Notice) => void>();

    const ar = createArView({ host, engine: () => engine, lang: () => 'en', notify });
    expect(ar.active).toBe(false);

    await ar.toggle();
    expect(ar.active).toBe(true);
    expect(engine.startXrSession).toHaveBeenCalledTimes(1);

    await ar.toggle();
    expect(stopXr).toHaveBeenCalledTimes(1);
    expect(ar.active).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  test('falls back to camera passthrough when WebXR returns null', async () => {
    const host = document.createElement('main');
    const engine = fakeEngine(null);
    const notify = vi.fn<(n: Notice) => void>();
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
      getVideoTracks: () => [{ addEventListener: vi.fn() }],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => fakeStream) },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    const ar = createArView({ host, engine: () => engine, lang: () => 'en', notify });
    await ar.toggle();

    expect(ar.active).toBe(true);
    expect(host.querySelector('video')).not.toBeNull();
    expect(engine.setArBackground).toHaveBeenCalledWith(true);

    await ar.toggle();
    expect(ar.active).toBe(false);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(host.querySelector('video')).toBeNull();
    expect(engine.setArBackground).toHaveBeenLastCalledWith(false);
  });

  test('notifies when neither WebXR nor getUserMedia is available', async () => {
    const host = document.createElement('main');
    const engine = fakeEngine(null);
    const notify = vi.fn<(n: Notice) => void>();

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined,
    });

    const ar = createArView({ host, engine: () => engine, lang: () => 'en', notify });
    await ar.toggle();

    expect(ar.active).toBe(false);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'error', key: 'ar' }),
    );
  });
});
