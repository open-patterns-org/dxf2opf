# dxf2opf

**Turn DXF patterns into data.** dxf2opf converts ASTM D6673 / AAMA-292 DXF files, the garment pattern exports of CAD systems such as Gerber AccuMark and CLO, to the [Open Pattern Format (OPF)](https://open-patterns.org/).

[![OPF 0.5.0](https://img.shields.io/badge/OPF-0.5.0-1f7a8c)](https://open-patterns.org/spec/)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-555)](LICENSE)

```bash
npx @open-patterns/dxf2opf tee.dxf -o tee.opf.json
```

![A T-shirt in sizes S, M and L, converted from DXF and drawn with opf2svg: front, back, two sleeves and a neckband with notches and grain lines](docs/tee.svg)

This is [`test/fixtures/tee.dxf`](test/fixtures/tee.dxf), a synthetic example, converted and then drawn with [opf2svg](https://github.com/open-patterns-org/opf2svg).

## What it does

A pattern DXF is a flat list of blocks, one per piece *and* size, with meaning in layer numbers and texts. dxf2opf rebuilds the structure:

- Blocks become **pieces with one snapshot per size**, in the order of the size run.
- Boundary fragments become **one closed outline** that runs counter-clockwise.
- Points that coincide become **one shared vertex**, so a notch on a corner is on that corner.
- Metadata goes into fields: style, base size, units, authoring tool and date.
- Whatever it had to assume, repair or leave out is **reported**, not hidden.

All layers of the [ASTM mapping](https://open-patterns.org/spec/) (Appendix B) are read: boundary, turn and curve points, notches of all five types, grade, stripe and plaid references, mirror and grain lines, internal lines, cutouts, drill holes, sew lines, annotations and the quality validation copies.

## Command line

| Option | |
| --- | --- |
| `-o, --output <file>` | Write to a file instead of standard output |
| `--unit <mm\|inch>` | Unit of the coordinates, in place of what the file states |
| `--scale <factor>` | Multiply all coordinates |
| `--base-size <size>` | Base size, in place of what the file states |
| `--pretty` | Indent the JSON |
| `-q, --quiet` | Do not print warnings |

Use `-` to read from standard input. Messages go to standard error. The command validates its result with [`@open-patterns/opf`](https://www.npmjs.com/package/@open-patterns/opf) before writing it, and exits with 0 on success, 1 when the file cannot be converted and 2 for wrong usage.

**When the size is wrong:** DXF patterns only state METRIC or ENGLISH, and some exports label centimetres METRIC. If a pattern comes out ten times too small, use `--scale 10`. To convert inches to millimetres, use `--unit mm --scale 25.4`.

## Library

```bash
npm install @open-patterns/dxf2opf
```

```ts
import { convertDxf } from '@open-patterns/dxf2opf';

const { document, diagnostics } = convertDxf(await readFile('tee.dxf'));
```

`convertDxf(input, options?)` takes the bytes of the file, or its text, and the options `unit`, `scale` and `baseSize`. Prefer bytes: the text encoding is then detected. It uses nothing from Node, so it also runs in the browser. It throws a `DxfError` when the input is not an ASCII DXF file.

### Diagnostics

```ts
{ severity: 'warning', code: 'open-boundary', piece: 'FRONT', size: 'M',
  message: 'The boundary was open by 12.5; closed with a straight edge' }
```

The `code` is stable and meant for programs; all codes are described in [`src/diagnostics.ts`](src/diagnostics.ts). An `error` means that the document is not usable, a `warning` that something was assumed, repaired or left out. A clean file gives an empty list.

## What to know about the result

- **Ids** are the piece names, so they stay the same when a pattern is exported again. When a name repeats for the same size, the blocks stay separate pieces and the later ones get a number (`POCKET-2`).
- **No seams and no classification.** DXF does not contain them, and dxf2opf does not guess. Texts such as `Category: BACK` are kept as annotations.
- **Curves stay polylines**, as in the DXF. The curve points are kept for tools that fit curves.
- **Points of other sizes:** AccuMark often writes turn points, curve points and notches only for the base size. They cannot be recovered for the others.
- **Not carried over:** the curve tolerance, the grade rule table name and AccuMark's internal `Link` attributes, for which OPF has no field. Grade rule numbers such as `# 136` are kept as annotations.
- **Not supported:** binary DXF, separate grade rule (`.rul`) files, and arcs and splines, which pattern exports do not use. They are reported.

## Versions

The major and minor version follow the OPF version that dxf2opf writes: 0.5.x writes OPF 0.5.0. The patch number belongs to the package.

## Development

```bash
npm install
npm test          # builds, then runs the tests
npm run docs      # regenerates the example DXF and the picture
```

The test patterns are synthetic. To check against real ones that cannot be published, point `DXF_CORPUS` to a folder of DXF files:

```bash
DXF_CORPUS=/path/to/patterns npm test
```

## License

[Apache 2.0](LICENSE). Copyright PixaScale GmbH.

dxf2opf is part of [Open Patterns](https://open-patterns.org/), with the [specification](https://github.com/open-patterns-org/open-pattern-format), [`@open-patterns/opf`](https://www.npmjs.com/package/@open-patterns/opf), [opf-cli](https://github.com/open-patterns-org/opf-cli), [opf2dxf](https://github.com/open-patterns-org/opf2dxf), [opf2svg](https://github.com/open-patterns-org/opf2svg) and [opf-react](https://github.com/open-patterns-org/opf-react).
