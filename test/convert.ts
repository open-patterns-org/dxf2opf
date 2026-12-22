import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { block, line, point, polyline, text } from '../scripts/dxf-writer.mjs';
import { at, codes, convert, METADATA, piece, points, SQUARE, square, style, type Pt } from './helpers.js';

const CLOCKWISE: Pt[] = [SQUARE[0], SQUARE[3], SQUARE[2], SQUARE[1]];

describe('document', () => {
  it('lifts the metadata of the style', () => {
    const { document, diagnostics } = convert(style([piece('FRONT', 'M')]));
    expect(diagnostics).toEqual([]);
    expect(document).toMatchObject({
      version: '0.5.0',
      style: { name: 'TEST', baseSize: 'M' },
      sizes: ['M'],
      asset: {
        authoringVendor: 'Vendor',
        authoringTool: 'Tool',
        authoringToolVersion: '1.2',
        creationDate: '01-02-2026',
        creationTime: '9:30',
        unit: 'mm',
      },
    });
  });

  it('splits an author that names vendor, tool and version', () => {
    const metadata = [
      'Style Name: T',
      'Author: GERBER TECHNOLOGY ; ACCUMARK ; 10.0.1',
      'Sample Size: M',
      'Units: ENGLISH',
    ];
    expect(convert(style([piece('A', 'M')], metadata)).document.asset).toMatchObject({
      authoringVendor: 'GERBER TECHNOLOGY',
      authoringTool: 'ACCUMARK',
      authoringToolVersion: '10.0.1',
      unit: 'inch',
    });
  });

  it('reports metadata that is missing', () => {
    const one = convert(style([piece('A', '38')], []));
    expect(codes(one)).toEqual(['unknown-units', 'missing-style-name']);
    expect(one.document.style.baseSize).toBe('38'); // the only size

    const two = convert(style([piece('A', '38'), piece('A', '40')], ['Style Name: T', 'Units: METRIC']));
    expect(codes(two)).toEqual(['missing-base-size']);
  });

  it('reports a base size that does not exist', () => {
    expect(codes(convert(style([piece('A', 'L')])))).toEqual(['base-size-not-in-sizes']);
  });

  it('takes unit, scale and base size from the options', () => {
    const input = style([piece('A', 'M', text(15, 'note', [1.1, 2])), piece('A', 'L')]);
    const { document } = convert(input, { unit: 'inch', scale: 10, baseSize: 'L' });
    expect(document.asset.unit).toBe('inch');
    expect(document.style.baseSize).toBe('L');
    const snapshot = document.pieces[0].sizes.M;
    expect(points(snapshot, snapshot.boundary)[2]).toEqual([1000, 1000]);
    expect(snapshot.annotations[0]).toEqual({ text: 'note', position: { x: 11, y: 20 }, height: 50 });
    expect(() => convert(input, { scale: 0 })).toThrow(RangeError);
  });

  it('reports a DXF without pieces as an error', () => {
    const { diagnostics } = convert(style([]));
    expect(diagnostics).toMatchObject([{ severity: 'error', code: 'no-pieces' }]);
  });
});

describe('pieces and sizes', () => {
  it('groups blocks into pieces with one snapshot per size, sizes in order', () => {
    const { document } = convert(
      style(['XL', 'S', '2XL', 'M', 'L', 'XS'].map((s) => piece('A', s)).concat([piece('B', 'M')])),
    );
    expect(document.sizes).toEqual(['XS', 'S', 'M', 'L', 'XL', '2XL']);
    expect(document.pieces.map((p) => [p.id, p.name, Object.keys(p.sizes)])).toEqual([
      ['A', 'A', ['XS', 'S', 'M', 'L', 'XL', '2XL']],
      ['B', 'B', ['M']],
    ]);
  });

  it.each([
    [
      ['10', '8', '9.5'],
      ['8', '9.5', '10'],
    ],
    [
      ['A100', 'A36', 'A38'],
      ['A36', 'A38', 'A100'],
    ],
  ])('sorts %j', (sizes, sorted) => {
    expect(convert(style(sizes.map((s) => piece('A', s)))).document.sizes).toEqual(sorted);
  });

  it('keeps blocks with the same name and size as separate pieces with unique ids', () => {
    const result = convert(style([piece('A', 'M'), piece('A', 'M'), piece('A-2', 'M')]));
    expect(result.document.pieces.map((p) => [p.id, p.name])).toEqual([
      ['A', 'A'],
      ['A-3', 'A'],
      ['A-2', 'A-2'],
    ]);
    expect(codes(result)).toEqual(['duplicate-piece']);
  });

  it('takes a missing name or size from the block name', () => {
    const noName = block('SLEEVE_M', [...text(1, 'Size: M'), ...square()]);
    const noSize = block('CUFF_M', [...text(1, 'Piece Name: CUFF'), ...square()]);
    const result = convert(style([noName, noSize]));
    expect(result.document.pieces.map((p) => [p.name, Object.keys(p.sizes)])).toEqual([
      ['SLEEVE', ['M']],
      ['CUFF', ['M']],
    ]);
    expect(codes(result)).toEqual(['missing-piece-name', 'missing-size']);
  });

  it('leaves out blocks that are not pieces and reports pieces without boundary', () => {
    const result = convert(
      style([piece('A', 'M'), block('*Model_Space', line(0, [0, 0], [1, 1])), piece('B', 'M', [], [])]),
    );
    expect(result.document.pieces.map((p) => p.name)).toEqual(['A']);
    expect(result.diagnostics).toMatchObject([{ code: 'skipped-block', piece: 'B', size: 'M' }]);
  });

  it.each([
    [[0, 0, 1], []],
    [[500, 0, 1], ['info']],
    [[0, 0, -1], ['warning']],
  ])('reports placement it does not apply: x, y, scale %j', ([x, y, scale], severities) => {
    const insert: Array<[number, string | number]> = [
      [0, 'INSERT'],
      [8, 1],
      [2, 'A_M'],
      [10, x],
      [20, y],
      [41, scale],
    ];
    const { diagnostics } = convert(style([piece('A', 'M')], METADATA, insert));
    expect(diagnostics.map((d) => d.severity)).toEqual(severities);
  });
});

describe('boundary', () => {
  const boundaryOf = (...fragments: Pt[][]) => {
    const result = convert(
      style([
        piece(
          'A',
          'M',
          [],
          fragments.flatMap((f) => polyline(1, f)),
        ),
      ]),
    );
    const snapshot = result.document.pieces[0].sizes.M;
    return { path: points(snapshot, snapshot.boundary), snapshot, result };
  };
  const [a, b, c, d] = SQUARE;

  it('chains fragments in any order and direction', () => {
    const { path, result } = boundaryOf([a, b], [d, c], [a, d], [b, c]);
    expect(path).toHaveLength(4);
    expect(new Set(path.map(String))).toEqual(new Set(SQUARE.map(String)));
    expect(codes(result)).toEqual([]);
  });

  it('runs counter-clockwise from the same start', () => {
    expect(boundaryOf([...CLOCKWISE, a]).path).toEqual(SQUARE);
    expect(boundaryOf([...SQUARE, a]).path).toEqual(SQUARE);
  });

  it('connects fragments across gaps within the tolerance, keeping both ends', () => {
    const { path, result } = boundaryOf([a, b, c], [[100.01, 100], d, a]);
    expect(path).toHaveLength(5);
    expect(codes(result)).toEqual([]);
  });

  it('prefers an exact connection to a near one', () => {
    const near: Pt = [100.01, 0];
    const { path } = boundaryOf([a, b], [near, [120, -20], near], [b, c, d, a]);
    expect(path.slice(0, 3)).toEqual([a, b, c]);
  });

  it('closes an open boundary and says so', () => {
    const { snapshot, result } = boundaryOf([a, b, c, d]);
    expect(snapshot.boundary.closed).toBe(true);
    expect(codes(result)).toEqual(['open-boundary']);
    expect(result.diagnostics[0].message).toContain('100');
  });

  it('uses the largest of several separate parts', () => {
    const small: Pt[] = [[10, 10], [20, 10], [20, 20], [10, 10]]; // prettier-ignore
    const { path, result } = boundaryOf(small, [...SQUARE, a]);
    expect(path).toEqual(SQUARE);
    expect(codes(result)).toEqual(['disconnected-boundary']);
  });

  it('keeps the direction of a piece in a size whose outline crosses itself', () => {
    // The last size is a figure of eight whose signed area has the opposite sign of the others.
    const eight: Pt[] = [[0, 0], [100, 102], [100, 0], [0, 100]]; // prettier-ignore
    const fragment = (pts: Pt[]) => polyline(1, pts, { closed: true });
    const result = convert(style([piece('A', 'M', [], fragment(SQUARE)), piece('A', 'L', [], fragment([...eight]))]));
    const { sizes } = result.document.pieces[0];
    const area = (pts: Pt[]) => pts.reduce((s, p, i) => s + p[0] * pts[(i + 1) % 4][1] - pts[(i + 1) % 4][0] * p[1], 0);
    expect(area(eight)).toBeLessThan(0);
    expect(points(sizes.L, sizes.L.boundary)).toEqual(eight);
    expect(result.diagnostics).toMatchObject([{ code: 'distorted-boundary', piece: 'A', size: 'L' }]);
  });
});

describe('layers', () => {
  const snapshotOf = (content: Parameters<typeof piece>[2], boundary = square()) => {
    const result = convert(style([piece('A', 'M', content, boundary)]));
    return { snapshot: result.document.pieces[0].sizes.M, result };
  };
  const P: Pt = [10, 10];
  const Q: Pt = [20, 20];

  it.each([
    [5, 'gradeReferences'],
    [8, 'internalLines'],
    [9, 'stripeReferences'],
    [10, 'plaidReferences'],
    [11, 'internalCutouts'],
    [14, 'sewLines'],
  ] as const)('reads layer %i as %s', (layer, property) => {
    const { snapshot } = snapshotOf(line(layer, P, Q));
    expect(snapshot[property].map((c) => points(snapshot, c))).toEqual([[P, Q]]);
  });

  it.each([
    [6, 'mirrorLine'],
    [7, 'grainLine'],
  ] as const)('reads layer %i as %s, once', (layer, property) => {
    const { snapshot, result } = snapshotOf([...line(layer, P, Q), ...line(layer, Q, P)]);
    expect(points(snapshot, snapshot[property]!)).toEqual([P, Q]);
    expect(codes(result)).toEqual(['extra-line']);
  });

  it.each([
    [2, 'turnPoints'],
    [3, 'curvePoints'],
    [13, 'drillHoles'],
  ] as const)('reads layer %i as %s', (layer, property) => {
    const { snapshot } = snapshotOf(point(layer, P));
    expect(snapshot[property].map((i) => at(snapshot, i))).toEqual([P]);
  });

  it('reads the notch types', () => {
    const { snapshot } = snapshotOf([4, 80, 81, 82, 83].flatMap((layer) => point(layer, SQUARE[1])));
    expect(snapshot.notches.map((n) => n.type)).toEqual(['v-slit', 't', 'castle', 'check', 'u']);
    // On a corner of the boundary, so they share its vertex.
    expect(snapshot.vertices).toHaveLength(8);
  });

  it.each([
    [84, 'boundary'],
    [85, 'internalLines'],
    [86, 'internalCutouts'],
    [87, 'sewLines'],
  ] as const)('reads layer %i as qualityValidation.%s', (layer, property) => {
    const { snapshot } = snapshotOf(polyline(layer, SQUARE, { closed: true }));
    expect(snapshot.qualityValidation).toEqual({ [property]: [snapshot.boundary] });
  });

  it('closes contours by flag or by a repeated point, without repeating it', () => {
    const { snapshot } = snapshotOf([
      ...polyline(8, SQUARE, { closed: true }),
      ...polyline(8, [...SQUARE, SQUARE[0]]),
      ...polyline(8, [...SQUARE, SQUARE[0]], { closed: true }),
      ...polyline(8, SQUARE),
    ]);
    expect(snapshot.internalLines.map((c) => c.closed)).toEqual([true, true, true, false]);
    for (const c of snapshot.internalLines) expect(points(snapshot, c)).toEqual(SQUARE);
  });

  it('keeps texts as annotations with their source, except name and size', () => {
    const { snapshot, result } = snapshotOf([
      ...text(1, 'Quantity: 2'),
      ...text(2, '# 136'),
      ...text(15, 'Cut on fold'),
      ...text(15, 'Size: see chart'),
    ]);
    expect(snapshot.annotations.map((x) => [x.text, x.source])).toEqual([
      ['Quantity: 2', 'boundary'],
      ['# 136', 'turnPoints'],
      ['Cut on fold', undefined],
      ['Size: see chart', undefined],
    ]);
    expect(codes(result)).toEqual([]);
  });

  it('reports what it leaves out or simplifies', () => {
    const { result } = snapshotOf([
      ...line(2, P, Q),
      ...line('CONSTRUCTION', P, Q),
      ...polyline(8, [P, Q], { bulge: 0.5 }),
      [0, 'SPLINE'],
      [8, 8],
    ]);
    expect(codes(result)).toEqual(['unexpected-entity', 'unknown-layer', 'arc-segment', 'unexpected-entity']);
  });

  it('reports contour arrays that differ between sizes', () => {
    const result = convert(style([piece('A', 'M', line(8, P, Q)), piece('A', 'L')]));
    expect(result.diagnostics).toMatchObject([{ code: 'contour-count-varies', piece: 'A' }]);
  });
});

describe('the T-shirt example', () => {
  const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
  const source = JSON.parse(fixture('tee.source.opf.json').toString());
  const { document, diagnostics } = convert(fixture('tee.dxf'));

  it('converts cleanly with all pieces and sizes', () => {
    expect(diagnostics).toEqual([]);
    expect(document.sizes).toEqual(source.sizes);
    expect(document.pieces.map((p) => p.name)).toEqual(source.pieces.map((p: { name: string }) => p.name));
  });

  it('has every corner, notch and grain line of the source at its place', () => {
    for (const [i, { sizes }] of document.pieces.entries()) {
      for (const [size, snapshot] of Object.entries(sizes)) {
        const original = source.pieces[i].sizes[size] as typeof snapshot;
        const outline = new Set(points(snapshot, snapshot.boundary).map(String));
        for (const corner of points(original, original.boundary)) expect(outline).toContain(String(corner));
        expect(snapshot.notches.map((n) => at(snapshot, n.vertex))).toEqual(
          original.notches.map((n) => at(original, n.vertex)),
        );
        expect(points(snapshot, snapshot.grainLine!)).toEqual(points(original, original.grainLine!));
      }
    }
  });
});
