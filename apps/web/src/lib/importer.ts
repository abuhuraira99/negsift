import type { ReadSummary } from '@negsift/formats';
import type {
  FileLook,
  ImportMessage,
  ImportRequest,
  ReadChoice,
} from '../workers/import.worker.ts';
import { api, RequestError } from './api.ts';

export type Looked = Extract<ImportMessage, { type: 'looked' }>;

const start = (): Worker =>
  new Worker(new URL('../workers/import.worker.ts', import.meta.url), { type: 'module' });

export function lookAt(request: Extract<ImportRequest, { type: 'look' }>): Promise<Looked> {
  const worker = start();
  return new Promise<Looked>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<ImportMessage>) => {
      if (data.type === 'looked') resolve(data);
      else if (data.type === 'failed')
        reject(new RequestError(422, { code: 'file', message: data.message }));
    };
    worker.onerror = () =>
      reject(new RequestError(500, { code: 'file', message: 'This file could not be read.' }));
    worker.postMessage(request);
  }).finally(() => worker.terminate());
}

export interface Imported {
  readonly accepted: number;
  readonly from: string;
  readonly to: string;
  readonly replaced: readonly {
    readonly fileName: string;
    readonly from: string;
    readonly to: string;
  }[];
  readonly gapDays: number;
  readonly suggested: number;
  readonly rejected: number;
  readonly warnings: readonly string[];
}

export interface ImportJob {
  readonly clientId: string;
  readonly accountId: string;
  readonly file: File;
  readonly hash: string;
  readonly choice: ReadChoice;
  readonly again?: boolean;
  readonly replace?: boolean;
  readonly onProgress: (share: number, rows: number, stage: 'reading' | 'judging') => void;
}

/** Reads a file in the background and stores it batch by batch. Nothing counts until the last step succeeds. */
export async function importFile(job: ImportJob): Promise<Imported> {
  const base = `/clients/${job.clientId}/imports`;
  const { id } = await api.post<{ id: string }>(base, {
    accountId: job.accountId,
    formatId: job.choice.formatId,
    fileName: job.file.name,
    fileHash: job.hash,
    bytes: job.file.size,
    ...(job.again ? { again: true } : {}),
  });
  const worker = start();
  let rejected = 0;
  const summary = await new Promise<ReadSummary>((resolve, reject) => {
    const store = async (data: Extract<ImportMessage, { type: 'batch' }>): Promise<void> => {
      rejected += data.rejects.length;
      await api.post(`${base}/${id}/rows`, { rows: data.rows, rejects: data.rejects });
      job.onProgress(data.share, data.read, 'reading');
      worker.postMessage({ type: 'more' } satisfies ImportRequest);
    };
    worker.onmessage = ({ data }: MessageEvent<ImportMessage>) => {
      if (data.type === 'batch') store(data).catch(reject);
      else if (data.type === 'done') resolve(data.summary);
      else if (data.type === 'failed')
        reject(new RequestError(422, { code: 'file', message: data.message }));
    };
    worker.onerror = () =>
      reject(
        new RequestError(500, {
          code: 'file',
          message: 'Reading stopped halfway. Nothing was imported.',
        }),
      );
    worker.postMessage({
      type: 'read',
      file: job.file,
      choice: job.choice,
    } satisfies ImportRequest);
  }).finally(() => worker.terminate());
  job.onProgress(1, summary.rows, 'judging');
  const done = await api.post<Omit<Imported, 'rejected' | 'warnings'>>(`${base}/${id}/finish`, {
    grain: summary.grain,
    statedCostMicros: summary.statedCostMicros,
    warnings: summary.warnings,
    rows: summary.rows,
    ...(job.replace ? { overlap: 'replace' } : {}),
  });
  return { ...done, rejected, warnings: summary.warnings };
}

export const choiceFrom = (look: FileLook, currency: string): ReadChoice | null =>
  look.formatId
    ? {
        formatId: look.formatId,
        mapping: look.mapping,
        headerRow: look.headerRow,
        sheet: look.sheet,
        currency,
        decimalMark: look.decimalMark ?? '.',
        dateOrder: look.dateOrder ?? 'mdy',
        range: look.range,
      }
    : null;
