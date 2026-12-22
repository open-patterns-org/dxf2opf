import type { SizeSnapshot, Contour } from '@open-patterns/opf';
import { validate } from '@open-patterns/opf/validate';
import { block, file, polyline, text } from '../scripts/dxf-writer.mjs';
import { convertDxf, type ConvertOptions, type ConvertResult } from '../src/index.js';

export type Pt = [number, number];
type Groups = ReturnType<typeof text>;

/** Counter-clockwise, 100 wide. */
export const SQUARE: Pt[] = [
  [0, 0],
  [100, 0],
  [100, 100],
  [0, 100],
];

export const METADATA = [
  'Style Name: TEST',
  'Author: Vendor',
  'Product: Tool',
  'Version: 1.2',
  'Creation Date: 01-02-2026',
  'Creation Time: 9:30',
  'Sample Size: M',
  'Units: METRIC',
];

/** The block of a piece, with a square boundary unless `content` replaces it. */
export function piece(name: string, size: string, content: Groups = [], boundary: Groups = square()): Groups {
  return block(`${name}_${size}`, [
    ...text(1, `Piece Name: ${name}`),
    ...text(1, `Size: ${size}`),
    ...boundary,
    ...content,
  ]);
}

export const square = (): Groups => polyline(1, SQUARE, { closed: true });

export function style(blocks: Groups[], metadata = METADATA, entities: Groups = []): string {
  return file(blocks.flat(), [...metadata.flatMap((m) => text(1, m)), ...entities]);
}

/** Converts and checks that the result conforms to the specification, whatever the input was. */
export function convert(input: string | Uint8Array, options?: ConvertOptions): ConvertResult {
  const result = convertDxf(input, options);
  const { errors } = validate(JSON.parse(JSON.stringify(result.document)));
  if (errors.length) throw new Error(errors.join('\n'));
  return result;
}

/** Coordinates along a contour. */
export function points(snapshot: SizeSnapshot, contour: Contour): Pt[] {
  return [contour.start, ...contour.segments.flatMap((s) => (s.type === 'lines' ? s.to : [s.to]))].map((i) =>
    at(snapshot, i),
  );
}

export const at = (s: SizeSnapshot, i: number): Pt => [s.vertices[2 * i], s.vertices[2 * i + 1]];

export const codes = (r: ConvertResult): string[] => r.diagnostics.map((d) => d.code);
