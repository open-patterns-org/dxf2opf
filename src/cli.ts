#!/usr/bin/env node
/**
 * dxf2opf: convert an ASTM/AAMA DXF pattern to an OPF document.
 *
 *   dxf2opf pattern.dxf [-o pattern.opf.json] [--unit mm] [--scale 10] [--base-size M] [--pretty]
 *
 * The document goes to standard output or a file; messages always go to standard error.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { validate } from '@open-patterns/opf/validate';
import { convertDxf, type Diagnostic } from './index.js';

const usage = `Usage: dxf2opf <file.dxf> [options]

Use - as the file to read from standard input.

Options:
  -o, --output <file>     Write the document to a file instead of standard output
      --unit <mm|inch>    Unit of the coordinates, in place of what the file states
      --scale <factor>    Multiply all coordinates, e.g. 10 for centimetres labelled METRIC
      --base-size <size>  Base size, in place of what the file states
      --pretty            Indent the JSON
  -q, --quiet             Do not print warnings
  -h, --help              Show this help
`;

class UsageError extends Error {}

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        output: { type: 'string', short: 'o' },
        unit: { type: 'string' },
        scale: { type: 'string' },
        'base-size': { type: 'string' },
        pretty: { type: 'boolean' },
        quiet: { type: 'boolean', short: 'q' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

/** One line per message, however many pieces and sizes it is about. */
function formatDiagnostics(diagnostics: Diagnostic[]): string {
  const lines = new Map<string, Map<string, string[]>>();
  for (const { severity, message, piece, size } of diagnostics) {
    const line = `${severity}: ${message}`;
    const pieces = lines.get(line) ?? new Map<string, string[]>();
    lines.set(line, pieces);
    if (piece !== undefined) pieces.set(piece, [...(pieces.get(piece) ?? []), ...(size !== undefined ? [size] : [])]);
  }
  return [...lines]
    .map(([line, pieces]) => {
      const names = [...pieces].map(([piece, sizes]) => (sizes.length ? `${piece} (${sizes.join(', ')})` : piece));
      const more = names.length > 5 ? ` and ${names.length - 5} more` : '';
      return `${line}${names.length ? ` [${names.slice(0, 5).join('; ')}${more}]` : ''}\n`;
    })
    .join('');
}

function main(): number {
  const { values, positionals } = readArguments();
  if (values.help) {
    process.stdout.write(usage);
    return 0;
  }
  if (positionals.length !== 1) throw new UsageError('expected one DXF file');
  const { unit } = values;
  if (unit !== undefined && unit !== 'mm' && unit !== 'inch') throw new UsageError('--unit must be mm or inch');
  const scale = values.scale === undefined ? undefined : Number(values.scale);
  if (scale !== undefined && !(Number.isFinite(scale) && scale > 0)) {
    throw new UsageError('--scale must be a positive number');
  }

  const [file] = positionals;
  const input = readFileSync(file === '-' ? 0 : file);
  const { document, diagnostics } = convertDxf(input, { unit, scale, baseSize: values['base-size'] });

  const failed = diagnostics.some((d) => d.severity === 'error');
  process.stderr.write(
    formatDiagnostics(values.quiet ? diagnostics.filter((d) => d.severity === 'error') : diagnostics),
  );
  if (failed) return 1;

  const { valid, errors } = validate(document);
  if (!valid) {
    for (const e of errors) process.stderr.write(`error: ${e}\n`);
    process.stderr.write('error: the result is not a valid OPF document; please report this as a bug in dxf2opf\n');
    return 1;
  }

  const json = JSON.stringify(document, null, values.pretty ? 2 : undefined) + '\n';
  if (values.output) writeFileSync(values.output, json);
  else process.stdout.write(json);
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  process.stderr.write(`error: ${(error as Error).message}\n`);
  if (error instanceof UsageError) process.stderr.write(`\n${usage}`);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
