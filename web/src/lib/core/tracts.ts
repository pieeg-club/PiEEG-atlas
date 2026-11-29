import type { Language, TractBundle as LoadedBundle } from '../types/index.ts';
import { TRACT_CLASSES } from './diffusion/catalogs.ts';
import type { TractBundle, TractClass } from './diffusion/catalogs.ts';
import { decimal, percent, withUnit } from './format.ts';

/** The length filter's range in millimetres; `max` is the legacy slider's (native-ui.js:55). */
export const MINIMUM_LENGTH = { min: 1, max: 250, step: 1 } as const;

const SIDES: readonly string[] = ['left', 'right'];

export interface TractRow {
  key: string;
  sided: boolean;
  fibreClass: TractClass;
  members: { bundle: TractBundle; part: string }[];
}

/**
 * One row per tract: a bundle's left and right files pair up, numbered segments share a row, and a
 * bundle whose id names neither (`mcp`) is a tract of its own, named without a qualifier.
 */
export function tractRows(bundles: readonly TractBundle[]): TractRow[] {
  const rows = new Map<string, TractRow>();
  for (const bundle of bundles) {
    const match = bundle.id.match(/^(.+)-(left|right|\d+)$/);
    const [key, part] = match ? [match[1]!, match[2]!] : [bundle.id, ''];
    if (!part && Object.values(bundle.name).some((name) => name.includes(' · '))) {
      throw new Error(`Tract bundle ${bundle.id} names neither a side nor a segment.`);
    }
    if (!TRACT_CLASSES.includes(bundle.class)) {
      throw new Error(`Tract bundle ${bundle.id} has no known fibre class.`);
    }
    let row = rows.get(key);
    if (!row) {
      row = { key, sided: SIDES.includes(part), fibreClass: bundle.class, members: [] };
      rows.set(key, row);
    } else if (!part || !row.members[0]!.part) {
      throw new Error(`Tract ${key} is one bundle and shares its row.`);
    }
    if (row.sided !== SIDES.includes(part)) {
      throw new Error(`Tract ${key} mixes sides and segments.`);
    }
    if (row.fibreClass !== bundle.class) {
      throw new Error(`Tract ${key} mixes fibre classes.`);
    }
    row.members.push({ bundle, part });
  }
  for (const row of rows.values()) {
    if (row.sided) row.members.sort((a, b) => SIDES.indexOf(a.part) - SIDES.indexOf(b.part));
  }
  return [...rows.values()];
}

/** The rows of each fibre class, in list order; a class without rows is left out. */
export function tractGroups(rows: readonly TractRow[]) {
  return TRACT_CLASSES.map((fibreClass) => ({
    fibreClass,
    rows: rows.filter((row) => row.fibreClass === fibreClass),
  })).filter((group) => group.rows.length > 0);
}

/** A row of one numbered bundle is a whole tract: its key is "Whole", not its number. */
export const isWhole = (row: TractRow) => !row.sided && row.members.length === 1;

/**
 * What the members' names share: the tract before " · side" (or " · whole"), or before the
 * segment number; a tract of one bundle without a side or segment is that bundle's name.
 */
export function tractRowName(row: TractRow, lang: Language): string {
  const stems = row.members.map(({ bundle, part }) => {
    const name = bundle.name[lang];
    if (!part) return name;
    const cut = name.lastIndexOf(' · ');
    if (cut < 0) throw new Error(`Tract name "${name}" has no qualifier.`);
    return row.sided || isWhole(row) ? name.slice(0, cut) : name.replace(/\s*\d+$/, '');
  });
  if (new Set(stems).size !== 1) {
    throw new Error(`Tract ${row.key} members disagree on a name: ${stems.join(' / ')}`);
  }
  return stems[0]!;
}

/** A bundle's full name, with a segment's anatomical part: "… segment 7 · splenium". */
export function bundleName(bundle: TractBundle, lang: Language): string {
  return bundle.segment ? `${bundle.name[lang]} · ${bundle.segment[lang]}` : bundle.name[lang];
}

/** Lower case with the accents and apostrophes folded, so "arque" finds "Arqué". */
export function foldForSearch(text: string, lang: Language): string {
  return text.toLocaleLowerCase(lang).normalize('NFD').replace(/\p{M}/gu, '').replace(/[‘’]/g, "'");
}

/** The text a query is matched against: the row's name and every member's name. */
export function tractSearchText(row: TractRow, lang: Language): string {
  return foldForSearch(
    [tractRowName(row, lang), ...row.members.map(({ bundle }) => bundleName(bundle, lang))].join(
      ' ',
    ),
    lang,
  );
}

/** The rows a search keeps: those whose names hold the query, accents and case folded. */
export function tractsMatching(
  rows: readonly TractRow[],
  query: string,
  lang: Language,
): TractRow[] {
  const needle = foldForSearch(query.trim(), lang);
  return rows.filter((row) => tractSearchText(row, lang).includes(needle));
}

/** Mean with its range, as a paper writes it, in the reader's notation (decimal comma in French). */
export function lengthSummary(
  { mean, min, max }: Pick<LoadedBundle, 'mean' | 'min' | 'max'>,
  text: { mean: string; range: string },
  lang: Language,
): string {
  const mm = (value: number | null) => decimal(value, 1, lang);
  return `${text.mean} ${withUnit(mm(mean), 'mm', lang)} (${text.range} ${mm(min)}–${mm(max)})`;
}

/** The closed settings disclosure still says what it holds: opacity, then the length filter. */
export function settingsReadout(opacity: number, minimum: number, lang: Language): string {
  return `${percent(opacity, lang)} · ≥${withUnit(decimal(minimum, 0, lang), 'mm', lang)}`;
}

export const LENGTHS_CSV_FILENAME = 'planum-streamline-lengths.csv';
export const LENGTHS_CSV_TYPE = 'text/csv;charset=utf-8';

/**
 * The lengths of the bundles loaded so far, one CSV row each (the native viewer's `snapshot()`), in
 * English whatever the interface language. A hidden bundle counts as zero shown, with blank metrics.
 */
export function buildLengthsCsv(bundles: readonly LoadedBundle[], minimum: number): string {
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const rows = [
    'bundle,total_streamlines,enabled_streamlines,minimum_length_mm,mean_length_mm,min_length_mm,max_length_mm',
  ];
  for (const bundle of bundles) {
    // A leading = + - @ would be run as a formula by a spreadsheet.
    const name = /^[=+\-@]/.test(bundle.name) ? `'${bundle.name}` : bundle.name;
    const shown = bundle.visible ? bundle.shown : 0;
    rows.push(
      [
        quote(name),
        bundle.total,
        shown,
        minimum,
        ...[bundle.mean, bundle.min, bundle.max].map((value) => (shown ? value : '')),
      ].join(','),
    );
  }
  return `${rows.join('\n')}\n`;
}
