import { OPF_VERSION, type Asset, type OpfDocument, type Piece, type SizeSnapshot } from '@open-patterns/opf';
import { BOUNDARY_LAYER, findValue, layerNumber, sortSizes, type ContoursProperty } from './astm.js';
import type { Diagnostic, Report } from './diagnostics.js';
import { decodeDxf, readDxf, type Block, type Entity } from './dxf.js';
import { buildSnapshot, doubleArea, polygonIndices, toContour } from './snapshot.js';

export interface ConvertOptions {
  /** Unit of the coordinates, in place of what the file states. It does not convert them; see `scale`. */
  unit?: Asset['unit'];
  /**
   * Factor for all coordinates, for files whose numbers are not in the unit they state, such as
   * centimetres labelled METRIC (`scale: 10`). Default 1.
   */
  scale?: number;
  /** Base size, in place of what the file states. */
  baseSize?: string;
}

export interface ConvertResult {
  /** The converted pattern, in the OPF version of `document.version`. */
  document: OpfDocument;
  /** What was left out, assumed or repaired. Empty for a clean file. */
  diagnostics: Diagnostic[];
}

/** Largest gap that still connects two boundary fragments: 0.05 mm, or about the same in inches. */
const TOLERANCE = { mm: 0.05, inch: 0.002 };

/** Name of the size of a style that has one size and does not name it. */
const UNNAMED_SIZE = 'ONE SIZE';

/**
 * Converts an ASTM D6673 / AAMA-292 DXF pattern to an OPF document.
 *
 * @param input The DXF file as bytes, which are decoded as the file declares, or as text.
 * @throws {DxfError} when the input is not an ASCII DXF file.
 */
export function convertDxf(input: string | Uint8Array, options: ConvertOptions = {}): ConvertResult {
  const { scale = 1 } = options;
  if (!(Number.isFinite(scale) && scale > 0)) throw new RangeError(`scale must be a positive number, not ${scale}`);

  const dxf = readDxf(typeof input === 'string' ? input : decodeDxf(input));
  const diagnostics: Diagnostic[] = [];
  const reportFor =
    (about: Pick<Diagnostic, 'piece' | 'size'>): Report =>
    (severity, code, message) => {
      const same = (d: Diagnostic): boolean =>
        d.code === code && d.message === message && d.piece === about.piece && d.size === about.size;
      if (!diagnostics.some(same)) diagnostics.push({ severity, code, message, ...about });
    };
  const report = reportFor({});

  if (!dxf.complete) report('warning', 'truncated-file', 'The file has no EOF marker; it may be cut off');

  const asset = readAsset(dxf.entities, options.unit, report);
  const styleName = findValue(dxf.entities, 'style name') ?? '';
  if (styleName === '') report('warning', 'missing-style-name', 'The file has no style name');
  const statedBaseSize = options.baseSize ?? findValue(dxf.entities, 'sample size');

  const inserts = new Map(dxf.entities.flatMap((e) => (e.kind === 'insert' ? [[e.block, e] as const] : [])));
  const groups = new Map<string, Array<Map<string, SizeSnapshot>>>();

  for (const block of dxf.blocks) {
    const label = identify(block, statedBaseSize);
    if (!label) {
      const visible = block.entities.length > 0 && !block.name.startsWith('*');
      if (visible) report('warning', 'skipped-block', `Block "${block.name}" is not a pattern piece; left out`);
      continue;
    }
    const { name, size } = label;
    const reportPiece = reportFor({ piece: name, size });
    if (label.nameAssumed) {
      reportPiece('warning', 'missing-piece-name', `Block "${block.name}" has no piece name; named after the block`);
    }
    if (label.sizeAssumed) {
      reportPiece('warning', 'missing-size', `Block "${block.name}" has no size; "${size}" is assumed`);
    }
    const insert = inserts.get(block.name);
    if (insert && !insert.upright) {
      reportPiece('warning', 'placement-ignored', 'Placed scaled, mirrored or rotated; converted as drawn');
    } else if (insert && (insert.position.x !== block.base.x || insert.position.y !== block.base.y)) {
      reportPiece('info', 'placement-ignored', 'Placed at another position; converted where it was drawn');
    }

    const lifted = new Map([
      ['piece name', name],
      ['size', size],
    ]);
    const snapshot = buildSnapshot(block.entities, { scale, tolerance: TOLERANCE[asset.unit], lifted }, reportPiece);
    if (!snapshot) {
      reportPiece('warning', 'skipped-block', `Block "${block.name}" has no boundary (layer 1); left out`);
      continue;
    }

    // Blocks that repeat a name and size are different pieces with one name, such as two linings.
    let pieces = groups.get(name);
    if (!pieces) groups.set(name, (pieces = []));
    let sizes = pieces.find((p) => !p.has(size));
    if (!sizes) pieces.push((sizes = new Map()));
    if (pieces.length > 1 && sizes !== pieces[0]) {
      reportPiece('warning', 'duplicate-piece', 'More than one block with this name and size; kept as separate pieces');
    }
    sizes.set(size, snapshot);
  }

  const pieces = [...groups].flatMap(([name, copies]) => copies.map((sizes) => ({ name, sizes })));
  const sizes = sortSizes(new Set(pieces.flatMap((p) => [...p.sizes.keys()])));
  const baseSize = statedBaseSize ?? (sizes.length === 1 ? sizes[0] : '');

  if (pieces.length === 0) {
    report('error', 'no-pieces', 'No pattern pieces found; is this an ASTM/AAMA pattern export?');
  } else if (baseSize === '') {
    report('warning', 'missing-base-size', 'The file has no sample size; set the base size yourself');
  } else if (!sizes.includes(baseSize)) {
    report('warning', 'base-size-not-in-sizes', `No piece exists in the base size "${baseSize}"`);
  }

  for (const piece of pieces) {
    const reportPiece = reportFor({ piece: piece.name });
    orient(piece.sizes, (size) => reportFor({ piece: piece.name, size }));
    checkContourCounts([...piece.sizes.values()], reportPiece);
    if (sizes.includes(baseSize) && !piece.sizes.has(baseSize)) {
      reportPiece('warning', 'base-size-not-in-sizes', `The piece does not exist in the base size "${baseSize}"`);
    }
  }

  const ids = assignIds(pieces.map((p) => p.name));
  const document: OpfDocument = {
    version: OPF_VERSION,
    asset,
    style: { name: styleName, baseSize },
    sizes,
    pieces: pieces.map((p, i): Piece => ({
      id: ids[i],
      name: p.name,
      sizes: Object.fromEntries(sizes.filter((s) => p.sizes.has(s)).map((s) => [s, p.sizes.get(s)!])),
    })),
  };
  return { document, diagnostics };
}

function readAsset(entities: Entity[], unit: Asset['unit'] | undefined, report: Report): Asset {
  const value = (key: string): string => findValue(entities, key) ?? '';
  let vendor = value('author');
  let tool = value('product');
  let version = value('version');
  if (tool === '' && vendor.includes(';')) {
    // ASTM exports of AccuMark: "Author: GERBER TECHNOLOGY ; ACCUMARK ; 10.0.1"
    const [first, second, ...others] = vendor.split(';').map((s) => s.trim());
    vendor = first;
    tool = second;
    version ||= others.join(' ; ');
  }
  return {
    authoringTool: tool,
    authoringToolVersion: version,
    authoringVendor: vendor,
    creationDate: value('creation date'),
    creationTime: value('creation time'),
    unit: unit ?? readUnit(value('units'), report),
  };
}

function readUnit(stated: string, report: Report): Asset['unit'] {
  switch (stated.toUpperCase()) {
    case 'METRIC':
      return 'mm';
    case 'ENGLISH':
      return 'inch';
    default:
      report(
        'warning',
        'unknown-units',
        stated === ''
          ? 'The file does not state its units; inches are assumed'
          : `Unknown units "${stated}"; inches are assumed`,
      );
      return 'inch';
  }
}

interface Label {
  name: string;
  size: string;
  nameAssumed: boolean;
  sizeAssumed: boolean;
}

/**
 * The piece and size of a block, from its texts. What they do not state comes from the block name,
 * which CAD systems build as `<piece>_<size>`. Undefined for blocks that are not pieces.
 */
function identify(block: Block, baseSize: string | undefined): Label | undefined {
  const name = findValue(block.entities, 'piece name');
  const size = findValue(block.entities, 'size');
  const hasBoundary = block.entities.some((e) => e.kind === 'path' && layerNumber(e) === BOUNDARY_LAYER);
  if (name === undefined && (!hasBoundary || block.name === '')) return undefined;

  const suffix = size !== undefined ? `_${size}` : '';
  const assumedName = suffix && block.name.endsWith(suffix) ? block.name.slice(0, -suffix.length) : block.name;
  const sizeInBlockName =
    name !== undefined && block.name.startsWith(`${name}_`) ? block.name.slice(name.length + 1) : undefined;
  return {
    name: name ?? (assumedName || block.name),
    size: size ?? (sizeInBlockName || baseSize || UNNAMED_SIZE),
    nameAssumed: name === undefined,
    sizeAssumed: size === undefined,
  };
}

/**
 * Makes the boundaries of a piece run counter-clockwise (SPEC.md §5.4), keeping their start.
 *
 * Broken grading can make the outline of a size cross itself. Its parts then cancel out: it encloses
 * far less of its extent than the other sizes do, and its signed area says nothing about its
 * direction. Such an outline follows the other sizes, so that the direction, and with it every
 * contour range, stays the same across the piece.
 */
function orient(sizes: Map<string, SizeSnapshot>, reportSize: (size: string) => Report): void {
  const outlines = [...sizes].map(([size, snapshot]) => {
    const indices = polygonIndices(snapshot.boundary);
    const area = doubleArea(snapshot.vertices, indices) / 2;
    return { size, snapshot, indices, area, fill: Math.abs(area) / extent(snapshot.vertices, indices) };
  });
  const pieceClockwise = outlines.reduce((sum, o) => sum + o.area, 0) < 0;
  const usualFill = Math.max(...outlines.map((o) => o.fill));
  for (const { size, snapshot, indices, area, fill } of outlines) {
    const distorted = fill < 0.2 * usualFill;
    if (distorted) {
      reportSize(size)(
        'warning',
        'distorted-boundary',
        'The outline seems to cross itself; check the grading of this size',
      );
    }
    if (distorted ? pieceClockwise : area < 0) {
      snapshot.boundary = toContour([indices[0], ...indices.slice(1).reverse()], true);
    }
  }
}

/** Area of the bounding box. */
function extent(vertices: number[], indices: number[]): number {
  const xs = indices.map((i) => vertices[2 * i]);
  const ys = indices.map((i) => vertices[2 * i + 1]);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

const CONTOURS: ContoursProperty[] = [
  'internalLines',
  'internalCutouts',
  'sewLines',
  'stripeReferences',
  'plaidReferences',
  'gradeReferences',
];

/** References address contours by index in every size (SPEC.md §5.5), so the sizes should agree. */
function checkContourCounts(snapshots: SizeSnapshot[], report: Report): void {
  for (const property of CONTOURS) {
    if (new Set(snapshots.map((s) => s[property].length)).size > 1) {
      report('warning', 'contour-count-varies', `The number of ${property} differs between sizes`);
    }
  }
}

/** Ids are the piece names, which stay the same across exports. Repeated names get a number. */
function assignIds(names: string[]): string[] {
  const used = new Set(names);
  const seen = new Set<string>();
  return names.map((name) => {
    if (!seen.has(name)) {
      seen.add(name);
      return name;
    }
    let n = 2;
    while (used.has(`${name}-${n}`)) n++;
    used.add(`${name}-${n}`);
    return `${name}-${n}`;
  });
}
