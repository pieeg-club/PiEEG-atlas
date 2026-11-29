import type { Language, Region } from '../../types/index.ts';
import { colourShowing, cutAtlasesOf } from '../catalog/cut-labels.ts';
import type { RegionLabel } from '../catalog/labels.ts';
import { atlasSwitchLabel, t } from '../i18n/index.ts';

/** What the tree's naming and ordering read of a catalog group. */
interface NamedGroup {
  name: string;
  kind: string;
  rows: readonly { region: Pick<Region, 'id' | 'kind' | 'atlas'> }[];
}

type TreeGroup = NamedGroup & { key: string };

export type Vocabulary = 'system' | 'network' | 'lobe';

/** Reasons no control can undo: the row explains, and activating it does nothing. */
export const UNREVEALABLE: ReadonlySet<unknown> = new Set(['below-cut-resolution']);
/** Reasons a display setting gives many rows at once: said on the section caption, not on each row. */
const SETTING_REASONS: ReadonlySet<unknown> = new Set([
  'hemisphere',
  'cortex-hidden',
  'internal-hidden',
  'spinal-cord-hidden',
  'isolated',
  'no-cut',
  'other-system',
]);

/**
 * The next row an arrow key can arm.
 *
 * Disabled rows explain themselves and do nothing, so the key moves past
 * them. Past the ends of the list the armed row stays where it is.
 */
export function nextEnabledIndex(
  disabled: readonly boolean[],
  index: number,
  delta: number,
): number {
  const rowCount = disabled.length;
  if (!rowCount || !delta) return index;
  for (let step = 1; step <= rowCount; step += 1) {
    const next = index + delta * step;
    if (next < 0 || next >= rowCount) return index;
    if (!disabled[next]) return next;
  }
  return index;
}

/** The vocabulary a region's group name comes from. */
export function vocabularyOf(region: Pick<Region, 'kind' | 'atlas'>): Vocabulary {
  if (region.kind === 'structure' || region.kind === 'tissue-region') return 'system';
  return region.atlas === 'hcp-mmp' || region.atlas === 'schaefer' ? 'network' : 'lobe';
}

/** Group names that two vocabularies use at once, such as a Limbic lobe beside the Limbic system. */
export function sharedGroupNames(groups: readonly NamedGroup[]): Set<string> {
  const vocabularies = new Map<string, Set<Vocabulary>>();
  for (const group of groups) {
    const vocabulary = vocabularyOf(group.rows[0].region);
    vocabularies.set(group.name, (vocabularies.get(group.name) ?? new Set()).add(vocabulary));
  }
  return new Set([...vocabularies].filter(([, used]) => used.size > 1).map(([name]) => name));
}

/** A shared name says which vocabulary it is from; any other name is shown as the atlas gives it. */
export function groupDisplayName(
  name: string,
  region: Pick<Region, 'kind' | 'atlas'>,
  shared: ReadonlySet<string>,
  lang: Language,
): string {
  return shared.has(name) ? t(lang, 'navigator').groupIn[vocabularyOf(region)](name) : name;
}

/** The stage key's lobes, named as the tree beside it names their groups (a Limbic lobe beside the Limbic system). */
export function lobeKeyRows<R extends { label: string }>(
  rows: readonly R[],
  atlas: string,
  groups: readonly NamedGroup[],
  lang: Language,
): R[] {
  const shared = sharedGroupNames(groups);
  return rows.map((row) => ({
    ...row,
    label: groupDisplayName(row.label, { kind: 'cortex', atlas }, shared, lang),
  }));
}

/** Groups with their shown names, alphabetical by that name within each family, families kept in order. */
export function labelledGroups<G extends NamedGroup>(
  groups: readonly G[],
  lang: Language,
): { group: G; label: string }[] {
  const shared = sharedGroupNames(groups);
  const families = [...new Set(groups.map((group) => group.kind))];
  return groups
    .map((group) => ({
      group,
      label: groupDisplayName(group.name, group.rows[0].region, shared, lang),
    }))
    .sort(
      (a, b) =>
        families.indexOf(a.group.kind) - families.indexOf(b.group.kind) ||
        a.label.localeCompare(b.label, lang),
    );
}

/** The tree group that holds a region, named as the tree names it; null when the tree does not list it. */
export function regionGroup(
  groups: readonly TreeGroup[],
  id: string,
  lang: Language,
): { key: string; label: string } | null {
  const found = labelledGroups(groups, lang).find(({ group }) =>
    group.rows.some((row) => row.region.id === id),
  );
  return found ? { key: found.group.key, label: found.label } : null;
}

/**
 * Matches another surface atlas draws, under that atlas (in manifest order), so a switch offered for
 * them is one that shows them.
 */
export function matchesElsewhere<R extends { region: Region }, A extends { id: string }>(
  rows: readonly R[],
  atlases: readonly A[],
  current: string,
): { atlas: A; rows: R[] }[] {
  const others = atlases.filter((atlas) => atlas.id !== current);
  const homes = rows.map((row) => {
    const home = others.find((atlas) => row.region.atlas === atlas.id);
    if (!home) throw new Error(`No other atlas draws ${row.region.id}`);
    return home;
  });
  return others
    .map((atlas) => ({ atlas, rows: rows.filter((_, index) => homes[index] === atlas) }))
    .filter((group) => group.rows.length);
}

interface StatedRow {
  visible: boolean;
  reason: string | null;
}

/** The display settings hiding rows of each section (kind → reasons, in the order met), said once on its caption. */
export function sectionReasons(
  groups: readonly { kind: string; rows: readonly StatedRow[] }[],
): Map<string, string[]> {
  const said = new Map<string, string[]>();
  for (const group of groups) {
    for (const { visible, reason } of group.rows) {
      if (visible || reason === null || !SETTING_REASONS.has(reason)) continue;
      const reasons = said.get(group.kind) ?? [];
      if (!reasons.includes(reason)) said.set(group.kind, [...reasons, reason]);
    }
  }
  return said;
}

/**
 * Why a row is not on screen, as the tree and the search results print it (navigator.js:356-358):
 * a region of another detail set names that set, one of a colouring's map that colouring, the
 * hemisphere setting the side it hides; a reason with no sentence of its own says the fallback.
 */
export function reasonText(reason: string, region: Region | undefined, lang: Language): string {
  const reasons = t(lang, 'reasons');
  // Gyral white matter is on every surface atlas's cut: what hides it replaces their labels.
  const own = region && cutAtlasesOf(region).includes(region.atlas);
  if (reason === 'other-detail') {
    return own ? reasons.inDetailSet(atlasSwitchLabel(region.atlas!, lang)) : reasons[reason];
  }
  if (reason === 'other-colour') {
    return own
      ? reasons.underColour(t(lang, 'display').surfaceColors[colourShowing(region)])
      : reasons[reason];
  }
  if (reason === 'hemisphere') {
    const side = region!.hemisphere;
    if (side === 'midline') throw new Error('The hemisphere setting never hides a midline region.');
    return reasons.hemisphere[side];
  }
  const text = (reasons as Record<string, unknown>)[reason];
  return typeof text === 'string' ? text : reasons.fallback;
}

/**
 * Whether a hidden tree row says why on the row itself. A setting's reason is on the section
 * caption and a removed part's struck eye says it, so only a reason of the row's own is printed.
 */
export function rowStatesReason(row: StatedRow): boolean {
  return !row.visible && row.reason !== 'removed' && !SETTING_REASONS.has(row.reason);
}

/**
 * A group's rows by structure, in the order each name is first met: the sides of one name share a
 * tree row. A name that one side repeats keeps a row per region, since two keys of one side could
 * not be told apart.
 */
export function structureRows<
  R extends { region: Pick<Region, 'hemisphere'>; label: Pick<RegionLabel, 'name'> },
>(rows: readonly R[], keyOf: (row: R) => string = (row) => row.label.name): R[][] {
  const named = new Map<string, R[]>();
  for (const row of rows) named.set(keyOf(row), [...(named.get(keyOf(row)) ?? []), row]);
  return [...named.values()].flatMap((sides) =>
    new Set(sides.map((row) => row.region.hemisphere)).size === sides.length
      ? [sides]
      : sides.map((row) => [row]),
  );
}

const SIDE_ORDER: readonly string[] = ['left', 'right', 'midline'];

type SearchRow = { region: Region; label: Pick<RegionLabel, 'name'>; reason: string | null };

/**
 * A search's rows by structure, in the order each ranks first: the sides of one name in one atlas
 * share a result, as they share a tree row, left before right before midline.
 */
export function searchStructures<R extends SearchRow>(rows: readonly R[]): R[][] {
  const key = (row: R) => [row.region.atlas, row.region.kind, row.label.name].join('\u0000');
  return structureRows(rows, key).map((sides) =>
    sides.toSorted(
      (a, b) => SIDE_ORDER.indexOf(a.region.hemisphere) - SIDE_ORDER.indexOf(b.region.hemisphere),
    ),
  );
}

/**
 * The search's structures as the list sets them out (2026-11-20 review): what the shown structure set
 * and atlas hold first, then each other structure set under its own heading, in the order first met,
 * so a namesake there never pushes down a name on screen. `set` is the atlas a set's results come
 * from, '' for regions another structure set puts on the cut, and null for the shown ones.
 */
export function searchSections<R extends SearchRow>(
  rows: readonly R[],
): { set: string | null; structures: R[][] }[] {
  const sets = new Map<string | null, R[]>([[null, []]]);
  for (const row of rows) {
    const own = cutAtlasesOf(row.region).includes(row.region.atlas);
    const set = row.reason !== 'other-detail' ? null : own ? row.region.atlas! : '';
    sets.set(set, [...(sets.get(set) ?? []), row]);
  }
  return [...sets]
    .map(([set, part]) => ({ set, structures: searchStructures(part) }))
    .filter(({ structures }) => structures.length);
}

/**
 * A group's own rows, then each family it holds beside them under the family's name, in the order
 * met. A family is set apart only where its group also lists structures of its own, as the Harvard
 * arousal nuclei are under Brainstem; a group that is all families (the cord) stays one list. Each
 * part is grouped by structure on its own, so a nucleus never shares a row with a namesake outside it.
 */
export function familyParts<R extends { label: Pick<RegionLabel, 'subgroup'> }>(
  rows: readonly R[],
): { family: string | null; rows: R[] }[] {
  const own = rows.filter((row) => !row.label.subgroup);
  if (!own.length) return [{ family: null, rows: [...rows] }];
  const families = new Map<string, R[]>();
  for (const row of rows) {
    const family = row.label.subgroup;
    if (family) families.set(family, [...(families.get(family) ?? []), row]);
  }
  return [
    { family: null, rows: own },
    ...[...families].map(([family, part]) => ({ family, rows: part })),
  ];
}

/** Shown, hidden, or partly hidden: a group eye stays in view while anything under it is hidden. */
export function visibilityStateOf(
  ids: readonly string[],
  hiddenRegions: ReadonlySet<string>,
): 'shown' | 'hidden' | 'partial' {
  const hiddenCount = ids.filter((id) => hiddenRegions.has(id)).length;
  if (hiddenCount === ids.length && ids.length) return 'hidden';
  return hiddenCount ? 'partial' : 'shown';
}

/** Accent-, case-, diacritic- and apostrophe-blind form of a name, as search compares it. */
const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[‘’]/g, "'")
    .toLowerCase();

/** A run of a name, and whether the search query matched it. */
export interface MatchSegment {
  text: string;
  match: boolean;
}

/**
 * A name split around the first accent- and case-insensitive occurrence of the query. The
 * match is found in the folded text and mapped back to the original by code point, so a
 * composed or decomposed name or query marks the same span.
 */
export function matchSegments(text: string, query: string): MatchSegment[] {
  if (!query) return [{ text, match: false }];
  // offsets[i] is where the code point that produced folded code unit i starts in `text`.
  let folded = '';
  const offsets: number[] = [];
  let at = 0;
  for (const point of text) {
    const part = fold(point);
    folded += part;
    for (let unit = 0; unit < part.length; unit += 1) offsets.push(at);
    at += point.length;
  }
  offsets.push(text.length);
  const needle = fold(query);
  const index = folded.indexOf(needle);
  if (index === -1 || !needle) return [{ text, match: false }];
  const start = offsets[index];
  let end = index + needle.length;
  // A match that ends inside one code point's folded form takes the whole code point.
  while (end < folded.length && offsets[end] === offsets[end - 1]) end += 1;
  return [
    { text: text.slice(0, start), match: false },
    { text: text.slice(start, offsets[end]), match: true },
    { text: text.slice(offsets[end]), match: false },
  ].filter((segment) => segment.text);
}

/**
 * The code or alias that explains why a row matched when its name does not contain the query;
 * the code first, then the first alias that contains it. Null when the name itself matches.
 */
export function matchedAlias(
  label: Pick<RegionLabel, 'name' | 'code' | 'aliases'>,
  query: string,
): string | null {
  const folded = fold(query);
  if (fold(label.name).includes(folded)) return null;
  if (label.code && fold(label.code).includes(folded)) return label.code;
  return label.aliases.find((alias) => fold(alias).includes(folded)) ?? null;
}
