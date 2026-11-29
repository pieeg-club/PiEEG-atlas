// Hybrid AR view for the 3D stage: tries WebXR immersive-ar first, then falls back
// to a live camera passthrough (<video> behind the transparent WebGL canvas).
import { createSubscriber } from 'svelte/reactivity';
import { t } from '../../lib/core/i18n/index.ts';
import type { Engine } from '../../lib/engine/api.ts';
import type { Language, Notice } from '../../lib/types/index.ts';

export function createArView({
  host,
  engine,
  lang,
  notify,
}: {
  host: HTMLElement;
  engine: () => Engine | null;
  lang: () => Language;
  notify: (notice: Notice) => void;
}) {
  let isActive = false;
  let busy = false;
  let stopXr: (() => Promise<void>) | null = null;
  let stream: MediaStream | null = null;
  let video: HTMLVideoElement | null = null;
  let notifyUpdate: (() => void) | undefined;

  const subscribe = createSubscriber((update) => {
    notifyUpdate = update;
    return () => {
      notifyUpdate = undefined;
    };
  });

  function setActive(next: boolean) {
    if (isActive === next) return;
    isActive = next;
    notifyUpdate?.();
  }

  function stopCamera() {
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    if (video) {
      video.srcObject = null;
      video.remove();
      video = null;
    }
    engine()?.setArBackground(false);
  }

  async function stop() {
    if (stopXr) {
      const fn = stopXr;
      stopXr = null;
      await fn();
    }
    stopCamera();
    setActive(false);
  }

  async function start() {
    const currentEngine = engine();
    if (!currentEngine || busy || isActive) return;
    busy = true;
    try {
      const xrStop = await currentEngine.startXrSession(host, () => {
        stopXr = null;
        setActive(false);
      });
      if (xrStop) {
        stopXr = xrStop;
        setActive(true);
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        notify({
          kind: 'error',
          key: 'ar',
          text: t(lang(), 'viewport').arUnsupported,
          action: null,
        });
        return;
      }

      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      stream = media;
      const el = document.createElement('video');
      el.autoplay = true;
      el.playsInline = true;
      el.muted = true;
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText =
        'position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; pointer-events: none;';
      el.srcObject = media;
      video = el;
      host.prepend(el);
      await el.play().catch(() => {});

      for (const track of media.getVideoTracks()) {
        track.addEventListener(
          'ended',
          () => {
            if (stream === media) {
              stopCamera();
              setActive(false);
            }
          },
          { once: true },
        );
      }

      currentEngine.setArBackground(true);
      setActive(true);
    } catch (error) {
      console.error(error);
      stopCamera();
      setActive(false);
      notify({
        kind: 'error',
        key: 'ar',
        text: t(lang(), 'viewport').arCameraFailed,
        action: null,
      });
    } finally {
      busy = false;
    }
  }

  return {
    get active() {
      subscribe();
      return isActive;
    },
    async toggle() {
      if (isActive) await stop();
      else await start();
    },
    dispose() {
      void stop();
    },
  };
}

export type ArView = ReturnType<typeof createArView>;
