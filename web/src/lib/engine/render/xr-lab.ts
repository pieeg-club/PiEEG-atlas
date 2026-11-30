import {
  BufferGeometry,
  CanvasTexture,
  Color,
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
  id: 'recenter' | 'rotate' | 'scale-down' | 'scale-up' | 'exit';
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
  { id: 'recenter', label: 'Recenter', x: 28, y: 344, w: 126, h: 48 },
  { id: 'rotate', label: 'Rotate', x: 164, y: 344, w: 110, h: 48 },
  { id: 'scale-down', label: '−', x: 284, y: 344, w: 68, h: 48 },
  { id: 'scale-up', label: '+', x: 362, y: 344, w: 68, h: 48 },
  { id: 'exit', label: 'Exit XR', x: 444, y: 344, w: 168, h: 48 },
];

/**
 * Minimal, less-is-more Mixed Reality lab for PiEEG Atlas:
 * - Anchors the brain in front of the user with a pinch-to-place grab ring.
 * - Supports Quest hand-tracking pinch, controllers, and phone tap (`select`).
 * - Shows a clean floating spatial glass panel when a brain region is pinched.
 */
export function createXrLab(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  mode: 'immersive-ar' | 'immersive-vr',
  hasFloorSpace: boolean,
  hooks: XrLabHooks = {},
) {
  const anchor = new Group();
  anchor.name = 'xr-lab-anchor';

  // Move existing scene objects (except camera) under anchor so they move/scale together.
  const moved: Object3D[] = scene.children.filter((child) => child !== camera);
  for (const child of moved) anchor.add(child);
  scene.add(anchor);

  const brainGroup = new Group();
  brainGroup.name = 'xr-brain-pivot';
  for (const child of moved) brainGroup.add(child);
  anchor.add(brainGroup);

  const defaultY = hasFloorSpace ? 1.15 : -0.05;
  const defaultZ = -0.58;
  anchor.position.set(0, defaultY, defaultZ);

  let scale = 1;
  let autoRotate = false;
  let selected: XrRegionInfo | null = null;
  let lastPoint: Vec3 | null = null;
  let hoveredButton: PanelButton['id'] | null = null;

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

  // --- Minimal Grab Ring below the brain for pinch-and-place ---
  const grabRing = new Mesh(
    new RingGeometry(0.055, 0.072, 36),
    new MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      side: DoubleSide,
    }),
  );
  grabRing.rotation.x = -Math.PI / 2;
  grabRing.position.set(0, -0.19, 0);
  anchor.add(grabRing);

  // Invisible larger hit target around the grab ring so pinching it is effortless.
  const grabHit = new Mesh(
    new SphereGeometry(0.1, 16, 12),
    new MeshBasicMaterial({ visible: false }),
  );
  grabHit.position.copy(grabRing.position);
  anchor.add(grabHit);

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

    // Translucent dark-glass card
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

    const badgeText = mode === 'immersive-ar' ? 'MIXED REALITY' : 'VR LAB';
    ctx.font = '600 14px system-ui, -apple-system, sans-serif';
    const badgeW = ctx.measureText(badgeText).width + 24;
    drawRoundedRect(PANEL_W - badgeW - 28, 20, badgeW, 30, 15);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.fill();
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(badgeText, PANEL_W - badgeW - 16, 40);

    // Divider
    ctx.fillStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.fillRect(28, 64, PANEL_W - 56, 1);

    // Region Info Body
    if (selected) {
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
      ctx.fillText('Pinch another region to inspect · Drag ring below to place', 28, 284);
    } else {
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 26px system-ui, -apple-system, sans-serif';
      ctx.fillText('Pinch a brain region', 28, 134);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '400 19px system-ui, -apple-system, sans-serif';
      ctx.fillText('Point with your hand or controller and pinch', 28, 174);
      ctx.fillText('to inspect cortical & subcortical anatomy.', 28, 204);
      ctx.fillText('Drag the cyan ring below the brain to place it.', 28, 256);
    }

    // Bottom action pills
    for (const btn of BUTTONS) {
      const isActive =
        (btn.id === 'rotate' && autoRotate) || hoveredButton === btn.id;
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
  const handFactory = new XRHandModelFactory();

  const xrInputs: Object3D[] = [];
  const controllers: Group[] = [];
  let draggingCtrl: Group | null = null;
  const dragOffset = new Vector3();
  const dragDistance = { value: 0.6 };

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

  function recenter() {
    const camPos = new Vector3().setFromMatrixPosition(camera.matrixWorld);
    const camDir = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    camDir.y = 0;
    if (camDir.lengthSq() < 1e-4) camDir.set(0, 0, -1);
    camDir.normalize();
    anchor.position.copy(camPos).addScaledVector(camDir, 0.58);
    anchor.position.y = Math.max(0.4, camPos.y - 0.08);
    anchor.lookAt(camPos.x, anchor.position.y, camPos.z);
  }

  function handleAction(id: PanelButton['id']) {
    if (id === 'recenter') {
      recenter();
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

  for (let i = 0; i < 2; i++) {
    const ctrl = renderer.xr.getController(i);
    const lineGeo = new BufferGeometry();
    lineGeo.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0, 0, -1.5], 3));
    const line = new Line(
      lineGeo,
      new LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 }),
    );
    ctrl.add(line);

    ctrl.addEventListener('selectstart', () => {
      const ray = controllerRay(ctrl);

      // 1. Panel buttons
      const { btn } = hitPanelButton(ray);
      if (btn) {
        handleAction(btn.id);
        return;
      }

      // 2. Grab ring -> start placing/moving the brain
      raycaster.ray.copy(ray);
      const grabHits = raycaster.intersectObject(grabHit, false);
      if (grabHits.length) {
        draggingCtrl = ctrl;
        dragDistance.value = grabHits[0]!.distance;
        const targetPos = ray.origin.clone().addScaledVector(ray.direction, dragDistance.value);
        dragOffset.copy(anchor.position).sub(targetPos);
        (grabRing.material as MeshBasicMaterial).color.setHex(0x7dd3fc);
        (grabRing.material as MeshBasicMaterial).opacity = 1;
        return;
      }

      // 3. Brain region pinch
      const picked = hooks.pickBrain?.(ray);
      if (picked) {
        lastPoint = picked.point;
        selected = hooks.regionInfo?.(picked.id) ?? { id: picked.id, label: picked.id };
        renderPanel();
      }
    });

    ctrl.addEventListener('selectend', () => {
      if (draggingCtrl === ctrl) {
        draggingCtrl = null;
        (grabRing.material as MeshBasicMaterial).color.setHex(0x38bdf8);
        (grabRing.material as MeshBasicMaterial).opacity = 0.72;
      }
    });

    scene.add(ctrl);
    controllers.push(ctrl);
    xrInputs.push(ctrl);

    const hand = renderer.xr.getHand(i);
    hand.add(handFactory.createHandModel(hand, 'mesh'));
    scene.add(hand);
    xrInputs.push(hand);
  }

  let lastTime = performance.now();

  function update() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    if (autoRotate && !draggingCtrl) {
      brainGroup.rotation.y += dt * 0.45;
    }

    if (draggingCtrl) {
      const ray = controllerRay(draggingCtrl);
      anchor.position.copy(ray.origin).addScaledVector(ray.direction, dragDistance.value).add(dragOffset);
    }

    // Hover feedback for panel buttons & cursor dot
    let nextHover: PanelButton['id'] | null = null;
    cursorDot.visible = false;
    for (const ctrl of controllers) {
      if (!ctrl.visible) continue;
      const ray = controllerRay(ctrl);
      const { btn, point } = hitPanelButton(ray);
      if (point) {
        cursorDot.position.copy(point);
        cursorDot.visible = true;
        if (btn) nextHover = btn.id;
        break;
      }
      raycaster.ray.copy(ray);
      const gHit = raycaster.intersectObject(grabHit, false);
      if (gHit.length) {
        cursorDot.position.copy(gHit[0]!.point);
        cursorDot.visible = true;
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
    for (const child of moved) {
      scene.add(child);
    }
    for (const input of xrInputs) {
      scene.remove(input);
    }
    scene.remove(cursorDot);
    scene.remove(anchor);
    panelMesh.geometry.dispose();
    (panelMesh.material as MeshBasicMaterial).dispose();
    texture.dispose();
    grabRing.geometry.dispose();
    (grabRing.material as MeshBasicMaterial).dispose();
    grabHit.geometry.dispose();
    (grabHit.material as MeshBasicMaterial).dispose();
    cursorDot.geometry.dispose();
    (cursorDot.material as MeshBasicMaterial).dispose();
  }

  return { update, dispose };
}
