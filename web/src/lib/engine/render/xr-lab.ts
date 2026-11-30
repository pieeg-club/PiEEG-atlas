import {
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Ray,
  Raycaster,
  RingGeometry,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three';
import type { Camera, Scene, WebGLRenderer } from 'three';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import type { Vec3 } from '../../types/index.ts';

export interface XrRegionInfo {
  id: string;
  label: string;
  subtitle?: string;
}

export interface XrLabHooks {
  /** Raycast the brain model; returns hit id, optional RAS point, and world hit distance. */
  pickBrain?: (ray: Ray) => { id: string; point: Vec3 | null; distance: number } | null;
  /** Resolve display metadata for a picked region id. */
  regionInfo?: (id: string) => XrRegionInfo | null;
  /** Request exiting the XR session. */
  onExit?: () => void;
}

interface PanelButton {
  id: 'place' | 'rotate' | 'scale-down' | 'scale-up' | 'exit';
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const PANEL_W = 640;
const PANEL_H = 420;
const PANEL_WORLD_W = 0.36;
const PANEL_WORLD_H = (PANEL_WORLD_W * PANEL_H) / PANEL_W;

const BUTTONS: readonly PanelButton[] = [
  { id: 'place', label: 'Move', x: 28, y: 344, w: 118, h: 48 },
  { id: 'rotate', label: 'Rotate', x: 156, y: 344, w: 118, h: 48 },
  { id: 'scale-down', label: '−', x: 284, y: 344, w: 68, h: 48 },
  { id: 'scale-up', label: '+', x: 362, y: 344, w: 68, h: 48 },
  { id: 'exit', label: 'Exit XR', x: 444, y: 344, w: 168, h: 48 },
];

/**
 * Minimal, less-is-more Mixed Reality lab for PiEEG Atlas:
 * - Uses WebXR hit-test reticle (like ar-buddy) to place & anchor the brain on any surface,
 *   with automatic fallback in front of the user when hit-test is unavailable.
 * - Uses local sphere hand models for Quest hand-tracking pinch + controller rays.
 * - Shows a clean floating spatial glass panel when a brain region is pinched.
 */
export function createXrLab(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  session: XRSession,
  mode: 'immersive-ar' | 'immersive-vr',
  hasFloorSpace: boolean,
  hooks: XrLabHooks = {},
) {
  const anchor = new Group();
  anchor.name = 'xr-lab-anchor';

  // Move existing scene objects (except camera) under anchor so they move/scale together.
  const moved: Object3D[] = scene.children.filter((child) => child !== camera);
  const brainGroup = new Group();
  brainGroup.name = 'xr-brain-pivot';
  for (const child of moved) brainGroup.add(child);
  anchor.add(brainGroup);
  scene.add(anchor);

  let placed = mode === 'immersive-vr';
  let placingMode = false;
  let reticleValid = false;
  let surfaceFound = false;

  const defaultY = hasFloorSpace ? 1.15 : -0.05;
  anchor.position.set(0, defaultY, -0.58);

  let scale = 1;
  let autoRotate = false;
  let selected: XrRegionInfo | null = null;
  let lastPoint: Vec3 | null = null;
  let hoveredButton: PanelButton['id'] | null = null;

  // --- Hit-test reticle (ar-buddy pattern) ---
  const reticle = new Mesh(
    new RingGeometry(0.06, 0.085, 36).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85, side: DoubleSide }),
  );
  reticle.matrixAutoUpdate = false;
  reticle.visible = false;
  scene.add(reticle);

  const localSpace = renderer.xr.getReferenceSpace();
  let hitTestSource: XRHitTestSource | null = null;
  if (mode === 'immersive-ar') {
    void session
      .requestReferenceSpace('viewer')
      .then((viewerSpace) =>
        (
          session as XRSession & {
            requestHitTestSource?: (o: { space: XRReferenceSpace }) => Promise<XRHitTestSource>;
          }
        ).requestHitTestSource?.({ space: viewerSpace }),
      )
      .then((source) => {
        if (source) hitTestSource = source;
      })
      .catch(() => {});
  }

  // --- Floating Glass Spatial Panel ---
  const canvas = document.createElement('canvas');
  canvas.width = PANEL_W;
  canvas.height = PANEL_H;
  const ctx = canvas.getContext('2d')!;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;

  const panelMesh = new Mesh(
    new PlaneGeometry(PANEL_WORLD_W, PANEL_WORLD_H),
    new MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    }),
  );
  panelMesh.position.set(0.32, 0.04, 0.04);
  panelMesh.rotation.y = -0.24;
  anchor.add(panelMesh);

  // Cursor dot showing where the active ray lands.
  const cursorDot = new Mesh(
    new SphereGeometry(0.007, 12, 12),
    new MeshBasicMaterial({ color: 0x38bdf8, depthTest: false }),
  );
  cursorDot.visible = false;
  cursorDot.renderOrder = 999;
  scene.add(cursorDot);

  function drawRoundedRect(x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }

  function renderPanel() {
    ctx.clearRect(0, 0, PANEL_W, PANEL_H);

    drawRoundedRect(2, 2, PANEL_W - 4, PANEL_H - 4, 24);
    ctx.fillStyle = 'rgba(10, 16, 28, 0.86)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
    ctx.stroke();

    // Header
    ctx.fillStyle = '#38bdf8';
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('PiEEG ATLAS', 28, 42);

    const badgeText = placingMode
      ? 'AIM SURFACE & PINCH'
      : mode === 'immersive-ar'
        ? 'MIXED REALITY'
        : 'VR LAB';
    ctx.font = '600 14px system-ui, -apple-system, sans-serif';
    const badgeW = ctx.measureText(badgeText).width + 24;
    drawRoundedRect(PANEL_W - badgeW - 28, 20, badgeW, 30, 15);
    ctx.fillStyle = placingMode ? 'rgba(56, 189, 248, 0.3)' : 'rgba(56, 189, 248, 0.16)';
    ctx.fill();
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(badgeText, PANEL_W - badgeW - 16, 40);

    ctx.fillStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.fillRect(28, 64, PANEL_W - 56, 1);

    if (placingMode) {
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 26px system-ui, -apple-system, sans-serif';
      ctx.fillText('Place in your room', 28, 134);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '400 19px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        surfaceFound
          ? 'Surface detected — pinch to anchor the brain here.'
          : 'Look at a table or floor, or pinch to place ahead.',
        28,
        178,
      );
    } else if (selected) {
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 30px system-ui, -apple-system, sans-serif';
      const title = selected.label.length > 30 ? `${selected.label.slice(0, 29)}…` : selected.label;
      ctx.fillText(title, 28, 122);

      if (selected.subtitle) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '500 20px system-ui, -apple-system, sans-serif';
        ctx.fillText(selected.subtitle, 28, 160);
      }

      if (lastPoint) {
        ctx.fillStyle = '#7dd3fc';
        ctx.font = '500 18px ui-monospace, monospace';
        const coords = `RAS  ${lastPoint.map((v) => v.toFixed(1)).join(' · ')} mm`;
        ctx.fillText(coords, 28, 212);
      }

      ctx.fillStyle = '#64748b';
      ctx.font = '400 17px system-ui, -apple-system, sans-serif';
      ctx.fillText('Pinch another region to inspect · Move to re-anchor', 28, 284);
    } else {
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 26px system-ui, -apple-system, sans-serif';
      ctx.fillText('Pinch a brain region', 28, 134);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '400 19px system-ui, -apple-system, sans-serif';
      ctx.fillText('Point with your hand or controller and pinch', 28, 174);
      ctx.fillText('to inspect cortical & subcortical anatomy.', 28, 204);
      ctx.fillText('Use Move below to place on a desk or floor.', 28, 256);
    }

    for (const btn of BUTTONS) {
      const isActive =
        (btn.id === 'rotate' && autoRotate) ||
        (btn.id === 'place' && placingMode) ||
        hoveredButton === btn.id;
      const isExit = btn.id === 'exit';
      drawRoundedRect(btn.x, btn.y, btn.w, btn.h, 14);
      ctx.fillStyle = isExit
        ? hoveredButton === 'exit'
          ? 'rgba(239, 68, 68, 0.35)'
          : 'rgba(239, 68, 68, 0.18)'
        : isActive
          ? 'rgba(56, 189, 248, 0.32)'
          : 'rgba(30, 41, 59, 0.9)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = isExit
        ? 'rgba(248, 113, 113, 0.55)'
        : isActive
          ? '#38bdf8'
          : 'rgba(148, 163, 184, 0.28)';
      ctx.stroke();

      ctx.fillStyle = isExit ? '#fca5a5' : '#f1f5f9';
      ctx.font = '600 18px system-ui, -apple-system, sans-serif';
      const tw = ctx.measureText(btn.label).width;
      ctx.fillText(btn.label, btn.x + (btn.w - tw) / 2, btn.y + 30);
    }

    texture.needsUpdate = true;
  }

  renderPanel();

  // --- Controllers & Hand Tracking ---
  const raycaster = new Raycaster();
  const tempMatrix = new Matrix4();
  const rayOrigin = new Vector3();
  const rayDir = new Vector3();
  const reticlePos = new Vector3();
  const camPos = new Vector3();
  const hitMatrix = new Matrix4();
  const handFactory = new XRHandModelFactory();

  const xrInputs: Object3D[] = [];
  const controllers: Group[] = [];

  function controllerRay(ctrl: Object3D): Ray {
    tempMatrix.identity().extractRotation(ctrl.matrixWorld);
    rayOrigin.setFromMatrixPosition(ctrl.matrixWorld);
    rayDir.set(0, 0, -1).applyMatrix4(tempMatrix).normalize();
    return new Ray(rayOrigin.clone(), rayDir.clone());
  }

  function hitPanelButton(ray: Ray): { btn: PanelButton | null; point: Vector3 | null } {
    raycaster.ray.copy(ray);
    const hits = raycaster.intersectObject(panelMesh, false);
    if (!hits.length) return { btn: null, point: null };
    const hit = hits[0]!;
    if (!hit.uv) return { btn: null, point: hit.point };
    const px = hit.uv.x * PANEL_W;
    const py = (1 - hit.uv.y) * PANEL_H;
    const btn =
      BUTTONS.find((b) => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) ?? null;
    return { btn, point: hit.point };
  }

  function placeAtReticleOrAhead() {
    camPos.setFromMatrixPosition(camera.matrixWorld);
    if (reticleValid) {
      reticlePos.setFromMatrixPosition(reticle.matrix);
      anchor.position.set(reticlePos.x, reticlePos.y + 0.18, reticlePos.z);
    } else {
      const camDir = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      camDir.y = 0;
      if (camDir.lengthSq() < 1e-4) camDir.set(0, 0, -1);
      camDir.normalize();
      anchor.position.copy(camPos).addScaledVector(camDir, 0.58);
      anchor.position.y = Math.max(0.4, camPos.y - 0.08);
    }
    const yaw = Math.atan2(camPos.x - anchor.position.x, camPos.z - anchor.position.z);
    anchor.rotation.set(0, yaw, 0);
    placed = true;
    placingMode = false;
    reticle.visible = false;
    renderPanel();
  }

  function handleAction(id: PanelButton['id']) {
    if (id === 'place') {
      if (mode === 'immersive-ar' && hitTestSource) {
        placingMode = !placingMode;
        if (!placingMode) reticle.visible = false;
        renderPanel();
      } else {
        placeAtReticleOrAhead();
      }
    } else if (id === 'rotate') {
      autoRotate = !autoRotate;
      renderPanel();
    } else if (id === 'scale-down') {
      scale = Math.max(0.55, +(scale - 0.15).toFixed(2));
      brainGroup.scale.setScalar(scale);
    } else if (id === 'scale-up') {
      scale = Math.min(2.0, +(scale + 0.15).toFixed(2));
      brainGroup.scale.setScalar(scale);
    } else if (id === 'exit') {
      hooks.onExit?.();
    }
  }

  function handleSelectRay(ray: Ray) {
    const { btn } = hitPanelButton(ray);
    if (btn) {
      handleAction(btn.id);
      return;
    }

    if (placingMode) {
      placeAtReticleOrAhead();
      return;
    }

    const picked = hooks.pickBrain?.(ray);
    if (picked) {
      lastPoint = picked.point;
      selected = hooks.regionInfo?.(picked.id) ?? { id: picked.id, label: picked.id };
      renderPanel();
    }
  }

  for (let i = 0; i < 2; i++) {
    const ctrl = renderer.xr.getController(i);
    const lineGeo = new BufferGeometry();
    lineGeo.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, -1.5], 3));
    const line = new Line(
      lineGeo,
      new LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 }),
    );
    ctrl.add(line);

    ctrl.addEventListener('select', () => {
      handleSelectRay(controllerRay(ctrl));
    });

    scene.add(ctrl);
    controllers.push(ctrl);
    xrInputs.push(ctrl);

    const hand = renderer.xr.getHand(i);
    hand.add(handFactory.createHandModel(hand, 'spheres'));
    scene.add(hand);
    xrInputs.push(hand);
  }

  const onSessionSelect = (event: XRInputSourceEvent) => {
    const source = event.inputSource;
    if (source.targetRayMode === 'screen' && event.frame && localSpace) {
      const pose = event.frame.getPose(source.targetRaySpace, localSpace);
      if (pose) {
        hitMatrix.fromArray(pose.transform.matrix);
        const origin = new Vector3().setFromMatrixPosition(hitMatrix);
        const dir = new Vector3(0, 0, -1)
          .applyMatrix4(new Matrix4().extractRotation(hitMatrix))
          .normalize();
        handleSelectRay(new Ray(origin, dir));
      }
    }
  };
  session.addEventListener('select', onSessionSelect);

  let lastTime = performance.now();

  function update(frame?: XRFrame) {
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    if (placingMode && frame && hitTestSource && localSpace) {
      const results = (
        frame as XRFrame & {
          getHitTestResults?: (s: XRHitTestSource) => XRHitTestResult[];
        }
      ).getHitTestResults?.(hitTestSource);
      if (results && results.length > 0) {
        const pose = results[0]!.getPose(localSpace);
        if (pose) {
          hitMatrix.fromArray(pose.transform.matrix);
          reticle.matrix.copy(hitMatrix);
          reticle.visible = true;
          reticleValid = true;
          if (!surfaceFound) {
            surfaceFound = true;
            renderPanel();
          }
        }
      } else {
        reticleValid = false;
        reticle.visible = false;
      }
    } else if (!placingMode) {
      reticle.visible = false;
    }

    if (autoRotate && placed) {
      brainGroup.rotation.y += dt * 0.45;
    }

    let nextHover: PanelButton['id'] | null = null;
    cursorDot.visible = false;
    for (const ctrl of controllers) {
      const ray = controllerRay(ctrl);
      const { btn, point } = hitPanelButton(ray);
      if (point) {
        cursorDot.position.copy(point);
        cursorDot.visible = true;
        if (btn) nextHover = btn.id;
        break;
      }
      const bHit = hooks.pickBrain?.(ray);
      if (bHit) {
        cursorDot.position.copy(ray.origin).addScaledVector(ray.direction, bHit.distance);
        cursorDot.visible = true;
        break;
      }
    }
    if (nextHover !== hoveredButton) {
      hoveredButton = nextHover;
      renderPanel();
    }
  }

  function dispose() {
    session.removeEventListener('select', onSessionSelect);
    hitTestSource?.cancel?.();
    for (const child of moved) {
      scene.add(child);
    }
    for (const input of xrInputs) {
      scene.remove(input);
    }
    scene.remove(reticle);
    scene.remove(cursorDot);
    scene.remove(anchor);
    reticle.geometry.dispose();
    (reticle.material as MeshBasicMaterial).dispose();
    panelMesh.geometry.dispose();
    (panelMesh.material as MeshBasicMaterial).dispose();
    texture.dispose();
    cursorDot.geometry.dispose();
    (cursorDot.material as MeshBasicMaterial).dispose();
  }

  return { update, dispose };
}
