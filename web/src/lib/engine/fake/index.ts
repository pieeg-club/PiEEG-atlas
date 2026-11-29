import type { StrokeCases } from '../../core/catalog/stroke-cases.ts';
import type { VisualAreaAnchor, VisualFieldTerritories } from '../../core/learning/visual-field.ts';
import type { Manifest } from '../../types/index.ts';
import type {
  Engine,
  EngineComparison,
  EngineEvents,
  LesionMeasurement,
  MriDisplay,
  Presentation,
  Rect,
  SegmentationAgreementData,
  Size,
  SnapshotOptions,
} from '../api.ts';
import { createFakeCamera } from './camera.ts';
import { createFakeLesion } from './lesion.ts';
import { createFakeStrokeCases } from './stroke-cases.ts';
import { createFakeBodyMap } from './body-map.ts';
import type { FakeBodyMap } from './body-map.ts';
import { createFakeUserMap } from './user-map.ts';
import type { FakeUserMap } from './user-map.ts';
import type { FakeStrokeCases } from './stroke-cases.ts';
import { createFakeVisualField } from './visual-field.ts';
import type { FakeVisualField } from './visual-field.ts';
import type { FakeLesion } from './lesion.ts';
import { createFakeModel } from './model.ts';
import type { FakeModel } from './model.ts';
import { createFakeSections } from './sections.ts';
import { canvasElement, coded, createEvents, recorded } from './support.ts';
import type { Call } from './support.ts';
import { DEFAULT_BUNDLES, createFakeTracts } from './tracts.ts';
import type { FakeBundle, FakeTracts } from './tracts.ts';

export type { Call } from './support.ts';
export type { FakeBundle, FakeTracts } from './tracts.ts';
export type { FakeLesion } from './lesion.ts';
export type { FakeVisualField } from './visual-field.ts';
export type { FakeStrokeCases } from './stroke-cases.ts';

type FakeFile = { atlas: string; [field: string]: unknown };

/** A common desktop GPU's MAX_RENDERBUFFER_SIZE. */
const DEFAULT_RENDERBUFFER_LIMIT = 16_384;

export interface FakeEngineOptions {
  /** The published manifest to serve, e.g. `public/models/cdmd/manifest.json`. */
  manifest: Manifest;
  /** What the fake reads of each published file: its atlas, and whatever else a test supplies. */
  cabNp?: FakeFile;
  functionalRegions?: FakeFile;
  domains?: FakeFile;
  /** The published segmentation agreement, which the linked MRI can show. */
  segmentationAgreement?: SegmentationAgreementData;
  /** The stage canvas; without one, `canvas` and `captureSnapshot` need a DOM to create it. */
  canvas?: HTMLCanvasElement;
  hostSize?: Size;
  /** The widest and tallest frame the device renders, in pixels; a larger snapshot is refused. */
  renderbufferLimit?: number;
  mri?: MriDisplay;
  /** The anatomy the tracts belong to, when it is not the manifest's own. */
  tractAnatomy?: string;
  tractBundles?: FakeBundle[];
  /** What a lesion measures to. */
  lesionMeasurement?: LesionMeasurement;
  /** What the visual-field map measures territories on. */
  visualFieldTerritories?: VisualFieldTerritories;
  /** Where the visual-field map names its areas. */
  visualAreaAnchors?: readonly VisualAreaAnchor[];
  /** The published cohort the stroke cases read. */
  strokeCases?: StrokeCases;
}

export interface FakeEngine extends Engine {
  readonly model: FakeModel;
  readonly tracts: FakeTracts;
  readonly lesion: FakeLesion;
  readonly visualField: FakeVisualField;
  readonly bodyMap: FakeBodyMap;
  readonly strokeCases: FakeStrokeCases;
  readonly userMap: FakeUserMap;
  /** Every call into the engine's domains, in order. Events and getters are not recorded. */
  readonly calls: readonly Call[];
  /** What the comparison overlay shows: the highlighted overlap and whether it is visible. */
  readonly highlighted: string | null;
  /** The last `present()` argument. */
  readonly presented: Presentation | null;
  /** Deliver an event the real engine would raise from the GPU or the pointer: `pick`, `hover`, `contextLost`. */
  emit<K extends keyof EngineEvents>(type: K, event: EngineEvents[K]): void;
}

/**
 * The engine contract, in memory: no WebGL, no DOM beyond an optional canvas. State, controller and panel
 * code run against it end to end. It keeps the real validation and the real event order, records calls, and
 * draws nothing. Tests drive the events only the GPU or the pointer would raise through `emit`.
 */
export function createFakeEngine(options: FakeEngineOptions): FakeEngine {
  const events = createEvents();
  const calls: Call[] = [];
  const hostSize = options.hostSize ?? { width: 1000, height: 700 };
  let disposed = false;
  let highlighted: string | null = null;
  let presented: Presentation | null = null;
  let overlayVisible = true;
  let overlapRequest = 0;

  // Declared first, assigned below: each domain reads the others only inside its methods.
  const sectionsRef: { current?: ReturnType<typeof createFakeSections> } = {};
  const model = createFakeModel({
    manifest: options.manifest,
    cabNp: options.cabNp,
    functionalRegions: options.functionalRegions,
    domains: options.domains,
    segmentationAgreement: options.segmentationAgreement,
    camera: () => camera,
    cut: () => {
      const cut = sectionsRef.current;
      if (!cut?.active) return null;
      const { center, normal } = cut.frame;
      return {
        normal,
        offset: center[0] * normal[0] + center[1] * normal[1] + center[2] * normal[2],
        reverse: cut.state.reverse,
      };
    },
    pointed: (region) => events.emit('hover', { region, position: null }),
    changed: () => {
      if (disposed || !sectionsRef.current) return;
      sectionsRef.current.follow();
      events.emit('change', { model: model.state, sections: sectionsRef.current.state });
    },
  });
  const sections = createFakeSections({
    model,
    mri: options.mri,
    changed: () => events.emit('change', { model: model.state, sections: sections.state }),
  });
  sectionsRef.current = sections;
  const tracts = createFakeTracts({
    anatomy: options.manifest.anatomy.id,
    tractAnatomy: options.tractAnatomy,
    bundles: options.tractBundles,
    emit: events.emit,
  });

  // As the real engine: a mark drawn where the anatomy lies puts an exploded brain back together.
  const assemble = () => {
    if (model.settings.exploded) model.setExploded(false);
  };
  const lesion = createFakeLesion({
    assemble,
    bundles:
      (options.tractAnatomy ?? options.manifest.anatomy.id) === options.manifest.anatomy.id
        ? (options.tractBundles ?? DEFAULT_BUNDLES)
        : null,
    ...(options.lesionMeasurement && { measurement: options.lesionMeasurement }),
  });

  const camera = createFakeCamera({
    model,
    sections,
    emit: events.emit,
    hostSize,
    referenceActive: () => tracts.referenceActive,
  });

  const comparison: EngineComparison = {
    async highlight(id) {
      const request = ++overlapRequest;
      await Promise.resolve();
      if (request !== overlapRequest) return false;
      highlighted = id;
      return true;
    },
    clear() {
      overlapRequest++;
      highlighted = null;
    },
    setVisible(visible) {
      overlayVisible = visible;
    },
  };

  return {
    on: events.on,
    emit: events.emit,
    get canvas() {
      return (options.canvas ??= canvasElement());
    },
    model: recorded('model', model, calls),
    sections: recorded('sections', sections, calls),
    camera: recorded('camera', camera, calls),
    comparison: recorded('comparison', comparison, calls),
    tracts: recorded('tracts', tracts, calls),
    lesion: recorded('lesion', lesion, calls),
    visualField: recorded(
      'visualField',
      createFakeVisualField(
        Boolean(options.manifest.retinotopy),
        options.visualFieldTerritories,
        // Without meshes to count, the drawn atlas's first cortical region of that side stands in.
        (hemisphere) => {
          const { atlas } = model.settings;
          const region = options.manifest.regions.find(
            (entry) =>
              entry.atlas === atlas && entry.kind === 'cortex' && entry.hemisphere === hemisphere,
          );
          if (!region) throw new Error(`No ${hemisphere} cortical region in ${atlas}.`);
          return region.id;
        },
        (paired) => model.setMedialPair(paired),
        options.visualAreaAnchors,
        (points) => camera.project(points),
      ),
      calls,
    ),
    bodyMap: recorded('bodyMap', createFakeBodyMap(options.manifest.body_map), calls),
    strokeCases: recorded(
      'strokeCases',
      createFakeStrokeCases(options.strokeCases, assemble),
      calls,
    ),
    userMap: recorded(
      'userMap',
      createFakeUserMap(Boolean(options.manifest.coordinate_spaces)),
      calls,
    ),
    liveEeg: recorded(
      'liveEeg',
      {
        update() {},
        setMarkersVisible() {},
        setPlacing() {},
        clear() {},
      },
      calls,
    ),
    calls,
    get highlighted() {
      return overlayVisible ? highlighted : null;
    },
    get presented() {
      return presented;
    },

    applyTheme(theme) {
      calls.push({ domain: 'engine', method: 'applyTheme', args: [theme] });
    },
    present(presentation) {
      calls.push({ domain: 'engine', method: 'present', args: [presentation] });
      presented = presentation;
    },
    invalidate() {
      calls.push({ domain: 'engine', method: 'invalidate', args: [] });
    },
    setArBackground(transparent) {
      calls.push({ domain: 'engine', method: 'setArBackground', args: [transparent] });
    },
    async startXrSession() {
      calls.push({ domain: 'engine', method: 'startXrSession', args: [] });
      return null;
    },
    captureSnapshot(crop?: Rect, snapshot?: SnapshotOptions) {
      calls.push({ domain: 'engine', method: 'captureSnapshot', args: [crop, snapshot] });
      // As the real engine: the whole stage is drawn at the scale, then cropped.
      const ratio = snapshot?.scale ?? 1;
      const limit = options.renderbufferLimit ?? DEFAULT_RENDERBUFFER_LIMIT;
      const [width, height] = [camera.hostSize.width, camera.hostSize.height].map((side) =>
        Math.round(side * ratio),
      ) as [number, number];
      if (width > limit || height > limit) {
        throw coded(
          `A ${width} × ${height} px frame is past this device’s ${limit} px limit.`,
          'snapshot-too-large',
        );
      }
      const canvas = canvasElement();
      const rect = crop ?? { x: 0, y: 0, ...camera.hostSize };
      canvas.width = Math.round(rect.width * ratio);
      canvas.height = Math.round(rect.height * ratio);
      return { canvas, ratio };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      model.dispose();
    },
  };
}
