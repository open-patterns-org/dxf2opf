/**
 * What the converter found in the source. The codes are stable; the messages are for people and
 * may change.
 */
export type DiagnosticCode =
  /** The file stops before its EOF marker, so data may be missing. */
  | 'truncated-file'
  /** No block could be converted to a piece. */
  | 'no-pieces'
  /** The file does not say, or says something unknown about, its units. */
  | 'unknown-units'
  | 'missing-style-name'
  /** The file does not name its base (sample) size. */
  | 'missing-base-size'
  /** The style, or one piece, has no geometry in the base size. */
  | 'base-size-not-in-sizes'
  /** A block has geometry but no `Piece Name:`; the name comes from the block. */
  | 'missing-piece-name'
  /** A block has no `Size:`. */
  | 'missing-size'
  /** Two blocks have the same piece name and size; they become two pieces. */
  | 'duplicate-piece'
  /** A block was left out. */
  | 'skipped-block'
  /** The boundary does not close; a straight edge closes it. */
  | 'open-boundary'
  /** The boundary has parts that do not connect; the largest one is used. */
  | 'disconnected-boundary'
  /** The outline of one size encloses far less than its other sizes do, so it seems to cross itself. */
  | 'distorted-boundary'
  /** A piece has more than one grain or mirror line; the first is used. */
  | 'extra-line'
  /** An array of contours differs in length between the sizes of a piece. */
  | 'contour-count-varies'
  /** An entity on a pattern layer that does not belong there; it was left out. */
  | 'unexpected-entity'
  /** Entities on a layer that ASTM/AAMA does not define; they were left out. */
  | 'unknown-layer'
  /** An arc segment was converted to a straight one. */
  | 'arc-segment'
  /** A block is placed moved, scaled, mirrored or rotated; it was converted as drawn. */
  | 'placement-ignored';

export interface Diagnostic {
  /**
   * - `error`: the document is not usable.
   * - `warning`: something was left out, assumed or repaired.
   * - `info`: something to know that changes nothing.
   */
  severity: 'error' | 'warning' | 'info';
  code: DiagnosticCode;
  message: string;
  /** Name of the piece it is about. */
  piece?: string;
  /** Size it is about. */
  size?: string;
}

/** Collects diagnostics for one piece and size, or for the document. */
export type Report = (severity: Diagnostic['severity'], code: DiagnosticCode, message: string) => void;
