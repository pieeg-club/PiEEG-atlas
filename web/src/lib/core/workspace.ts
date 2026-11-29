// The workspace's pure rules (viewer/ui/chrome/workspace.js:6-63) and its current-item registry.
import { MODES } from '../types/constants.ts';
import type { Explorer, Language, Notice, Region, SessionState } from '../types/index.ts';
import { isIndependentTractReference } from './diffusion/presentation.ts';
import { t } from './i18n/index.ts';

export { MODES };

/** The slice of the view `detailAvailable` reads. */
export interface DetailState {
  explorer: Explorer;
  selectedRegion?: Pick<Region, 'id'> | null;
  selectedFunction?: SessionState['selectedFunction'];
  selectedDeficit?: SessionState['selectedDeficit'];
  lesson?: { circuit: string | null };
  anatomy?: string | null;
  referenceAnatomy?: string | null;
  /** A lesion is placed: its report is Anatomy's detail, and Deficits' while no deficit is open. */
  lesion?: boolean;
  /** The placed sphere is a coordinate's landing, whose report is Anatomy's alone. */
  coordinate?: boolean;
}

export type WorkspaceView = 'list' | 'detail';

/**
 * The search of the tab in front, by its label. The detail's location bar and the phone sheet at
 * rest offer it as one control. Tracts keeps its search in its list.
 */
export function searchLabel(mode: Explorer, lang: Language): string | null {
  if (mode === 'anatomy') return t(lang, 'navigator').searchLabel;
  if (mode === 'functions') return t(lang, 'functions').search;
  if (mode === 'deficits') return t(lang, 'clinical').searchLabel;
  if (mode === 'circuits') return t(lang, 'circuits').search;
  return null;
}

/** Whether the current mode has anything for the detail view to show. */
export function detailAvailable(state: DetailState): boolean {
  if (isIndependentTractReference(state)) return false;
  if (state.selectedRegion) return true;
  if (state.explorer === 'anatomy') return Boolean(state.lesion);
  if (state.explorer === 'functions') return Boolean(state.selectedFunction);
  if (state.explorer === 'deficits') {
    return Boolean(state.selectedDeficit) || (Boolean(state.lesion) && !state.coordinate);
  }
  if (state.explorer === 'circuits') return Boolean(state.lesson?.circuit);
  return false;
}

/**
 * The panel view after a render. A new region selection drills in from any
 * mode; losing the last context returns to the list; tract reference data
 * has no detail view at all.
 */
export function viewAfterUpdate({
  view,
  reference,
  wasAvailable,
  available,
  previousSelection,
  selection,
}: {
  view: WorkspaceView;
  reference: boolean;
  wasAvailable: boolean;
  available: boolean;
  previousSelection: string | null;
  selection: string | null;
}): WorkspaceView {
  if (reference) return 'list';
  if (selection && selection !== previousSelection) return 'detail';
  if (wasAvailable && !available) return 'list';
  return view;
}

/** What the selection strip names (app.js:1574-1597); `side` is the glyph, `sideWord` what is said. */
export interface ContextSelection {
  kind?: 'region' | 'landmark' | 'function' | 'deficit' | 'lesson';
  label?: string;
  side?: string;
  sideWord?: string;
  clearable?: boolean;
}

/**
 * The strip's accessible name: its visible words (the label, then the side glyph), then the side as a word
 * (WCAG 2.5.3 Label in Name; deviations/k20-strip-label-in-name.md).
 */
export function selectionName({ label = '', side, sideWord }: ContextSelection): string {
  return side && sideWord ? `${label} ${side}, ${sideWord}` : label;
}

/**
 * The tab title names the selection, so bookmarks and history entries of different views differ.
 * With none it is index.html's own title, which BUILD-09 holds equal.
 */
export function documentTitle({ label, sideWord }: ContextSelection): string {
  if (!label) return 'PiEEG Atlas · Interactive 3D Human Brain Atlas';
  return `${sideWord ? `${label}, ${sideWord}` : label} · PiEEG Atlas`;
}

/** The modes whose list already shows a selection of each kind. */
const LISTED_IN: Record<NonNullable<ContextSelection['kind']>, readonly Explorer[]> = {
  region: ['anatomy'],
  landmark: ['anatomy', 'circuits'],
  function: ['functions'],
  deficit: ['deficits'],
  lesson: ['circuits'],
};

/** The selection strip leads to a selection only where the panel in front is not already showing it. */
export function stripVisible({
  view,
  mode,
  selection,
}: {
  view: WorkspaceView;
  mode: Explorer;
  selection: ContextSelection;
}): boolean {
  if (view !== 'list' || !selection.label) return false;
  const listed = selection.kind && LISTED_IN[selection.kind];
  if (!listed) throw new Error(`Unknown selection kind: ${selection.kind}`);
  return !listed.includes(mode);
}

export interface Crumb {
  kind: 'list' | 'group';
  label: string;
  key?: string;
}

/**
 * The location bar's path: the mode the detail returns to, then the place in it: the tree
 * group that holds a region read from Anatomy, or the `place` another mode names (a lesson's
 * circuit, a function's group, a deficit's group).
 */
export function locationCrumbs({
  mode,
  place,
  group,
  labels,
}: {
  mode: Explorer;
  place: string | null;
  group: { key: string; label: string } | null;
  labels: Record<Explorer, string>;
}): Crumb[] {
  const crumbs: Crumb[] = [{ kind: 'list', label: labels[mode] }];
  const inner = mode === 'anatomy' ? group : place && { label: place };
  if (inner) crumbs.push({ kind: 'group', ...inner });
  return crumbs;
}

/** What a notice's one action is called (notice.js:36-39): a reload, a retry, restoring the view, or undoing. */
export function noticeActionLabel(lang: Language, action: NonNullable<Notice['action']>): string {
  switch (action) {
    case 'reload':
      return t(lang, 'errors').reload;
    case 'retry':
      return t(lang, 'viewport').retry;
    case 'restore':
      return t(lang, 'clinical').restore;
    case 'restore-lesion':
      return t(lang, 'coordinate').undoReplacement;
    case 'undo-pick':
      return t(lang, 'app').undoPick;
    case 'focus-region':
      return t(lang, 'clinical').focusRegion;
    default:
      throw new Error(`Unknown notice action: ${action}`);
  }
}

/**
 * The notice as offered: an undo that can no longer apply offers nothing. That is a coordinate's
 * replacement once the sphere has changed since, or a stage click's once the selection has.
 */
export function offeredNotice(
  notice: Notice | null,
  {
    lesionReplaced,
    pickUndoable,
    selectedRegion,
  }: { lesionReplaced: boolean; pickUndoable: boolean; selectedRegion?: string | null },
): Notice | null {
  const stale =
    (notice?.action === 'restore-lesion' && !lesionReplaced) ||
    (notice?.action === 'undo-pick' && !pickUndoable) ||
    (notice?.action === 'focus-region' && notice.focusRegion !== selectedRegion);
  return stale ? { ...notice!, action: null } : notice;
}

// ---- the list's current item ---------------------------------------------------------------

type Find = () => HTMLElement | null;

const finders = new Set<Find>();

/**
 * A list registers how to find its current item: the selected tree row, the open function,
 * deficit or circuit row. The workspace asks without knowing any list's markup
 * (it replaces legacy's selector string, workspace.js:9-12). Returns the unregister function.
 */
export function registerCurrentItem(find: Find): () => void {
  finders.add(find);
  return () => finders.delete(find);
}

/** Whether focus or scrolling could meaningfully land on `element` now. */
export const onScreen = (element: HTMLElement | null): element is HTMLElement =>
  element !== null && element.isConnected && element.checkVisibility();

/** The first current item that is on screen, or null. */
export function currentItem(): HTMLElement | null {
  for (const find of finders) {
    const element = find();
    if (onScreen(element)) return element;
  }
  return null;
}

/** Scrolls the current item into view, as a list returning from the detail view does (workspace.js:214). */
export function revealSelected(): void {
  currentItem()?.scrollIntoView({ block: 'nearest' });
}
