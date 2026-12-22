/** Builds the geometry of one piece in one size from the entities of its DXF block. */
import type { Contour, SizeSnapshot, TextAnnotation } from '@open-patterns/opf';
import { keyValue, layerNumber, LAYERS } from './astm.js';
import type { Report } from './diagnostics.js';
import type { Entity, PathEntity, Point, TextEntity } from './dxf.js';

export interface SnapshotOptions {
  /** Factor applied to all coordinates and lengths. */
  scale: number;
  /** Largest gap, in document units, that still connects two boundary fragments. */
  tolerance: number;
  /** Metadata that went into the document's structure, by lower-case key; not repeated as annotations. */
  lifted: ReadonlyMap<string, string>;
}

/** Vertex indices of a path, without the repeated first vertex of a closed one. */
interface Run {
  indices: number[];
  closed: boolean;
}

/** The deduplicated vertices of a snapshot (SPEC.md §5.3). */
class VertexPool {
  readonly vertices: number[] = [];
  readonly #index = new Map<string, number>();

  add({ x, y }: Point): number {
    const key = `${x},${y}`;
    let index = this.#index.get(key);
    if (index === undefined) {
      index = this.vertices.length / 2;
      this.vertices.push(x, y);
      this.#index.set(key, index);
    }
    return index;
  }

  distance(a: number, b: number): number {
    const v = this.vertices;
    return Math.hypot(v[2 * a] - v[2 * b], v[2 * a + 1] - v[2 * b + 1]);
  }
}

/** Twice the signed area of a polygon: positive when it runs counter-clockwise. */
export function doubleArea(vertices: number[], indices: number[]): number {
  let sum = 0;
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i];
    const b = indices[(i + 1) % indices.length];
    sum += vertices[2 * a] * vertices[2 * b + 1] - vertices[2 * b] * vertices[2 * a + 1];
  }
  return sum;
}

/** The vertices along a contour of straight segments, the only kind DXF patterns have. */
export function polygonIndices(contour: Contour): number[] {
  return [contour.start, ...contour.segments.flatMap((s) => (s.type === 'lines' ? s.to : [s.to]))];
}

/** The contour through the given vertices. */
export function toContour([start, ...to]: number[], closed: boolean): Contour {
  return { start, closed, segments: to.length > 0 ? [{ type: 'lines', to }] : [] };
}

/**
 * Connects runs end to end, reversing them where needed, into as few chains as possible. Ends
 * connect when they are the same vertex, or else when they are the nearest within the tolerance.
 */
function chainRuns(runs: number[][], pool: VertexPool, tolerance: number): number[][] {
  const rest = [...runs];
  const chains: number[][] = [];
  while (rest.length > 0) {
    let chain = rest.shift()!;
    for (;;) {
      const head = chain[0];
      const tail = chain.at(-1)!;
      let best: { gap: number; at: number; join: (run: number[]) => [number[], number[]] } | undefined;
      for (const [at, run] of rest.entries()) {
        const options = [
          { gap: pool.distance(tail, run[0]), join: (r: number[]): [number[], number[]] => [chain, r] },
          {
            gap: pool.distance(tail, run.at(-1)!),
            join: (r: number[]): [number[], number[]] => [chain, r.toReversed()],
          },
          { gap: pool.distance(head, run.at(-1)!), join: (r: number[]): [number[], number[]] => [r, chain] },
          { gap: pool.distance(head, run[0]), join: (r: number[]): [number[], number[]] => [r.toReversed(), chain] },
        ];
        for (const o of options) if (o.gap <= tolerance && (!best || o.gap < best.gap)) best = { ...o, at };
        if (best?.gap === 0) break;
      }
      if (!best) break;
      const [before, after] = best.join(rest.splice(best.at, 1)[0]);
      chain = before.concat(before.at(-1) === after[0] ? after.slice(1) : after);
    }
    chains.push(chain);
  }
  return chains;
}

/** Returns undefined, and reports why, when the block has no usable boundary. */
export function buildSnapshot(
  entities: Entity[],
  { scale, tolerance, lifted }: SnapshotOptions,
  report: Report,
): SizeSnapshot | undefined {
  const pool = new VertexPool();
  // Rounding removes the noise that multiplication adds to decimal coordinates.
  const length = (v: number): number => (scale === 1 ? v : Math.round(v * scale * 1e6) / 1e6);
  const vertex = (p: Point): number => pool.add({ x: length(p.x), y: length(p.y) });

  const toRun = (path: PathEntity): Run => {
    const indices = path.points.map(vertex);
    const repeats = indices.length > 2 && indices[0] === indices.at(-1);
    return {
      indices: repeats ? indices.slice(0, -1) : indices,
      closed: repeats || (path.closed && indices.length > 2),
    };
  };

  const toAnnotation = (entity: TextEntity, source?: string): TextAnnotation => ({
    text: entity.text,
    position: { x: length(entity.position.x), y: length(entity.position.y) },
    ...(entity.height !== undefined && { height: length(entity.height) }),
    ...(entity.rotation !== undefined && { rotation: entity.rotation }),
    ...(source !== undefined && { source }),
  });

  const isLifted = (text: string): boolean => {
    const kv = keyValue(text);
    return kv !== undefined && lifted.get(kv.key) === kv.value;
  };

  const boundaryRuns: Run[] = [];
  const snapshot: SizeSnapshot = {
    vertices: pool.vertices,
    boundary: { start: 0, closed: true, segments: [] }, // replaced below
    internalLines: [],
    internalCutouts: [],
    sewLines: [],
    stripeReferences: [],
    plaidReferences: [],
    gradeReferences: [],
    turnPoints: [],
    curvePoints: [],
    drillHoles: [],
    notches: [],
    annotations: [],
  };

  for (const entity of entities) {
    const number = layerNumber(entity);
    const role = LAYERS.get(number);
    if (!role) {
      report('info', 'unknown-layer', `Layer "${entity.layer}" is not a pattern layer; left out`);
      continue;
    }
    if (entity.kind === 'text') {
      if (!isLifted(entity.text)) {
        snapshot.annotations.push(toAnnotation(entity, role.kind === 'annotations' ? undefined : role.property));
      }
      continue;
    }
    if (entity.kind === 'other' && entity.type === 'ATTDEF') continue; // CAD-internal links

    if (entity.kind === 'point' && role.kind === 'points') {
      snapshot[role.property].push(vertex(entity.position));
    } else if (entity.kind === 'point' && role.kind === 'notches') {
      snapshot.notches.push({ vertex: vertex(entity.position), type: role.type });
    } else if (entity.kind === 'path' && !['points', 'notches', 'annotations'].includes(role.kind)) {
      if (entity.points.length === 0) continue;
      if (entity.bulged) {
        report('warning', 'arc-segment', `Arc segments on layer ${number} (${role.property}) became straight`);
      }
      const run = toRun(entity);
      const contour = (): Contour => toContour(run.indices, run.closed);
      if (role.kind === 'boundary') {
        boundaryRuns.push(run);
      } else if (role.kind === 'contours') {
        snapshot[role.property].push(contour());
      } else if (role.kind === 'validation') {
        ((snapshot.qualityValidation ??= {})[role.of] ??= []).push(contour());
      } else if (role.kind === 'line') {
        if (snapshot[role.property]) {
          report('warning', 'extra-line', `More than one ${role.property} (layer ${number}); the first is used`);
        } else {
          snapshot[role.property] = contour();
        }
      }
    } else {
      const type = entity.kind === 'other' ? entity.type : entity.kind;
      report('warning', 'unexpected-entity', `Unexpected ${type} on layer ${number} (${role.property}); left out`);
    }
  }

  const boundary = buildBoundary(boundaryRuns, pool, tolerance, report);
  if (!boundary) return undefined;
  snapshot.boundary = boundary;
  return snapshot;
}

function buildBoundary(runs: Run[], pool: VertexPool, tolerance: number, report: Report): Contour | undefined {
  const isArea = (indices: number[]): boolean => new Set(indices).size >= 3;
  const area = (indices: number[]): number => Math.abs(doubleArea(pool.vertices, indices));

  const open = runs.filter((r) => !r.closed && r.indices.length > 1).map((r) => r.indices);
  const loops: Run[] = [
    ...runs.filter((r) => r.closed),
    ...chainRuns(open, pool, tolerance).map((indices): Run => {
      const repeats = indices.length > 2 && indices[0] === indices.at(-1);
      return { indices: repeats ? indices.slice(0, -1) : indices, closed: repeats };
    }),
  ].filter((r) => isArea(r.indices));
  if (loops.length === 0) return undefined;

  const main = loops.reduce((best, r) => (area(r.indices) > area(best.indices) ? r : best));
  if (loops.length > 1) {
    report('warning', 'disconnected-boundary', `The boundary has ${loops.length} separate parts; the largest is used`);
  }
  const gap = pool.distance(main.indices[0], main.indices.at(-1)!);
  if (!main.closed && gap > tolerance) {
    report(
      'warning',
      'open-boundary',
      `The boundary was open by ${Number(gap.toFixed(3))}; closed with a straight edge`,
    );
  }
  return toContour(main.indices, true);
}
