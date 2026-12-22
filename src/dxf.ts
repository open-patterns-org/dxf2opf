/**
 * A reader for the part of DXF that pattern files use: blocks and entities made of TEXT, POINT,
 * LINE, POLYLINE, LWPOLYLINE and INSERT. It knows nothing about patterns; the meaning of layers
 * and texts is in astm.ts.
 *
 * A DXF file is a list of groups. Each group is two lines: a numeric code and a value. Code 0
 * starts a new object, and the codes after it are the object's fields.
 */

export interface Point {
  x: number;
  y: number;
}

export interface TextEntity {
  kind: 'text';
  layer: string;
  text: string;
  position: Point;
  height?: number;
  rotation?: number;
}

export interface PointEntity {
  kind: 'point';
  layer: string;
  position: Point;
}

/** A LINE, POLYLINE or LWPOLYLINE. */
export interface PathEntity {
  kind: 'path';
  layer: string;
  points: Point[];
  /** The polyline has the closed flag. */
  closed: boolean;
  /** At least one segment is an arc. */
  bulged: boolean;
}

export interface InsertEntity {
  kind: 'insert';
  layer: string;
  block: string;
  position: Point;
  /** False when the block is scaled, mirrored or rotated where it is placed. */
  upright: boolean;
}

/** An entity of a type this reader does not interpret. */
export interface OtherEntity {
  kind: 'other';
  layer: string;
  type: string;
}

export type Entity = TextEntity | PointEntity | PathEntity | InsertEntity | OtherEntity;

export interface Block {
  name: string;
  /** The point of the block that goes to the position of its INSERT. */
  base: Point;
  entities: Entity[];
}

export interface DxfFile {
  blocks: Block[];
  entities: Entity[];
  /** False when the file stops before its EOF marker. */
  complete: boolean;
}

/** The input is not a DXF file that can be read. */
export class DxfError extends Error {
  override name = 'DxfError';
}

/** The fields of one DXF object, in file order. */
interface Record {
  type: string;
  fields: Array<[code: number, value: string]>;
  line: number;
}

const BINARY_SENTINEL = 'AutoCAD Binary DXF';

/** Code pages of $DWGCODEPAGE whose TextDecoder label is not `windows-<number>`. */
const CODE_PAGES: { [page: string]: string } = { 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5' };

/**
 * The characters of the bytes 80 to 9F in Windows-1252, such as € and ’. Node 20 and 22 decode them
 * as control characters.
 */
const BYTES_80_TO_9F = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ';

function decodeWindows1252(bytes: Uint8Array): string {
  const text = new TextDecoder('windows-1252').decode(bytes);
  return text.replace(/[\x80-\x9f]/g, (c) => BYTES_80_TO_9F[c.charCodeAt(0) - 0x80]);
}

/** Decodes a file: UTF-8 when it is valid UTF-8, else the code page the file declares, else Windows-1252. */
export function decodeDxf(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const latin = decodeWindows1252(bytes);
    const page = /\$DWGCODEPAGE\s+3\s+ANSI_(\d+)/i.exec(latin)?.[1];
    if (!page || page === '1252') return latin;
    try {
      return new TextDecoder(CODE_PAGES[page] ?? `windows-${page}`).decode(bytes);
    } catch {
      return latin; // a code page the runtime does not know
    }
  }
}

function* records(text: string): Generator<Record> {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  let current: Record | undefined;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const codeText = lines[i].trim();
    if (!/^-?\d+$/.test(codeText)) {
      if (lines.slice(i).every((l) => l.trim() === '')) break;
      throw new DxfError(`Not a DXF file: line ${i + 1} should be a group code, found "${codeText.slice(0, 40)}"`);
    }
    const code = Number(codeText);
    const value = lines[i + 1].trim();
    if (code === 0) {
      if (current) yield current;
      current = { type: value.toUpperCase(), fields: [], line: i + 1 };
    } else if (code !== 999) {
      current?.fields.push([code, value]); // 999 is a comment
    }
  }
  if (current) yield current;
}

const field = (r: Record, code: number): string | undefined => r.fields.find(([c]) => c === code)?.[1];

function toNumber(r: Record, value: string): number {
  const n = value === '' ? NaN : Number(value);
  if (!Number.isFinite(n)) throw new DxfError(`Invalid number "${value}" in the ${r.type} at line ${r.line}`);
  return n;
}

function numberField(r: Record, code: number): number | undefined {
  const value = field(r, code);
  return value === undefined ? undefined : toNumber(r, value);
}

function pointField(r: Record, codeX: number): Point {
  const x = numberField(r, codeX);
  const y = numberField(r, codeX + 10);
  if (x === undefined || y === undefined) {
    throw new DxfError(`Missing coordinates in the ${r.type} at line ${r.line}`);
  }
  return { x, y };
}

/** The point of a BLOCK or INSERT, which is the origin when it is left out. */
const offsetField = (r: Record): Point => ({ x: numberField(r, 10) ?? 0, y: numberField(r, 20) ?? 0 });

/** Old DXF versions write characters outside the code page as `\U+XXXX`. */
const unescapeText = (s: string): string =>
  s.replace(/\\U\+([0-9A-F]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

function toEntity(r: Record): Entity {
  const layer = field(r, 8) ?? '';
  switch (r.type) {
    case 'TEXT': {
      const entity: TextEntity = {
        kind: 'text',
        layer,
        text: unescapeText(field(r, 1) ?? ''),
        position: pointField(r, 10),
      };
      const height = numberField(r, 40);
      const rotation = numberField(r, 50);
      if (height !== undefined) entity.height = height;
      if (rotation !== undefined) entity.rotation = rotation;
      return entity;
    }
    case 'POINT':
      return { kind: 'point', layer, position: pointField(r, 10) };
    case 'LINE':
      return { kind: 'path', layer, points: [pointField(r, 10), pointField(r, 11)], closed: false, bulged: false };
    case 'POLYLINE': // its points follow as VERTEX records
      return { kind: 'path', layer, points: [], closed: isClosed(r), bulged: false };
    case 'LWPOLYLINE': {
      const xs = r.fields.filter(([c]) => c === 10).map(([, v]) => toNumber(r, v));
      const ys = r.fields.filter(([c]) => c === 20).map(([, v]) => toNumber(r, v));
      if (xs.length !== ys.length) throw new DxfError(`Missing coordinates in the LWPOLYLINE at line ${r.line}`);
      return {
        kind: 'path',
        layer,
        points: xs.map((x, i) => ({ x, y: ys[i] })),
        closed: isClosed(r),
        bulged: isBulged(r),
      };
    }
    case 'INSERT': {
      const scales = [41, 42].map((c) => numberField(r, c) ?? 1);
      const upright = scales.every((s) => s === 1) && (numberField(r, 50) ?? 0) % 360 === 0;
      return { kind: 'insert', layer, block: field(r, 2) ?? '', position: offsetField(r), upright };
    }
    default:
      return { kind: 'other', layer, type: r.type };
  }
}

const isClosed = (r: Record): boolean => ((numberField(r, 70) ?? 0) & 1) === 1;
const isBulged = (r: Record): boolean => r.fields.some(([c, v]) => c === 42 && Number(v) !== 0);

/** Reads the text of an ASCII DXF file. Throws {@link DxfError} when it is not one. */
export function readDxf(text: string): DxfFile {
  if (text.startsWith(BINARY_SENTINEL)) {
    throw new DxfError('This is a binary DXF file; export the pattern as ASCII DXF');
  }
  const file: DxfFile = { blocks: [], entities: [], complete: false };
  let section: string | undefined;
  let sections = 0;
  let block: Block | undefined;
  let polyline: PathEntity | undefined;

  for (const r of records(text)) {
    if (r.type === 'VERTEX' && polyline) {
      polyline.points.push(pointField(r, 10));
      if (isBulged(r)) polyline.bulged = true;
      continue;
    }
    polyline = undefined;

    if (r.type === 'SECTION') {
      section = field(r, 2)?.toUpperCase();
      sections++;
    } else if (r.type === 'ENDSEC') {
      section = undefined;
      block = undefined;
    } else if (r.type === 'EOF') {
      file.complete = true;
      break;
    } else if (r.type === 'SEQEND') {
      continue;
    } else if (section === 'BLOCKS' && r.type === 'BLOCK') {
      block = { name: field(r, 2) ?? '', base: offsetField(r), entities: [] };
      file.blocks.push(block);
    } else if (section === 'BLOCKS' && r.type === 'ENDBLK') {
      block = undefined;
    } else {
      const target = section === 'ENTITIES' ? file.entities : block?.entities;
      if (!target) continue; // tables, objects and other sections
      const entity = toEntity(r);
      target.push(entity);
      if (r.type === 'POLYLINE') polyline = entity as PathEntity;
    }
  }
  if (sections === 0) throw new DxfError('Not a DXF file: it has no sections');
  return file;
}
