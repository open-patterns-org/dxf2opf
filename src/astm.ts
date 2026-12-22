/**
 * The ASTM D6673 / AAMA-292 conventions: what the numbered layers mean and how texts carry
 * `Key: value` metadata (SPEC.md, Appendix B).
 */
import type { Notch, QualityValidation, SizeSnapshot } from '@open-patterns/opf';
import type { Entity, TextEntity } from './dxf.js';

/** Snapshot properties that are arrays of contours. */
export type ContoursProperty =
  'internalLines' | 'internalCutouts' | 'sewLines' | 'stripeReferences' | 'plaidReferences' | 'gradeReferences';

export type LayerRole =
  | { kind: 'boundary'; property: 'boundary' }
  | { kind: 'contours'; property: ContoursProperty }
  | { kind: 'line'; property: 'grainLine' | 'mirrorLine' }
  | { kind: 'points'; property: 'turnPoints' | 'curvePoints' | 'drillHoles' }
  | { kind: 'notches'; property: 'notches'; type: Notch['type'] }
  | { kind: 'validation'; property: 'qualityValidation'; of: keyof QualityValidation }
  | { kind: 'annotations'; property: 'annotations' };

export const LAYERS: ReadonlyMap<number, LayerRole> = new Map<number, LayerRole>([
  [1, { kind: 'boundary', property: 'boundary' }],
  [2, { kind: 'points', property: 'turnPoints' }],
  [3, { kind: 'points', property: 'curvePoints' }],
  [4, { kind: 'notches', property: 'notches', type: 'v-slit' }],
  [5, { kind: 'contours', property: 'gradeReferences' }],
  [6, { kind: 'line', property: 'mirrorLine' }],
  [7, { kind: 'line', property: 'grainLine' }],
  [8, { kind: 'contours', property: 'internalLines' }],
  [9, { kind: 'contours', property: 'stripeReferences' }],
  [10, { kind: 'contours', property: 'plaidReferences' }],
  [11, { kind: 'contours', property: 'internalCutouts' }],
  [13, { kind: 'points', property: 'drillHoles' }],
  [14, { kind: 'contours', property: 'sewLines' }],
  [15, { kind: 'annotations', property: 'annotations' }],
  [80, { kind: 'notches', property: 'notches', type: 't' }],
  [81, { kind: 'notches', property: 'notches', type: 'castle' }],
  [82, { kind: 'notches', property: 'notches', type: 'check' }],
  [83, { kind: 'notches', property: 'notches', type: 'u' }],
  [84, { kind: 'validation', property: 'qualityValidation', of: 'boundary' }],
  [85, { kind: 'validation', property: 'qualityValidation', of: 'internalLines' }],
  [86, { kind: 'validation', property: 'qualityValidation', of: 'internalCutouts' }],
  [87, { kind: 'validation', property: 'qualityValidation', of: 'sewLines' }],
] satisfies Array<[number, LayerRole & { property: keyof SizeSnapshot }]>);

export const BOUNDARY_LAYER = 1;

/** The number of a layer; NaN for layers with other names. */
export const layerNumber = (entity: Entity): number => (/^\d+$/.test(entity.layer) ? Number(entity.layer) : NaN);

/** Splits a `Key: value` text. Keys are compared in lower case. */
export function keyValue(text: string): { key: string; value: string } | undefined {
  const colon = text.indexOf(':');
  if (colon === -1) return undefined;
  return { key: text.slice(0, colon).trim().toLowerCase(), value: text.slice(colon + 1).trim() };
}

/** The first non-empty value of a key, looking at the boundary layer first. */
export function findValue(entities: Entity[], key: string): string | undefined {
  const texts = entities.filter((e): e is TextEntity => e.kind === 'text');
  const onBoundary = (e: TextEntity): boolean => layerNumber(e) === BOUNDARY_LAYER;
  for (const entity of [...texts.filter(onBoundary), ...texts.filter((e) => !onBoundary(e))]) {
    const kv = keyValue(entity.text);
    if (kv?.key === key && kv.value !== '') return kv.value;
  }
  return undefined;
}

const LETTER_SIZE = /^(\d*)(X*)(S|M|L)$/i;

/** Position of a letter size on a scale where M is 0: XS is -2, 2XL is 3. */
function letterRank(size: string): number | undefined {
  const m = LETTER_SIZE.exec(size);
  if (!m) return undefined;
  const base = { S: -1, M: 0, L: 1 }[m[3].toUpperCase() as 'S' | 'M' | 'L'];
  return base * (1 + (m[1] ? Number(m[1]) : m[2].length));
}

const collator = new Intl.Collator('en', { numeric: true });

/**
 * Orders a size run (SPEC.md §4.4): numerically when every size is a number, from small to large
 * when every size is a letter size, else alphabetically with numbers in numeric order.
 */
export function sortSizes(sizes: Iterable<string>): string[] {
  const run = [...sizes];
  const rank = run.every((s) => s !== '' && Number.isFinite(Number(s)))
    ? Number
    : run.every((s) => letterRank(s) !== undefined)
      ? (s: string) => letterRank(s)!
      : () => 0;
  return run.sort((a, b) => rank(a) - rank(b) || collator.compare(a, b));
}
