import { describe, expect, it } from 'vitest';
import { line, toDxf } from '../scripts/dxf-writer.mjs';
import { decodeDxf, DxfError, readDxf } from '../src/dxf.js';

const entities = (groups: Array<[number, string | number]>) =>
  readDxf(toDxf([[0, 'SECTION'], [2, 'ENTITIES'], ...groups, [0, 'ENDSEC'], [0, 'EOF']])).entities;

describe('readDxf', () => {
  it('reads every line ending', () => {
    const crlf = toDxf([[0, 'SECTION'], [2, 'ENTITIES'], ...line(7, [0, 1], [2, 3]), [0, 'ENDSEC'], [0, 'EOF']]);
    for (const text of [crlf, crlf.replaceAll('\r\n', '\n'), crlf.replaceAll('\r\n', '\r'), `\uFEFF${crlf}\n\n`]) {
      expect(readDxf(text)).toEqual({
        blocks: [],
        entities: [
          {
            kind: 'path',
            layer: '7',
            points: [
              { x: 0, y: 1 },
              { x: 2, y: 3 },
            ],
            closed: false,
            bulged: false,
          },
        ],
        complete: true,
      });
    }
  });

  it('reads LWPOLYLINE with its closed flag', () => {
    const [entity] = entities([
      [0, 'LWPOLYLINE'],
      [8, 1],
      [90, 2],
      [70, 1],
      [10, 0],
      [20, 1],
      [10, 2],
      [20, 3],
    ]);
    expect(entity).toMatchObject({
      points: [
        { x: 0, y: 1 },
        { x: 2, y: 3 },
      ],
      closed: true,
    });
  });

  it('skips comments and unescapes unicode in texts', () => {
    const [entity] = entities([
      [0, 'TEXT'],
      [999, 'a comment'],
      [8, 1],
      [10, 0],
      [20, 0],
      [1, 'R\\U+00FCcken'],
    ]);
    expect(entity).toMatchObject({ text: 'Rücken' });
  });

  it('notices a file that was cut off', () => {
    expect(readDxf(toDxf([[0, 'SECTION'], [2, 'ENTITIES'], ...line(7, [0, 1], [2, 3])])).complete).toBe(false);
  });

  it.each([
    ['', 'no sections'],
    ['{"version": "0.5.0"}\n{}\n', 'line 1'],
    ['AutoCAD Binary DXF\r\n\x1a\0', 'binary DXF'],
    [
      toDxf([
        [0, 'SECTION'],
        [2, 'ENTITIES'],
        [0, 'POINT'],
        [8, 2],
        [10, 'abc'],
        [20, 0],
      ]),
      'Invalid number "abc"',
    ],
    [
      toDxf([
        [0, 'SECTION'],
        [2, 'ENTITIES'],
        [0, 'POINT'],
        [8, 2],
        [10, 1],
      ]) + '  0\nEOF\n',
      'Missing coordinates',
    ],
  ])('rejects input that is not usable DXF (%#)', (text, message) => {
    expect(() => readDxf(text)).toThrow(DxfError);
    expect(() => readDxf(text)).toThrow(message);
  });
});

describe('decodeDxf', () => {
  const bytes = (header: string, ...text: number[]) => Uint8Array.from([...new TextEncoder().encode(header), ...text]);

  it('reads UTF-8, the declared code page, and Windows-1252 without one', () => {
    expect(decodeDxf(new TextEncoder().encode('Rücken'))).toBe('Rücken');
    expect(decodeDxf(bytes('$DWGCODEPAGE\r\n  3\r\nANSI_949\r\n', 0xbe, 0xd5))).toMatch(/앞$/);
    expect(decodeDxf(bytes('R', 0xfc, 0x63, 0x6b))).toBe('Rück');
    expect(decodeDxf(bytes('5', 0x80, 0x92, 0x9f))).toBe('5€’Ÿ');
  });
});
