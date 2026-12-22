/**
 * Writes DXF text for tests and examples. Each function returns group code and value pairs.
 *
 * @typedef {[code: number, value: string | number]} Group
 * @typedef {[x: number, y: number]} Pt
 */

/** @param {Group[]} groups */
export const toDxf = (groups) => groups.map(([code, value]) => `${String(code).padStart(3)}\r\n${value}\r\n`).join('');

/**
 * @param {number | string} layer
 * @param {string} text
 * @param {Pt} [at]
 * @returns {Group[]}
 */
export const text = (layer, text, [x, y] = [0, 0]) => [
  [0, 'TEXT'],
  [8, layer],
  [10, x],
  [20, y],
  [40, 5],
  [1, text],
];

/**
 * @param {number | string} layer
 * @param {Pt} at
 * @returns {Group[]}
 */
export const point = (layer, [x, y]) => [
  [0, 'POINT'],
  [8, layer],
  [10, x],
  [20, y],
];

/**
 * @param {number | string} layer
 * @param {Pt} from
 * @param {Pt} to
 * @returns {Group[]}
 */
export const line = (layer, [x1, y1], [x2, y2]) => [
  [0, 'LINE'],
  [8, layer],
  [10, x1],
  [20, y1],
  [11, x2],
  [21, y2],
];

/**
 * @param {number | string} layer
 * @param {Pt[]} points
 * @param {{ closed?: boolean, bulge?: number }} [options]
 * @returns {Group[]}
 */
export const polyline = (layer, points, { closed = false, bulge } = {}) => [
  [0, 'POLYLINE'],
  [8, layer],
  [66, 1],
  [70, closed ? 1 : 0],
  ...points.flatMap(
    ([x, y]) =>
      /** @type {Group[]} */ ([
        [0, 'VERTEX'],
        [8, layer],
        [10, x],
        [20, y],
        ...(bulge === undefined ? [] : [[42, bulge]]),
      ]),
  ),
  [0, 'SEQEND'],
];

/**
 * @param {string} name
 * @param {Group[]} content
 * @returns {Group[]}
 */
export const block = (name, content) => [
  [0, 'BLOCK'],
  [8, 0],
  [2, name],
  [70, 64],
  [10, 0],
  [20, 0],
  ...content,
  [0, 'ENDBLK'],
];

/**
 * @param {Group[]} blocks
 * @param {Group[]} entities
 * @returns {string}
 */
export const file = (blocks, entities) =>
  toDxf([
    [0, 'SECTION'],
    [2, 'BLOCKS'],
    ...blocks,
    [0, 'ENDSEC'],
    [0, 'SECTION'],
    [2, 'ENTITIES'],
    ...entities,
    [0, 'ENDSEC'],
    [0, 'EOF'],
  ]);
