/**
 * Writes test/fixtures/tee.dxf: the T-shirt of opf2svg (test/fixtures/tee.source.opf.json) the way
 * a pattern CAD system exports it. Curves become polylines, each boundary runs clockwise and is
 * split at its corners, and only the base size has turn and curve points.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { block, file, line, point, polyline, text } from './dxf-writer.mjs';

const fixtures = new URL('../test/fixtures/', import.meta.url);
const tee = JSON.parse(readFileSync(new URL('tee.source.opf.json', fixtures), 'utf8'));
const STEPS = 12;
const round = (v) => Math.round(v * 1e4) / 1e4;

const blocks = [];
const inserts = [];
for (const piece of tee.pieces) {
  for (const [size, snapshot] of Object.entries(piece.sizes)) {
    const at = (i) => [snapshot.vertices[2 * i], snapshot.vertices[2 * i + 1]];
    const isBase = size === tee.style.baseSize;

    // One fragment per edge between corners.
    const fragments = [];
    const curvePoints = [];
    let from = at(snapshot.boundary.start);
    for (const segment of snapshot.boundary.segments) {
      if (segment.type === 'lines') {
        for (const i of segment.to) {
          fragments.push([from, at(i)]);
          from = at(i);
        }
      } else {
        const [p0, p1, p2, p3] = [from, at(segment.c1), at(segment.c2), at(segment.to)];
        const curve = Array.from({ length: STEPS + 1 }, (_, k) => {
          const t = k / STEPS;
          const u = 1 - t;
          return [0, 1].map((d) =>
            round(u ** 3 * p0[d] + 3 * u * u * t * p1[d] + 3 * u * t * t * p2[d] + t ** 3 * p3[d]),
          );
        });
        fragments.push(curve);
        curvePoints.push(curve[STEPS / 2]);
        from = p3;
      }
    }
    const clockwise = fragments.reverse().map((f) => [...f].reverse());

    const grain = [snapshot.grainLine.start, snapshot.grainLine.segments[0].to[0]].map(at);
    const middle = [0, 1].map((d) => round((grain[0][d] + grain[1][d]) / 2));
    const name = `${piece.name}_${size}`;
    blocks.push(
      ...block(name, [
        ...text(1, `Piece Name: ${piece.name}`, middle),
        ...text(1, `Size: ${size}`, middle),
        ...(isBase ? text(1, 'Quantity: 1', middle) : []),
        ...clockwise.flatMap((f) => polyline(1, f)),
        ...line(7, grain[0], grain[1]),
        ...snapshot.notches.flatMap((n) => point(4, at(n.vertex))),
        ...(isBase ? clockwise.flatMap((f) => point(2, f[0])) : []),
        ...(isBase ? curvePoints.flatMap((p) => point(3, p)) : []),
      ]),
    );
    inserts.push([0, 'INSERT'], [8, 1], [2, name], [10, 0], [20, 0]);
  }
}

const metadata = [
  'Style Name: TEE',
  'Creation Date: 22-12-2026',
  'Creation Time: 12:00',
  'Author: Open Patterns',
  'Product: dxf2opf example generator',
  'Version: 1',
  'Sample Size: M',
  'Units: METRIC',
];
writeFileSync(
  new URL('tee.dxf', fixtures),
  file(blocks, [...metadata.flatMap((m, i) => text(1, m, [0, -500 - 10 * i])), ...inserts]),
);
mkdirSync(new URL('../out/', import.meta.url), { recursive: true }); // npm run docs converts into it
