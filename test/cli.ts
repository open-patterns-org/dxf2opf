import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { piece, style } from './helpers.js';

// Runs the built command (npm test builds first).
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const tee = fileURLToPath(new URL('./fixtures/tee.dxf', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'dxf2opf-'));
afterAll(() => rmSync(dir, { recursive: true }));

const run = (args: string[], input?: string) =>
  spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input });

describe('dxf2opf command', () => {
  it('writes only the document to standard output', () => {
    const { status, stdout, stderr } = run([tee]);
    expect([status, stderr]).toEqual([0, '']);
    expect(JSON.parse(stdout).pieces).toHaveLength(5);
  });

  it('writes to a file', () => {
    const output = join(dir, 'tee.opf.json');
    const { status, stdout } = run([tee, '-o', output, '--pretty']);
    expect([status, stdout]).toEqual([0, '']);
    expect(JSON.parse(readFileSync(output, 'utf8')).style.name).toBe('TEE');
  });

  it('reads standard input, applies options and sums up warnings on standard error', () => {
    const input = style([piece('A', '8'), piece('A', '10'), piece('A', '8'), piece('A', '10')], []);
    const { status, stdout, stderr } = run(['-', '--unit', 'mm', '--scale', '10', '--base-size', '10'], input);
    expect(status).toBe(0);
    const document = JSON.parse(stdout);
    expect([document.asset.unit, document.style.baseSize]).toEqual(['mm', '10']);
    expect(stderr).toMatch(/^warning: More than one block .* \[A \(8, 10\)\]$/m);
    expect(run(['-', '-q'], input).stderr).toBe('');
  });

  it('fails without writing anything when there is no pattern', () => {
    const notDxf = join(dir, 'x.dxf');
    writeFileSync(notDxf, 'hello');
    for (const args of [[notDxf], [join(dir, 'missing.dxf')]]) {
      const { status, stdout, stderr } = run(args);
      expect([status, stdout]).toEqual([1, '']);
      expect(stderr).toMatch(/^error: /);
    }
    expect(run(['-'], style([]))).toMatchObject({ status: 1, stdout: '' });
  });

  it('explains wrong usage', () => {
    for (const args of [[], ['a', 'b'], [tee, '--unit', 'cm'], [tee, '--scale', 'x'], [tee, '--nope']]) {
      const { status, stderr } = run(args);
      expect(status).toBe(2);
      expect(stderr).toContain('Usage:');
    }
  });
});
