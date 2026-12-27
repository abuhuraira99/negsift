import type { Action, Platform } from '@negsift/engine';
import type { AccountStructure } from './structure.ts';

export interface ExportInput {
  readonly changes: readonly { readonly id: string; readonly action: Action }[];
  readonly currency: string;
  readonly structure: AccountStructure | null;
  /** File name without an extension. */
  readonly baseName: string;
}

export interface ExportFile {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

/** One line of the plain summary shown before downloading. */
export interface UploadRow {
  readonly id: string;
  readonly what: string;
  readonly where: string;
  readonly from: number | null;
  readonly to: number | null;
  /** Set when this line makes something new, so an undo removes exactly that and nothing that was there before. */
  readonly created?: Created;
}

/** Something an upload file adds to an account. */
export interface Created {
  readonly kind: 'negative' | 'keyword';
  readonly campaign: string;
  /** Empty for a campaign-level negative. */
  readonly adGroup: string;
  readonly text: string;
  readonly match: 'exact' | 'phrase';
}

export interface UndoInput {
  readonly created: readonly (Created & { readonly id: string })[];
  readonly currency: string;
  readonly structure: AccountStructure | null;
  readonly baseName: string;
}

/** An approved change that can't go in the file, and what to do about it. */
export interface Withheld {
  readonly id: string;
  readonly reason: string;
}

/** Changes a platform only takes by hand, laid out ready to paste. */
export interface ManualList {
  readonly title: string;
  readonly how: string;
  readonly lines: readonly string[];
  /** The change behind each line, in the same order. */
  readonly ids: readonly string[];
}

export interface ExportResult {
  readonly manual: readonly ManualList[];
  readonly files: readonly ExportFile[];
  readonly undo: readonly ExportFile[];
  readonly rows: readonly UploadRow[];
  readonly withheld: readonly Withheld[];
  readonly notes: readonly string[];
}

export interface Exporter {
  readonly platform: Platform;
  /** Where the file is uploaded, in the platform's own words. */
  readonly target: string;
  /** True when the platform only accepts its own IDs. */
  readonly needsStructure: boolean;
  build(input: ExportInput): ExportResult;
}

/** A keyword with no bid of its own follows the ad group. No file format says how to give that back. */
export const missingBidNote = (count: number): string =>
  `${count === 1 ? 'One keyword' : `${count} keywords`} had no bid of ${count === 1 ? 'its' : 'their'} own and used the ad group's. The undo file can't restore that, so set ${count === 1 ? 'it' : 'them'} by hand if you need to go back.`;
