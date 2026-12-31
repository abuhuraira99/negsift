import {
  formatById,
  ImportError,
  inspect,
  readExtra,
  readReport,
  readStructure,
} from '@negsift/formats';
import type { Entity, Inspection, Mapping, ReadExtra, ReadSummary, Reject } from '@negsift/formats';
import type { Fact, Platform } from '@negsift/engine';

/** Reads files away from the page, so typing and scrolling stay smooth while half a million lines go by. */

export type StoredFact = Omit<Fact, 'platform' | 'account' | 'currency'>;
/** An inspection without functions in it, so it can be handed between threads. */
export type FileLook = Omit<Inspection, 'candidates'> & {
  readonly formatId: string | null;
  readonly candidates: readonly {
    readonly id: string;
    readonly name: string;
    readonly platform: Platform;
    readonly confirmed: string;
    readonly note?: string;
  }[];
};
export interface ReadChoice {
  readonly formatId: string;
  readonly mapping: Mapping;
  readonly headerRow: number;
  readonly sheet: string | null;
  readonly currency: string;
  readonly decimalMark: '.' | ',';
  readonly dateOrder: 'ymd' | 'mdy' | 'dmy';
  readonly range: { readonly from: string; readonly to: string } | null;
}
export type ImportRequest =
  | {
      readonly type: 'look';
      readonly file: File;
      readonly formatId?: string;
      readonly sheet?: string;
      readonly mappings: readonly { signature: string; mapping: Mapping }[];
    }
  | { readonly type: 'read'; readonly file: File; readonly choice: ReadChoice }
  | { readonly type: 'more' };
export type ImportMessage =
  | {
      readonly type: 'looked';
      readonly hash: string;
      readonly look: FileLook | null;
      readonly setup: { readonly platform: Platform; readonly entities: readonly Entity[] } | null;
      readonly problem: string | null;
      /** A file for the checks. It is small enough to read in one go. */
      readonly extra: ReadExtra | null;
    }
  | {
      readonly type: 'batch';
      readonly rows: { row: number; fact: StoredFact }[];
      readonly rejects: readonly Reject[];
      readonly share: number;
      readonly read: number;
    }
  | { readonly type: 'done'; readonly summary: ReadSummary }
  | { readonly type: 'failed'; readonly message: string };

const post = (message: ImportMessage): void => self.postMessage(message);
const BATCH = 5000;

let release: (() => void) | null = null;
/** Waits until the page has stored the last batch, so a fast disk can't outrun the database. */
const turn = (): Promise<void> => new Promise((resolve) => (release = resolve));

self.onmessage = async ({ data }: MessageEvent<ImportRequest>) => {
  if (data.type === 'more') {
    release?.();
    return;
  }
  try {
    if (data.type === 'look') await look(data);
    else await read(data.file, data.choice);
  } catch (error) {
    if (!(error instanceof ImportError)) console.error(error);
    post({
      type: 'failed',
      message:
        error instanceof ImportError
          ? error.message
          : 'This file could not be read. Download it again and retry.',
    });
  }
};

async function look({
  file,
  formatId,
  sheet,
  mappings,
}: Extract<ImportRequest, { type: 'look' }>): Promise<void> {
  const hash = await fingerprint(file);
  const known = new Map(mappings.map((m) => [m.signature, m.mapping]));
  // The person can still say it is a search term report after all.
  const extra = formatId ? null : await readExtra(file).catch(() => null);
  if (extra) {
    post({ type: 'looked', hash, look: null, setup: null, problem: null, extra });
    return;
  }
  let problem: string | null = null;
  const found = await inspect(file, file.name, {
    mappings: known,
    ...(formatId ? { formatId } : {}),
    ...(sheet ? { sheet } : {}),
  }).catch((error: unknown) => {
    if (!(error instanceof ImportError)) throw error;
    problem = error.message;
    return null;
  });
  const structure = await readStructure(file).catch(() => null);
  const { candidates = [], ...rest } = found ?? {};
  const clear = found && (candidates[0]?.score ?? 0) >= 8 && !found.missing.includes('term');
  post({
    type: 'looked',
    hash,
    extra: null,
    problem: structure ? null : problem,
    // A setup file also has campaigns and clicks in it. Only a search term column makes it a report.
    look:
      found && (clear || !structure)
        ? {
            ...(rest as Omit<Inspection, 'candidates'>),
            formatId: formatId ?? candidates[0]?.format.id ?? null,
            candidates: candidates.map(({ format }) => ({
              id: format.id,
              name: format.name,
              platform: format.platform,
              confirmed: format.confirmed,
              ...(format.note ? { note: format.note } : {}),
            })),
          }
        : null,
    setup: structure ? { platform: structure.platform, entities: structure.entities } : null,
  });
}

async function read(file: File, choice: ReadChoice): Promise<void> {
  const format = formatById(choice.formatId);
  if (!format) throw new ImportError('no_format', 'Choose what kind of report this is.');
  let share = 0;
  let count = 0;
  const reader = readReport(file, {
    ...choice,
    format,
    account: '',
    onProgress: (n, rows) => ((share = n), (count = rows)),
  });
  let rows: { row: number; fact: StoredFact }[] = [];
  let rejects: Reject[] = [];
  const flush = async (): Promise<void> => {
    const next = turn();
    post({ type: 'batch', rows, rejects, share, read: count });
    rows = [];
    rejects = [];
    await next;
  };
  for (;;) {
    const step = await reader.next();
    if (step.done) {
      while (rows.length > 0 || rejects.length > 0) {
        const kept = rejects;
        rejects = kept.splice(0, 5000);
        await flush();
        rejects = kept;
      }
      post({ type: 'done', summary: step.value });
      return;
    }
    step.value.facts.forEach(({ platform: _p, account: _a, currency: _c, ...fact }, i) =>
      rows.push({ row: step.value.rows[i] ?? 0, fact }),
    );
    // Past a few thousand rejects the reasons only repeat.
    rejects.push(...step.value.rejects);
    while (rows.length >= BATCH) {
      const rest = rows.splice(BATCH);
      const kept = rejects;
      rejects = kept.splice(0, 5000);
      await flush();
      rows = rest;
      rejects = kept;
    }
  }
}

/** Identifies the exact file without holding it in memory: a hash of the hashes of its pieces. */
async function fingerprint(file: Blob): Promise<string> {
  const PIECE = 8_000_000;
  const parts: Uint8Array[] = [];
  for (let at = 0; at < file.size; at += PIECE)
    parts.push(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', await file.slice(at, at + PIECE).arrayBuffer()),
      ),
    );
  const joined = new Uint8Array(parts.length * 32);
  parts.forEach((p, i) => joined.set(p, i * 32));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', joined))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
