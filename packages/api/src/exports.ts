import { formatDay } from '@negsift/engine';
import type { Action } from '@negsift/engine';
import { EXPORTERS, UNDO_CREATES } from '@negsift/formats';
import type { ExportFile, ExportResult } from '@negsift/formats';
import { load, UNDONE } from './analysis.ts';
import type { Scope, Sql } from './db.ts';
import { guardedBy } from './decisions.ts';
import { ApiError, notFound } from './errors.ts';
import { getAccount } from './imports.ts';
import { record } from './log.ts';

interface StoredFile {
  readonly name: string;
  readonly type: string;
  readonly base64: string;
}

export type StoredResult = Omit<ExportResult, 'files' | 'undo'> & {
  readonly files: readonly StoredFile[];
  readonly undo: readonly StoredFile[];
};

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const store = (f: ExportFile): StoredFile => ({
  name: f.name,
  type: f.type,
  base64: toBase64(f.bytes),
});

const slug = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'client';

interface Approved {
  readonly id: string;
  readonly action: Action;
}

async function buildFor(
  tx: Sql,
  clientId: string,
  accountId: string,
  today: string,
): Promise<{ result: ExportResult; approved: Approved[]; label: string }> {
  const account = await getAccount(tx, clientId, accountId);
  const { settings, name, current } = await load(tx, clientId);
  const approved = await tx.query<Approved>(
    `select id, coalesce(edited, data->'action') as action from suggestions where client_id = $1 and account_id = $2 and status = 'approved'
     order by weekly_micros desc, key`,
    [clientId, accountId],
  );
  // A search can be protected after it was approved.
  const guarded = approved.flatMap((a) => {
    const entry = guardedBy(a.action, settings);
    return entry
      ? [
          {
            id: a.id,
            reason: `It would block "${entry}", which has been protected since. Reject it, or take the protection off.`,
          },
        ]
      : [];
  });
  const stopped = new Set(guarded.map((g) => g.id));
  const built = EXPORTERS[account.platform].build({
    changes: approved.filter((a) => !stopped.has(a.id)),
    currency: account.currency,
    structure: current.get(accountId) ?? null,
    baseName: `${slug(name)}-${slug(account.label)}-${today}`,
  });
  const result = { ...built, withheld: [...guarded, ...built.withheld] };
  return { result, approved, label: account.label };
}

/** What a file would hold and what would be left out, without creating anything. */
export async function previewExport(
  tx: Sql,
  clientId: string,
  accountId: string,
  today: string,
): Promise<Omit<ExportResult, 'files' | 'undo'> & { approved: number }> {
  const { result, approved } = await buildFor(tx, clientId, accountId, today);
  const { files: _files, undo: _undo, ...rest } = result;
  return { ...rest, approved: approved.length };
}

export async function createExport(
  tx: Sql,
  scope: Scope,
  clientId: string,
  accountId: string,
  today: string,
): Promise<{ id: string }> {
  const { result, approved, label } = await buildFor(tx, clientId, accountId, today);
  // A change counts as exported if any part of it made it into a file or a list.
  const included = new Set([
    ...result.rows.map((r) => r.id),
    ...result.manual.flatMap((m) => m.ids),
  ]);
  if (included.size === 0) {
    throw new ApiError(
      422,
      'nothing_to_export',
      approved.length === 0
        ? 'Nothing is approved for this account yet.'
        : 'None of the approved changes can go in a file yet.',
      { withheld: result.withheld },
    );
  }
  const stored: StoredResult = {
    ...result,
    files: result.files.map(store),
    undo: result.undo.map(store),
  };
  const [row] = await tx.query<{ id: string }>(
    `insert into exports (agency_id, client_id, account_id, created_by, created_by_name, result) values ($1, $2, $3, $4, $5, $6) returning id`,
    [scope.agencyId, clientId, accountId, scope.userId, scope.userName, JSON.stringify(stored)],
  );
  if (!row) throw new Error('export not created');
  const items = approved.filter((a) => included.has(a.id));
  await tx.query(
    `insert into export_items (agency_id, client_id, export_id, suggestion_id, action)
     select $1, $2, $3, r.id, r.action from jsonb_to_recordset($4::jsonb) as r(id uuid, action jsonb)`,
    [scope.agencyId, clientId, row.id, JSON.stringify(items)],
  );
  await tx.query(
    `update suggestions set status = 'exported', updated_at = now() where client_id = $1 and id = any ($2::uuid[])`,
    [clientId, items.map((i) => i.id)],
  );
  await record(tx, scope, [
    {
      clientId,
      type: 'export',
      summary: `Made an upload file for ${label} with ${items.length} ${items.length === 1 ? 'change' : 'changes'}`,
      detail: {
        exportId: row.id,
        changes: items.map((i) => i.id),
        heldBack: result.withheld.length,
      },
    },
  ]);
  return row;
}

interface ExportRow {
  readonly id: string;
  readonly account_id: string;
  readonly kind: 'changes' | 'undo';
  readonly undoes: string | null;
  readonly uploaded_on: string | null;
  readonly result: StoredResult;
}

export async function getExport(tx: Sql, clientId: string, id: string): Promise<ExportRow> {
  const [row] = await tx.query<ExportRow>(
    'select id, account_id, kind, undoes, uploaded_on::text, result from exports where client_id = $1 and id = $2',
    [clientId, id],
  );
  if (!row) throw notFound('The export');
  return row;
}

export const listExports = (tx: Sql, clientId: string): Promise<Record<string, unknown>[]> =>
  tx.query(
    `select e.id, e.kind, e.undoes, e.account_id as "accountId", a.label as account, a.platform, a.currency, e.created_at as at, e.created_by_name as by, e.uploaded_on::text as "uploadedOn",
       (select count(*)::int from export_items i where i.export_id = e.id) as changes,
       (select count(*)::int from export_items i where i.export_id = e.id and not ${UNDONE}) as "notUndone",
       e.result - 'files' - 'undo' as summary,
       (select coalesce(jsonb_agg(f->>'name'), '[]') from jsonb_array_elements(e.result->'files') f) as files,
       (select coalesce(jsonb_agg(f->>'name'), '[]') from jsonb_array_elements(e.result->'undo') f) as "undoFiles"
     from exports e join accounts a on a.id = e.account_id where e.client_id = $1 order by e.created_at desc limit 100`,
    [clientId],
  );

/** Records the day a file went live. Before and after are measured from here. */
export async function markUploaded(
  tx: Sql,
  scope: Scope,
  clientId: string,
  id: string,
  on: string,
): Promise<void> {
  const row = await getExport(tx, clientId, id);
  if (row.uploaded_on)
    throw new ApiError(
      409,
      'uploaded',
      `This file is already marked as uploaded on ${formatDay(row.uploaded_on)}.`,
    );
  await tx.query(
    'update exports set uploaded_on = $3, marked_at = $4 where client_id = $1 and id = $2',
    [clientId, id, on, scope.at ?? new Date().toISOString()],
  );
  if (row.kind === 'changes') {
    await tx.query(
      `update suggestions set status = 'uploaded', updated_at = now() where client_id = $1 and id in (select suggestion_id from export_items where export_id = $2)`,
      [clientId, id],
    );
  } else if (row.undoes) {
    await tx.query(
      `update suggestions set status = 'rejected', note = 'Uploaded, then undone.', decided_cost_micros = cost_micros, updated_at = now()
       where client_id = $1 and id in (select suggestion_id from export_items where export_id = $2)`,
      [clientId, id],
    );
  }
  await record(tx, scope, [
    {
      clientId,
      type: 'uploaded',
      summary: `Marked ${row.kind === 'undo' ? 'the undo file' : 'the file'} as uploaded on ${formatDay(on)}`,
      detail: { exportId: id },
    },
  ]);
}

/** Drops a file that was never uploaded and puts its changes back among the approved ones. */
export async function discardExport(
  tx: Sql,
  scope: Scope,
  clientId: string,
  id: string,
): Promise<void> {
  const row = await getExport(tx, clientId, id);
  if (row.uploaded_on)
    throw new ApiError(409, 'uploaded', 'This file was uploaded. Use its undo file instead.');
  await tx.query(
    `update suggestions set status = 'approved', updated_at = now() where client_id = $1 and status = 'exported' and id in (select suggestion_id from export_items where export_id = $2)`,
    [clientId, id],
  );
  await tx.query('delete from exports where client_id = $1 and id = $2', [clientId, id]);
  await record(tx, scope, [
    {
      clientId,
      type: 'export_discarded',
      summary: 'Discarded an upload file that was not used',
      detail: { exportId: id },
    },
  ]);
}

/** Builds the full undo for an uploaded file: old bids at once, created items once their IDs are known. */
export async function createUndo(
  tx: Sql,
  scope: Scope,
  clientId: string,
  id: string,
  today: string,
): Promise<{ id: string }> {
  const row = await getExport(tx, clientId, id);
  if (row.kind !== 'changes' || !row.uploaded_on)
    throw new ApiError(409, 'not_uploaded', 'Only an uploaded file can be undone.');
  const account = await getAccount(tx, clientId, row.account_id);
  const { name, structures } = await load(tx, clientId);
  const items = await tx.query<Approved & { undone: boolean }>(
    `select i.suggestion_id as id, i.action, ${UNDONE} as undone from export_items i join exports e on e.id = i.export_id where i.client_id = $1 and i.export_id = $2`,
    [clientId, id],
  );
  const open = items.filter((i) => !i.undone);
  const mine = new Set(open.map((i) => i.id));
  const baseName = `${slug(name)}-${slug(account.label)}-${today}-undo`;
  // Only what this file really added is taken back. A negative that was there before is left alone.
  const added = row.result.rows.flatMap((r) =>
    r.created && mine.has(r.id) ? [{ ...r.created, id: r.id }] : [],
  );
  const created = UNDO_CREATES[account.platform]?.({
    created: added,
    currency: account.currency,
    structure: structures.get(row.account_id) ?? null,
    baseName: `${baseName}-created`,
  });
  const waiting = new Set(created?.withheld.map((w) => w.id));
  const isBid = (i: Approved): boolean => i.action.type === 'bid';
  const clearsBids = account.platform === 'google' || account.platform === 'microsoft';
  const covered = open.filter((i) => {
    if (isBid(i))
      return (
        row.result.undo.length > 0 &&
        (clearsBids || row.result.rows.some((r) => r.id === i.id && r.from !== null))
      );
    return !waiting.has(i.id);
  });
  const byHand = open.filter((i) => isBid(i) && !covered.includes(i));
  const usesOldFile = covered.some((i) => isBid(i) || account.platform === 'google');
  const result: StoredResult = {
    files: [...(usesOldFile ? row.result.undo : []), ...(created?.files.map(store) ?? [])],
    undo: [],
    manual: row.result.manual
      .filter((m) => m.ids.some((x) => covered.some((i) => i.id === x)))
      .map((m) => ({
        ...m,
        title: `Remove: ${m.title}`,
        how: m.how.replace('paste these lines', 'remove these lines'),
      })),
    rows: created?.rows ?? [],
    withheld: [
      ...(created?.withheld ?? []),
      ...byHand.map((i) => ({
        id: i.id,
        reason: `"${i.action.type === 'bid' ? i.action.target : ''}" had no bid of its own before. Set it back by hand.`,
      })),
    ],
    notes: created?.notes ?? [],
  };
  if (covered.length === 0) {
    throw new ApiError(
      422,
      'nothing_to_undo',
      open.length === 0
        ? 'Everything in this file was already undone.'
        : `Download a new bulk file from ${account.label} and import it first. The IDs needed to undo this only exist there.`,
      { withheld: result.withheld },
    );
  }
  const [saved] = await tx.query<{ id: string }>(
    `insert into exports (agency_id, client_id, account_id, kind, undoes, created_by, created_by_name, result) values ($1, $2, $3, 'undo', $4, $5, $6, $7) returning id`,
    [
      scope.agencyId,
      clientId,
      row.account_id,
      id,
      scope.userId,
      scope.userName,
      JSON.stringify(result),
    ],
  );
  if (!saved) throw new Error('undo not created');
  await tx.query(
    `insert into export_items (agency_id, client_id, export_id, suggestion_id, action)
     select $1, $2, $3, r.id, r.action from jsonb_to_recordset($4::jsonb) as r(id uuid, action jsonb)`,
    [
      scope.agencyId,
      clientId,
      saved.id,
      JSON.stringify(covered.map(({ id, action }) => ({ id, action }))),
    ],
  );
  await record(tx, scope, [
    {
      clientId,
      type: 'undo_file',
      summary: `Made an undo file for ${account.label}`,
      detail: { exportId: saved.id, undoes: id },
    },
  ]);
  return saved;
}
