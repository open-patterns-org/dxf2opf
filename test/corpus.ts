/**
 * Converts every DXF file in the folder DXF_CORPUS, for checking against real patterns that cannot
 * be published. Skipped when it is not set.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { convert } from './helpers.js';

const dir = process.env.DXF_CORPUS;
const files = dir ? readdirSync(dir).filter((f) => /\.dxf$/i.test(f)) : [];

describe.skipIf(!dir)('corpus', () => {
  it('has files', () => expect(files.length).toBeGreaterThan(0));

  it.each(files)('%s', (file) => {
    const { document, diagnostics } = convert(readFileSync(join(dir!, file))); // validates
    expect(document.pieces.length).toBeGreaterThan(0);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });
});
