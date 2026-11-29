/**
 * The engine contract: every call the application makes into the imperative
 * Three.js side, and every event it hears back, in plain data.
 *
 * Nothing here names a Three.js or DOM-canvas type except the canvas
 * element itself. Points are RAS millimetres (`Vec3`), the units the links and
 * the manifest use; the engine converts to its own world metres inside.
 * Legacy call sites are cited as `file:line` against `viewer/` at the commit
 * this contract was written from (`viewer/app.js` unless a path is given).
 *
 * Ownership: F2 writes it, E7 implements it, and changes after merge go through
 * the serial engine-contract queue on the tracking issue.
 */
import type { ElectrodeSite } from '../core/eeg/montage.ts';
import type { VisualFieldTerritories } from '../core/learning/visual-field.ts';
import type { Cluster } from '../core/user-map/clusters.ts';
import type { MapCourse } from '../core/user-map/course.ts';
import type {
  CortexSurface,
  MapDisplay,
  MapOverlap,
  MapSummary,
} from '../core/user-map/display.ts';
import type { OverlapAreas } from '../core/user-map/overlap.ts';
import type { CabNpPartition } from '../core/catalog/networks.ts';
import type { FunctionalRegions } from '../core/catalog/functional-regions.ts';
import type { NeuropsychDomains } from '../core/catalog/neuropsych-domains.ts';
import type { BoundaryCertainty } from '../core/catalog/boundary-certainty.ts';
import type {
  AgreementCategory,
  SegmentationAgreement,
} from '../core/catalog/segmentation-agreement.ts';
import type { ReceptorFingerprints } from '../core/catalog/receptor-fingerprints.ts';
import type { StimulationResponses } from '../core/catalog/stimulation-responses.ts';
import type { StimulationFtract } from '../core/catalog/stimulation-ftract.ts';
import type { FunctionalConnectivity } from '../core/catalog/functional-connectivity.ts';
import type { DisorderEffects } from '../core/catalog/disorder-effects.ts';
import type { StrokeCases } from '../core/catalog/stroke-cases.ts';
import type {
  BodyPart,
  CameraSnapshot,
  CameraView,
  ChromeInsets,
  ChromeMotion,
  CutMode,
  DisplayChange,
  DisplaySettings,
  EngineError,
  FrameRegionOptions,
  FramingClearance,
  Hemisphere,
  HoverEvent,
  LesionMeasurement,
  LesionSphere,
  LoadProgress,
  Manifest,
  ModelState,
  MoveOptions,
  MprPlane,
  MriDisplay,
  MriWindow,
  NamedVisualArea,
  OnProgress,
  Orbit,
  OrbitPan,
  OrbitTurn,
  Paint,
  PlaneFrame,
  PlaneSlice,
  PlaneTracts,
  Presentation,
  Rect,
  Region,
  ScreenPoint,
  SectionsState,
  SeenPoint,
  Size,
  SliceCrop,
  SnapshotCapture,
  SnapshotOptions,
  SpinalCordLoad,
  SurfaceColor,
  Theme,
  TractBundle,
  TractCrossing,
  Vec3,
  ViewName,
  ViewportEvent,
  VisualAreaName,
  VisualFieldDot,
  VisualFieldReading,
} from '../types/index.ts';

// The contract's plain data lives in lib/types; it is re-exported here as part of the contract.
export type * from '../types/engine.ts';
export type { MriWindow } from '../types/index.ts';

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export interface EngineEvents {
  /** Display snapshot after a model or sections change (app.js:2096-2097). */
  change: DisplayChange;
  /** A download the model started by itself failed, e.g. the white-matter envelopes (app.js:2099-2103). */
  loadError: EngineError;
  /** The WebGL context was lost (app.js:119). */
  contextLost: undefined;
  /** The WebGL context came back (app.js:120). */
  contextRestored: undefined;
  /** Whether the camera still sits on a named view; the held preset button follows it (viewport-chrome.js:560-597). */
  viewHeld: { held: boolean };
  /**
   * The camera was placed or came to rest; the link is written then (app.js:1825). A move the application
   * makes reports at once; one the reader makes, or a coast after it, reports once the camera has rested.
   * An exploded view's pieces, which arrive after the camera, report again once they have.
   */
  cameraSettled: undefined;
  /** A click on the model chose a region (app.js:1813), at this surface RAS point when the model has a surface. */
  pick: { id: string; point: Vec3 | null };
  /**
   * The tract reference became active or inactive: the Tracts tab is open on an anatomy the tracts do not belong to
   * (app.js:1431). The engine has already reframed the last named view, as legacy did, and cleared the hover.
   */
  tractsActive: { active: boolean };
  /** The first tract reference finished loading (app.js:1442); while it is shown, the engine has reframed it. */
  tractsReady: undefined;
  /** Which streamlines are drawn changed (app.js:1447). */
  tractsVisibility: undefined;
  /** While the lesion is being placed, a click met the brain or a cut face here, in RAS millimetres. */
  lesionPoint: { point: Vec3 };
  eegPlacementPoint: { point: Vec3; dir: Vec3; regionId: string | null };
  /**
   * While the visual field is probed, a click met the brain: its predicted reading, or null outside V1–V3,
   * and the named visual area there, or null outside all of them.
   */
  visualFieldPoint: { reading: VisualFieldReading | null; visualArea: NamedVisualArea | null };
  /** High frequency: every camera move. Never route through reactive state (app.js:1819-1823). */
  camera: CameraView;
  /** High frequency: pointer-over-region, once per frame of a pointer move (app.js:1804). */
  hover: HoverEvent;
  /** High frequency during a sheet drag or resize (app.js:121-125, 1524-1536). */
  viewport: ViewportEvent;
}

/** The events that fire per frame and must stay out of reactive app state. */
export const HIGH_FREQUENCY_EVENTS = ['camera', 'hover', 'viewport'] as const;

export type EventName = keyof EngineEvents;

export interface Emitter<Events> {
  /** Subscribe; returns the unsubscribe function. */
  on<K extends keyof Events>(type: K, listener: (event: Events[K]) => void): () => void;
}

// ---------------------------------------------------------------------------
// Published data the model carries
// ---------------------------------------------------------------------------

/** CAB-NP's partition (`manifest.cab_np` file, validated at brain-atlas.js:163). The atlas it colours is `atlas`. */
export type CabNpData = CabNpPartition;

/** The published functional divisions (`manifest.functional_regions` file, brain-atlas.js:164). */
export type FunctionalRegionsData = FunctionalRegions;

/** The neuropsychological domains (`manifest.neuropsych_domains` file, brain-atlas.js:166). */
export type DomainsData = NeuropsychDomains;

/** NextBrain's near ties per pair of touching labels (`manifest.boundary_certainty` file). */
export type BoundaryCertaintyData = BoundaryCertainty;

/** Receptor densities carried to regions by name (`manifest.receptor_fingerprints` file). */
export type ReceptorFingerprintsData = ReceptorFingerprints;

/** Stimulation responses carried to regions by the authors' labels (`manifest.stimulation_responses` file). */
export type StimulationResponsesData = StimulationResponses;

/** F-TRACT's stimulation responses carried to Julich-Brain areas by name (`manifest.stimulation_ftract` file). */
export type StimulationFtractData = StimulationFtract;

/** Resting functional connectivity between an atlas's areas (`manifest.functional_connectivity` file). */
export type FunctionalConnectivityData = FunctionalConnectivity;

/** ENIGMA's case–control differences per region (`manifest.disorder_effects` file). */
export type DisorderEffectsData = DisorderEffects;

/** NextBrain against aseg on aseg's grid (`manifest.segmentation_agreement` file). */
export type SegmentationAgreementData = SegmentationAgreement;

// ---------------------------------------------------------------------------
// Model (BrainAtlas, model/brain-atlas.js)
// ---------------------------------------------------------------------------

export interface EngineModel {
  readonly manifest: Manifest;
  readonly regions: ReadonlyMap<string, Region>;
  readonly cabNp: CabNpData | null;
  readonly functionalRegions: FunctionalRegionsData | null;
  readonly domains: DomainsData | null;
  readonly boundaryCertainty: BoundaryCertaintyData | null;
  readonly receptors: ReceptorFingerprintsData | null;
  readonly stimulation: StimulationResponsesData | null;
  readonly ftract: StimulationFtractData | null;
  readonly connectivity: FunctionalConnectivityData | null;
  readonly disorders: DisorderEffectsData | null;
  readonly segmentationAgreement: SegmentationAgreementData | null;
  /** The grouped learning overview when published, else the first level (brain-atlas.js:212). */
  readonly defaultDetail: string;
  /** Display settings: cheap, never walks the meshes (brain-atlas.js:480). */
  readonly settings: DisplaySettings;
  /** Settings plus the selection and the drawn-mesh count (brain-atlas.js:501). */
  readonly state: ModelState;
  /** The model has been disposed; commands stop when it is (scene-commands.js:30). */
  readonly disposed: boolean;
  /** Layer `id` (an atlas, a detail level or a supplemental layer) is downloaded (scene-commands.js:80). */
  hasLayer(id: string): boolean;
  /** The tissue envelopes are downloaded (scene-commands.js:109). */
  readonly envelopesLoaded: boolean;
  readonly spinalCordLoad: SpinalCordLoad;
  /** A region has a visible mesh on screen (sections.js:259: `visibleMeshes.some(region_id)`). */
  isRegionDrawn(id: string): boolean;
  /** The CSS colour of a drawn cortical parcel in a uniform atlas or lobe colouring. */
  surfaceSwatch(id: string): string | null;
  /** The mean of the region's voxel centres in surface RAS millimetres; null for an unknown id or a non-region. */
  centroidOf(id: string | null): Vec3 | null;
  /** The region's own voxel nearest its centroid, where the linked MRI and a cut go to show it. */
  anchorOf(id: string | null): Vec3 | null;
  /** The shared visibility rule for the current settings (brain-atlas.js:714). */
  canSelect(region: Region): boolean;
  /**
   * Whether each point a name stands on (where `seenAt` met its region) is still in
   * sight: a ray from the camera to it meets that region first, at the point or before it. One ray each:
   * a moving camera asks a few a frame.
   */
  inSight(targets: readonly { id: string; point: Vec3 }[]): boolean[];
  /**
   * What the reader sees at each point of the canvas: the region whose surface or cut face a ray from the
   * camera through it meets first, and where; null where it meets nothing, or a surface no region names.
   * One ray each: read a grid of them once the stage has rested, a few hundred a frame.
   */
  seenAt(points: readonly ScreenPoint[]): (SeenPoint | null)[];
  /**
   * Marks a region as the pointer over it on the stage does, ringed on a surface and lit on a cut face, and
   * reports it (`hover`, with no position); null clears the mark. A name pointed at marks what it names.
   * Throws for an unknown id.
   */
  point(id: string | null): void;

  /** Throws for an unknown, non-region or invisible id (brain-atlas.js:719). */
  select(id: string | null): void;
  setInternalSystem(system: string | null): void;
  setHemisphere(hemisphere: Hemisphere): void;
  setCortexVisible(visible: boolean): void;
  /** Throws a `RangeError` outside 0..1 (brain-atlas.js:761). */
  setCortexOpacity(opacity: number): void;
  /**
   * Pull the structures apart, each whole, or put them back; animated unless motion is reduced.
   * Throws while a cut or the visual-field map is open; opening either puts the brain back at once.
   */
  setExploded(exploded: boolean): void;
  setInternalVisible(visible: boolean): void;
  /** Downloads the cord on first showing (brain-atlas.js:776). */
  setSpinalCordVisible(visible: boolean, onProgress?: OnProgress): Promise<void>;
  /**
   * Colour the surface at once, leaving the cut's state alone; the sections' `setSurfaceColor` is the
   * one that downloads and reports (brain-atlas.js:789). Throws for a colour the model cannot show.
   */
  setSurfaceColor(mode: SurfaceColor): void;
  /**
   * Draw another atlas's area borders as lines over the shown cortex, or none with null. The shown
   * atlas's bytes for it download first; an atlas change brings them for the new atlas, and drops the
   * lines when it shows that atlas itself. Rejects for an atlas whose borders this cortex cannot draw.
   */
  setAtlasBorders(atlas: string | null): Promise<void>;
  /** A paint is replaced whole by id; null lifts it; the same id is a no-op (brain-atlas.js:824). */
  setPaint(paint: Paint | null): void;
  /** Throws without a selection (brain-atlas.js:844). */
  isolate(): void;
  clearIsolation(): void;
  /** Throws without a selection; clearing the selection ends it. */
  setFocused(focused: boolean): void;
  /** Grey every region but these and their constituents, the selection and a paint's; null or `reset` ends it. */
  ghostAround(ids: readonly string[] | null): void;
  hideRegions(ids: readonly string[]): void;
  showRegions(ids: readonly string[]): void;
  restoreHiddenRegions(): void;
  undoDissection(): void;
  /** Replace the hidden set from a link, clearing the undo history (brain-atlas.js:885). */
  loadHiddenRegions(ids: readonly string[]): void;
  /** The opening display; the camera is the engine's, not the model's (brain-atlas.js:890). */
  reset(): void;

  /** Throws an `unknown-layer` error for an unpublished atlas (brain-atlas.js:431). */
  setAtlas(id: string, onProgress?: OnProgress): Promise<void>;
  setDetail(id: string, onProgress?: OnProgress): Promise<void>;
  /** Download the tissue envelopes (brain-atlas.js:245); resolves at once once loaded. */
  ensureEnvelopes(onProgress?: OnProgress): Promise<void>;
  /** Download the spinal cord's layer (brain-atlas.js:291). */
  ensureSpinalCord(onProgress?: OnProgress): Promise<void>;
  /**
   * Download one supplemental layer, whose regions draw nothing and cannot be selected until then;
   * resolves at once once loaded. The cord's is `ensureSpinalCord`, and showing it stays the cord
   * control's. Throws an `unknown-layer` error for a layer this anatomy does not publish.
   */
  ensureSupplementalLayer(id: string, onProgress?: OnProgress): Promise<void>;
  /**
   * Fetch an atlas or a detail level ahead of a switch, with no display change (app.js:76). Any other id, a
   * supplemental layer included, rejects with an `unknown-layer` error: those load with their own commands.
   */
  prefetchLayer(id: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Sections (BrainSections, slices/sections.js)
// ---------------------------------------------------------------------------

/** What a point in the volume is (sections.js:418). */
export interface VolumeSample {
  labelId: number;
  /** The label volume's raw name; the UI words it (ui/chrome/sections.js:517). */
  name: string;
  region: Region | undefined;
  intensity: number;
  ras: Vec3;
  /** The voxel's category for the structure whose agreement is shown; null outside it or when none is. */
  agreement: AgreementCategory | null;
  /** The region the stage's cut labels name here; null before a cut in that atlas loads, or unlabelled. */
  cutRegion: Region | null;
  /** Each drawn map's value here by slot, the one under first (NaN where it has no value). */
  mapValues?: readonly { slot: number; value: number }[];
}

export interface EngineSections {
  readonly state: SectionsState;
  readonly active: boolean;
  /** A cut can be drawn without first downloading the envelopes it caps (sections.js:100). */
  readonly solidsReady: boolean;
  /** The cut's own frame (sections.js:103). */
  readonly frame: PlaneFrame;
  /** The permitted offsets along the cut's normal, `[min, max]` mm (sections.js:133). */
  readonly offsetRange: readonly [number, number];
  /** The offset of the crosshair along the cut's normal (ui/chrome/sections.js:198). */
  readonly offset: number;
  /** The linked MRI is loaded (sections.js:150). */
  readonly volumesLoaded: boolean;
  /** Null until the linked MRI loads. */
  readonly display: MriDisplay | null;
  /** The window the scan publishes, null until it loads (app.js:827). */
  readonly publishedWindow: MriWindow | null;
  /** The box the linked segmentation labels, in RAS mm to its voxels' outer faces; null until it loads. */
  readonly labelBox: { readonly min: Vec3; readonly max: Vec3 } | null;
  /** The reader's window when it differs from the published one, else null (app.js:825-831). */
  mriWindowLink(): MriWindow | null;
  /** Voxel spacing of a cut atlas in mm, 1 when unpublished (ui/chrome/sections.js:496). */
  cutSpacingMm(atlas: string): number;

  /** Download and decode the linked MRI and its segmentation (sections.js:150). */
  load(): Promise<void>;
  /**
   * Download and build what the first cut needs and compile its programs, drawing nothing. The
   * app starts it at idle where the device allows (`QualityProfile.prefetchCut`).
   */
  prefetch(): Promise<void>;
  /** Throws for an unknown mode (sections.js:241). The first cut downloads. */
  setMode(mode: CutMode): Promise<void>;
  /** Throws a `RangeError` beyond the coordinate limit (sections.js:258). */
  setCrosshair(point: Vec3): void;
  /** Throws a `RangeError` outside `offsetRange` (sections.js:270). */
  setOffset(offset: number): void;
  /** The slider's path: the picture stays on the last complete cut until the next is built (sections.js:278). */
  setOffsetReady(offset: number): Promise<void>;
  setAngles(tilt: number, azimuth: number): void;
  setAnglesReady(tilt: number, azimuth: number): Promise<void>;
  /**
   * Throws a `TypeError` for a non-boolean, or for the overlay and the colours both on: turning one on
   * turns the other off (sections.js:363).
   */
  setDisplay(options: { reverse?: boolean; overlay?: boolean; colours?: boolean }): void;
  /**
   * Show a compared structure's agreement on the linked MRI, or none. The first downloads the compared
   * volume; an unpublished code throws a `RangeError`.
   */
  setAgreement(code: number | null): Promise<void>;
  /** Throws a `RangeError` before the scan loads or for a non-positive width (sections.js:377). */
  setWindow(center: number, width: number): void;
  /**
   * Colour the surface. `current` is the scene command's intent check: when it turns false the download lands
   * without changing the colour (sections.js:208).
   */
  setSurfaceColor(mode: SurfaceColor, current?: () => boolean): Promise<void>;

  /** The plane through the crosshair for an MPR panel (ui/chrome/sections.js:290, 354). */
  mprFrame(plane: MprPlane): PlaneFrame;
  /**
   * A frame sampled at `display.size` square (sections.js:414): all of its pixels but the MRI window,
   * which `pixels` applies. Needs the MRI loaded.
   */
  slice(frame: PlaneFrame, crop?: SliceCrop): PlaneSlice;
  /** RGBA pixels of a sampled frame through the current MRI window, without sampling it again. */
  pixels(slice: PlaneSlice): Uint8ClampedArray;
  /** Needs the MRI loaded (sections.js:418). */
  sample(point: Vec3): VolumeSample;
  /** The region whose drawn 3D solid holds a point; null where none does. */
  regionAt(point: Vec3): Promise<Region | null>;
}

// ---------------------------------------------------------------------------
// Camera, framing and presentation (render/scene.js, app.js 249-540, 781-822, 1783)
// ---------------------------------------------------------------------------

export interface EngineCamera {
  /** The camera still sits where a named view put it (viewport-chrome.js:792). */
  readonly viewHeld: boolean;
  /** The stage's visible rectangle and size (scene.js:528, 546). */
  readonly visibleRect: Rect;
  readonly hostSize: Size;
  /** The camera as the camera event last reported it (viewport-chrome.js:834). */
  readonly view: CameraView;
  /**
   * The drawn anatomy's extent on the canvas as the camera stands now, in CSS px, measured on a sample of
   * the vertices framing fits (a cut's removed side included); null where framing fits no vertices.
   */
  anatomyRect(): Rect | null;

  /**
   * Register the pull the engine measures the dock with, at the moment it frames: the section bar can
   * change it in the same task (app.js:372-378, viewport-chrome.js:263). `cover` is how far an open phone
   * popover reaches up from the visible stage's bottom (`clearPlate`), 0 without one, so the source chooses
   * its room with the popover in it.
   */
  setFramingSource(source: (cover: number) => FramingClearance): void;
  /** The phone sheet covers part of the canvas; `settle` is the sheet easing to a detent (scene.js:488). */
  setChromeInsets(insets: ChromeInsets, motion: ChromeMotion): void;
  /**
   * The stage dock grew or shrank, or an open popover's band changed: keep the heading and scale the distance
   * to the new room (app.js:388).
   */
  refitDock(options?: MoveOptions): void;
  /**
   * A phone popover covers the stage from `top` (host px) down, or no longer does (null): refit clear of
   * it. A new cover that hides none of the drawn anatomy leaves the camera alone.
   */
  clearPlate(top: number | null, options?: MoveOptions): void;

  /**
   * Frame a named view of what is drawn, clear of the interface (app.js:406). Holds the view. Throws for a
   * view the camera does not publish, leaving the camera where it was.
   */
  frameCurrent(view: ViewName, options?: MoveOptions): void;
  /** Frame a named view, as the view keys and presets do (app.js:443). Holds the view. */
  applyView(view: ViewName, options?: MoveOptions): void;
  /**
   * Frame a deficit's regions together, from the side they lie on (app.js:474), or from the view that
   * clearly shows most of its coloured cortical regions when that side does not show them all. Releases
   * the view. Returns the cortical regions wholly out of sight. A no-op returning none, leaving the held view
   * alone, when none of the ids is drawn (app.js:476-477).
   */
  frameRegions(ids: readonly string[]): readonly string[];
  /** Frame one drawn region from the current heading (app.js:510-524). Releases the view; false when it has no drawn mesh. */
  frameRegion(id: string, options?: FrameRegionOptions): boolean;
  /**
   * Frame a lesson landmark as authored, or several together: its view, with the context margin around
   * it (app.js:457). Releases the view. False when no region has a drawn mesh.
   */
  frameLandmark(
    regionId: string | readonly string[],
    view: ViewName,
    contextMarginMm: number,
    options?: MoveOptions,
  ): boolean;
  /**
   * Pull back to everything drawn along the current heading (app.js:1135), or, when that heading does
   * not clearly show every cortical region of `showing`, from the view that clearly shows most of them,
   * releasing the view. Returns those cortical regions of `showing` wholly out of sight.
   */
  frameWhole(showing?: readonly string[]): readonly string[];
  /** Frame the drawn internal structures (app.js:1116). */
  frameInternal(): void;
  /**
   * Face the active cut and report the preset it faces, or null with no cut (app.js:1281). Holds the view,
   * except for an oblique cut, which is faced along its own normal and releases it.
   */
  faceCut(options?: MoveOptions): ViewName | null;
  /** Re-aim at the centre of the brain before a reset frames the opening view (app.js:1271). */
  recenter(): void;
  /** The distance at which the heading just fits, 0 when unknown: the sheet reads it before and after it moves (app.js:356, 1507). */
  fittedDistance(): number;
  /** Scale the camera's distance from a fit of `before` to the room it has now (app.js:1543). */
  keepFraming(before: number): void;
  /** Move the camera onto a surface point in RAS millimetres, released from any view (app.js:1783). */
  focusPoint(point: Vec3): void;
  /** Where points in RAS millimetres fall on the canvas as the camera stands; null for one behind it. */
  project(points: readonly Vec3[]): (ScreenPoint | null)[];

  /** One arrow key's turn, applied at once; releases the held view (app.js:1859, decision 22). */
  orbitBy(turn: OrbitTurn): void;
  /** One Shift+arrow pan, applied at once and kept within what is drawn; releases the held view. */
  panBy(pan: OrbitPan): void;
  /** One keyboard zoom step: a factor on the distance, about the surface in the middle of the view (app.js:1869). */
  dolly(factor: number): void;

  /** The camera as a reader state keeps it (app.js:754-766). */
  capture(): CameraSnapshot;
  /** Put a captured camera back and restore whether the view was held (app.js:781). */
  restore(view: ViewName, snapshot: CameraSnapshot, options?: MoveOptions): void;
  /**
   * A link's exact camera, placed in the framing just applied. Throws a `RangeError` beyond the orbit limit
   * (app.js:795). Releases the view.
   */
  placeOrbit(orbit: Orbit, options?: MoveOptions): void;
  /** The camera as a link carries it, null while a view is held or the tract reference is shown (app.js:814). */
  orbitLink(): Orbit | null;
}

// ---------------------------------------------------------------------------
// Comparison overlay (comparison/overlay.js)
// ---------------------------------------------------------------------------

export interface EngineComparison {
  /**
   * Outline an atlas-pair overlap. The geometry file is verified against its hash on first use.
   * Resolves false when a later call or `clear` overtook it (overlay.js:78, app.js:741).
   */
  highlight(id: string, geometry: { file: string; sha256: string }): Promise<boolean>;
  clear(): void;
  /** Hidden while a cut or the tract reference is shown (app.js:1639). */
  setVisible(visible: boolean): void;
}

// ---------------------------------------------------------------------------
// Tracts (diffusion/native-viewer.js, native-ui.js)
// ---------------------------------------------------------------------------

/** NiiVue's `meshThicknessOn2D` in the tract MRI this replaced: what lies this close to a slice is drawn on it. */
export const TRACT_SLAB_MM = 2;

export interface EngineTracts {
  /** The anatomy the tracts belong to (native-ui.js:249). */
  readonly anatomy: string;
  /** The loaded outline and the first bundles (native-ui.js:250). */
  readonly ready: boolean;
  /** Any streamline is drawn (native-ui.js:251). */
  readonly streamlinesVisible: boolean;
  /** The cortex opacity the overlay opens with (native-ui.js:253). */
  readonly defaultOpacity: number;
  /** An FA map is published with the anatomy's own tracts; an averaged atlas has none. */
  readonly hasFa: boolean;
  /** The bundles loaded so far (native-viewer.js:116). */
  snapshot(): TractBundle[];
  hasBundle(id: string): boolean;
  /**
   * The Tracts tab opened or closed. The first opening loads the outline and the catalog's initial bundles
   * and emits `tractsReady`; an anatomy without tracts of its own emits `tractsActive` (native-ui.js:269-286).
   */
  setActive(active: boolean): Promise<void>;
  /** Download and show one bundle (native-viewer.js:48). */
  loadBundle(id: string): Promise<void>;
  /** Throws a `RangeError` for a bundle not loaded (native-viewer.js:69). */
  setVisible(id: string, visible: boolean): void;
  /** Hide the streamlines shorter than `minimum` mm (native-viewer.js:109). */
  setMinimum(minimum: number): void;
  /** The tract reference's own brain outline opacity; throws a `RangeError` outside 0..1 (native-viewer.js:104). */
  setOutlineOpacity(opacity: number): void;
  /** Draw the streamlines over the anatomy's own brain (native-ui.js:256-261). */
  setOverlay(visible: boolean): void;
  /**
   * Draw one of the anatomy's own bundles whole and alone over its brain, whether or not the overlay
   * is, faint where a surface in front hides it: a lesson landmark's tract. A later call replaces it;
   * it replaces the lesion's streamlines. Rejects with a `RangeError` for an unknown bundle, and
   * with an error on an anatomy whose tracts are another subject's.
   */
  showLandmarkTract(id: string): Promise<void>;
  /** Take a landmark's bundle away; the lesion's streamlines are left alone. */
  clearLandmarkTract(): void;
  /** A point of the scan, in scanner RAS mm, where the sections' crosshair puts it (native-ui.js:109). */
  scannerToSurface(point: Vec3): Vec3;
  /** The sections' crosshair as a point of the scan, in scanner RAS mm (native-ui.js:107). */
  surfaceToScanner(point: Vec3): Vec3;
  /** The streamlines the stage draws, on a linked MRI plane given in surface RAS mm. */
  onPlane(frame: Pick<PlaneFrame, 'center' | 'normal' | 'u' | 'v'>): PlaneTracts;
  /**
   * `onPlane` for each of planes that share their axes and differ only along their normal, as serial
   * sections do, in one pass; a `RangeError` for planes that do not.
   */
  onPlanes(frames: readonly Pick<PlaneFrame, 'center' | 'normal' | 'u' | 'v'>[]): PlaneTracts[];
  /**
   * The tracts' FA map at a point in surface RAS mm, NaN where it has no value. Downloads once; rejects
   * without `hasFa`.
   */
  loadFa(): Promise<(point: Vec3) => number>;
}

// ---------------------------------------------------------------------------
// Lesion (lesion/lesion.ts)
// ---------------------------------------------------------------------------

export interface EngineLesion {
  /** Draw the lesion on the stage, or take it away with null. Throws a `RangeError` for a radius that is not positive. */
  show(sphere: LesionSphere | null): void;
  /** While on, a click on the brain or a cut face raises `lesionPoint` instead of choosing a region. */
  setPlacing(placing: boolean): void;
  /** Measure it on every published label volume; the first call downloads them. */
  measure(sphere: LesionSphere): Promise<LesionMeasurement>;
  /** The anatomy's own tract bundles on the sides the lesion reaches, in catalog order; none on an anatomy without tracts of its own. */
  tractBundles(sphere: LesionSphere): string[];
  /** Count the streamlines of those bundles crossing the lesion, downloading only what an earlier count no longer keeps, and report each bundle as it is counted. */
  measureTracts(
    sphere: LesionSphere,
    onBundle?: (counted: number, total: number) => void,
  ): Promise<TractCrossing[]>;
  /** Draw only the streamlines of one bundle that `measureTracts` counts for this sphere, alone on the stage; a later call replaces it. */
  showTract(id: string, sphere: LesionSphere): Promise<void>;
  /** Give the tracts back their ordinary display. */
  clearTract(): void;
}

/** Real stroke lesions (`manifest.stroke_cases`), drawn on the stage as smoothed solids. */
export interface EngineStrokeCases {
  /** The anatomy publishes stroke cases; without them `cases` and `show` reject. */
  readonly available: boolean;
  /** The cohort, checked against the regions it names; downloaded on first call. */
  cases(): Promise<StrokeCases>;
  /**
   * Draw one person's lesion, or two as the first's alone, the second's alone and both; none clears.
   * The first call downloads the masks. A later call replaces an earlier one still meshing.
   */
  show(ids: readonly string[]): Promise<void>;
}

export interface EngineVisualField {
  /** The anatomy publishes predicted V1–V3 retinotopy; without it `show` throws. */
  readonly available: boolean;
  /**
   * Draw the map on the cortex, with a dot or without; null gives the cortex its colours back. While it
   * is drawn the right hemisphere's cortex is turned to stand beside the left's, both medial walls
   * facing the subject's right, occipital poles together; the orbit keeps within 45° of level.
   */
  show(map: { dot: VisualFieldDot | null } | null): void;
  /** Pan onto the cortex the dot drives, once it leaves the middle of the stage. */
  follow(dot: VisualFieldDot): void;
  /** While on, a click on the brain raises `visualFieldPoint` instead of choosing a region. */
  setProbing(probing: boolean): void;
  /** Every V1–V3 vertex's predicted pRF centre and area, to measure territories; downloaded on first call. */
  territories(): Promise<VisualFieldTerritories>;
  /**
   * Outline the named visual areas on the map's cortex, or stop. Turning them on downloads their anchors
   * on first call and resolves once both are ready; a later call overrides one still downloading.
   */
  showAreas(on: boolean): Promise<void>;
  /**
   * Where each named area's name stands as the camera stands now, one per area and hemisphere, larger
   * areas first; a point is null behind the camera, on a hidden hemisphere or where the cortex hides it.
   * Empty unless the map is drawn with its areas.
   */
  areaNames(): readonly VisualAreaName[];
  /** The drawn cortical region of a hemisphere holding most of its predicted V1, which the map frames. */
  centralRegion(hemisphere: 'left' | 'right'): string;
}

/** Where the HCP group's foot, hand and tongue movements win on the central strip. */
export interface EngineBodyMap {
  /** The anatomy publishes the body map; without it `show` rejects. */
  readonly available: boolean;
  /**
   * Draw the map on the shown atlas's cortex, every part or one alone, the rest of the cortex grey;
   * null gives the cortex its colours back. The atlas's codes download on its first showing, and the
   * map follows an atlas change while it is drawn. A later call overrides one still downloading.
   */
  show(part: BodyPart | 'all' | null): Promise<void>;
}

/** The reader's own maps, read from files on their machine and carried onto this brain. */
export interface EngineUserMap {
  /** The anatomy publishes template registrations; without them a slot's `load` rejects. */
  readonly available: boolean;
  /** `MAP_SLOTS` maps, each drawn on its own scale; where both are drawn, the top one is drawn over. */
  readonly maps: readonly EngineMapSlot[];
  /** Draw this slot's map over the other's. */
  setTop(slot: number): void;
  /**
   * Draw the cortex on this brain's pial, mid-thickness or white surface, with or without a map, while
   * no cut is open: the same vertices and values, the sulci opened as far as the surface opens them.
   */
  setSurface(surface: CortexSurface): void;
  /**
   * Draw the maps against the paint, a function's areas: positive values above the threshold in
   * `map`, or `both` where the paint is, the paint kept beneath; null draws them on their own scales.
   */
  setOverlap(overlap: MapOverlap | null): void;
}

/** One of the reader's maps. */
export interface EngineMapSlot {
  /**
   * Read a NIfTI map given in a published template space (or `unstated`) and carry its volume `volume`
   * onto this brain, replacing this slot's map; nothing is drawn until `show`. Rejects with why it
   * cannot be read or placed, or with an `AbortError` when a newer map was asked for first.
   */
  load(file: ArrayBuffer, space: string, volume: number): Promise<MapSummary>;
  /**
   * A volume's clusters and peaks beyond `threshold`, in its own template space, those smaller than
   * `minVoxels` left out (nilearn's `cluster_threshold`).
   */
  clusters(threshold: number, minVoxels: number, volume: number): Promise<Cluster[]>;
  /**
   * Draw a volume of the map without its clusters smaller than `minVoxels` beyond ±threshold; below two
   * voxels, all of it. Rejects with an `AbortError` when a newer extent or map was asked for first.
   */
  extent(threshold: number, minVoxels: number, volume: number): Promise<void>;
  /**
   * A region's mean in each volume of the loaded map, over its whole millimetres; null for a region
   * with no solid to read (neither a structure nor a parcel of the shown cortex). Rejects with an
   * `AbortError` when a newer map was opened first.
   */
  course(region: string): Promise<MapCourse | null>;
  /** Draw the loaded map with these settings, or hide it with null. */
  show(display: MapDisplay | null): void;
  /**
   * The drawn map's overlap with these regions over the shown atlas's cortex, in mm² of this brain's
   * mid-thickness surface: where it is above its threshold, where the regions are, and both.
   */
  overlapAreas(regions: readonly string[]): Promise<OverlapAreas>;
  /** Forget the map. */
  clear(): void;
}

/** Live EEG cortical heatmap and 3D electrode markers. */
export interface LiveEegUpdateOptions {
  display: MapDisplay;
  sigmaMm?: number;
  selectedChannel?: number | null;
}

export interface EngineLiveEeg {
  update(sites: readonly ElectrodeSite[], values: readonly number[], options: LiveEegUpdateOptions): void;
  setMarkersVisible(visible: boolean): void;
  setPlacing(placing: boolean): void;
  clear(): void;
}

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

export interface Engine extends Emitter<EngineEvents> {
  /** The stage canvas; the settings menu returns focus to it (header.js:169). */
  readonly canvas: HTMLCanvasElement;
  readonly model: EngineModel;
  readonly sections: EngineSections;
  readonly camera: EngineCamera;
  readonly comparison: EngineComparison;
  readonly tracts: EngineTracts;
  readonly lesion: EngineLesion;
  readonly visualField: EngineVisualField;
  readonly bodyMap: EngineBodyMap;
  readonly strokeCases: EngineStrokeCases;
  readonly userMap: EngineUserMap;
  readonly liveEeg: EngineLiveEeg;

  /** Re-read the colours from the token layer after a theme change (app.js:131, 2106). */
  applyTheme(theme: Theme): void;
  /** Push the app state's look to the stage (app.js:1611-1639). */
  present(presentation: Presentation): void;
  /** Ask for a redraw, e.g. when a hidden panel is shown (app.js:1494). */
  invalidate(): void;
  /** Toggle transparent canvas background for camera-passthrough AR. */
  setArBackground(transparent: boolean): void;
  /** Start a WebXR immersive-ar session if supported; returns a stop callback or null. */
  startXrSession(overlayRoot: HTMLElement, onEnd?: () => void): Promise<(() => Promise<void>) | null>;
  /**
   * The settled frame, `crop` in CSS pixels of the stage (scene.js:555), drawn once at `scale`. A frame
   * wider or taller than the device can render throws an `EngineError` with code `snapshot-too-large`,
   * before anything is drawn, and the stage is left as it was.
   */
  captureSnapshot(crop?: Rect, options?: SnapshotOptions): SnapshotCapture;
  /** Free every GPU resource and listener (app.js:2134). */
  dispose(): void;
}

/** Options for the engine factory E7 implements (app.js:118, 164, 2109-2123). */
export interface EngineOptions {
  /** The stage element the canvas is added to. */
  host: HTMLElement;
  manifestUrl: string;
  /** From the link; an unpublished one rejects with an `unknown-layer` error. */
  atlas?: string;
  detail?: string;
  theme: Theme;
  /** Combined download progress while the first layers load (app.js:164-171). */
  onProgress?: (progress: LoadProgress) => void;
}

/** Create the engine: scene first, then the model, then the compiled outline shaders (app.js:118-208, 2122). */
export type CreateEngine = (options: EngineOptions) => Promise<Engine>;
