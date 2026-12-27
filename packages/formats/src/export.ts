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
}

/** An approved change that can't go in the file, and what to do about it. */
export interface Withheld {
  readonly id: string;
  readonly reason: string;
}

export interface ExportResult {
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
