import { addDays, formatDay, spanDays } from '@negsift/engine';
import type { Fact, Platform } from '@negsift/engine';
import { ANY_PRODUCT } from '@negsift/formats';
import type { Entity } from '@negsift/formats';
import type { Scope, Sql } from './db.ts';
import { ApiError, notFound } from './errors.ts';
import { record } from './log.ts';

export interface AccountRow {
  readonly id: string;
  readonly client_id: string;
  readonly platform: Platform;
  readonly label: string;
  readonly currency: string;
  readonly time_zone: string;
}

export async function getAccount(
  tx: Sql,
  clientId: string,
  accountId: string,
): Promise<AccountRow> {
  const [row] = await tx.query<AccountRow>(
    'select id, client_id, platform, label, currency, time_zone from accounts where id = $1 and client_id = $2',
    [accountId, clientId],
  );
  if (!row) throw notFound('The ad account');
  return row;
}

export interface BeginImport {
  readonly accountId: string;
  readonly formatId: string;
  readonly fileName: string;
  readonly fileHash: string;
  readonly bytes: number;
  /** Import again although the same file is already in. */
  readonly again?: boolean;
}

export async function beginImport(
  tx: Sql,
  scope: Scope,
  clientId: string,
  input: BeginImport,
): Promise<{ id: string }> {
  const account = await getAccount(tx, clientId, input.accountId);
  const [same] = await tx.query<{ file_name: string; at: string }>(
    `select file_name, created_at::date::text as at from imports where client_id = $1 and account_id = $2 and file_hash = $3 and status = 'ready' limit 1`,
    [clientId, account.id, input.fileHash],
  );
  if (same && !input.again) {
    throw new ApiError(
      409,
      'duplicate',
      `This exact file was already imported on ${formatDay(same.at)} as "${same.file_name}".`,
    );
  }
  // Leftovers of an import that never finished, for instance because the page was closed.
  await tx.query(
    `delete from imports where client_id = $1 and status = 'open' and created_at < now() - interval '1 hour'`,
    [clientId],
  );
  const [row] = await tx.query<{ id: string }>(
    `insert into imports (agency_id, client_id, account_id, kind, format_id, file_name, file_hash, bytes, created_by)
     values ($1, $2, $3, 'report', $4, $5, $6, $7, $8) returning id`,
    [
      scope.agencyId,
      clientId,
      account.id,
      input.formatId,
      input.fileName.slice(0, 255),
      input.fileHash,
      input.bytes,
      scope.userId,
    ],
  );
  if (!row) throw new Error('import not created');
  return row;
}

export interface ImportRow {
  readonly row: number;
  readonly fact: Omit<Fact, 'platform' | 'account' | 'currency'>;
}

const openImport = async (
  tx: Sql,
  clientId: string,
  importId: string,
): Promise<{ account_id: string }> => {
  const [row] = await tx.query<{ account_id: string; status: string }>(
    'select account_id, status from imports where id = $1 and client_id = $2',
    [importId, clientId],
  );
  if (!row) throw notFound('The import');
  if (row.status !== 'open')
    throw new ApiError(409, 'finished', 'This import is already finished.');
  return row;
};

/** Condition for lines that count: finished imports only, and not replaced by a newer file. */
export const LIVE = `hidden_by is null and import_id in (select id from imports where status = 'ready')`;

interface StoredRow extends ImportRow {
  readonly importId: string;
}

/** Column arrays instead of one parameter per value, which is several times faster and has no size limit. */
export async function insertFacts(
  tx: Sql,
  agencyId: string,
  clientId: string,
  accountId: string,
  rows: readonly StoredRow[],
): Promise<void> {
  if (rows.length === 0) return;
  const column = <T>(pick: (r: StoredRow) => T): T[] => rows.map(pick);
  await tx.query(
    `insert into facts (agency_id, client_id, account_id, import_id, row, day, days, ad_product, campaign, ad_group, target,
       match_type, term, impressions, clicks, cost_micros, orders_milli, sales_micros)
     select $1::uuid, $2::uuid, $3::uuid, * from unnest($4::uuid[], $5::int[], $6::date[], $7::int[], $8::text[], $9::text[], $10::text[], $11::text[],
       $12::text[], $13::text[], $14::bigint[], $15::bigint[], $16::bigint[], $17::bigint[], $18::bigint[])`,
    [
      agencyId,
      clientId,
      accountId,
      column((r) => r.importId),
      column((r) => r.row),
      column((r) => r.fact.day),
      column((r) => r.fact.days),
      column((r) => r.fact.adProduct),
      column((r) => r.fact.campaign),
      column((r) => r.fact.adGroup),
      column((r) => r.fact.target),
      column((r) => r.fact.matchType),
      column((r) => r.fact.term),
      column((r) => r.fact.impressions),
      column((r) => r.fact.clicks),
      column((r) => r.fact.costMicros),
      column((r) => r.fact.ordersMilli),
      column((r) => r.fact.salesMicros),
    ],
  );
}

/** Stores a batch of lines, out of sight until the import is finished. */
export async function addRows(
  tx: Sql,
  scope: Scope,
  clientId: string,
  importId: string,
  rows: readonly ImportRow[],
  rejects: readonly { row: number; reason: string; text: string }[],
): Promise<void> {
  const { account_id } = await openImport(tx, clientId, importId);
  await insertFacts(
    tx,
    scope.agencyId,
    clientId,
    account_id,
    rows.map((r) => ({ ...r, importId })),
  );
  if (rejects.length > 0) {
    await tx.query(
      `insert into import_rejects (agency_id, client_id, import_id, row, reason, text)
       select $1::uuid, $2::uuid, $3::uuid, * from unnest($4::int[], $5::text[], $6::text[])`,
      [
        scope.agencyId,
        clientId,
        importId,
        rejects.map((r) => r.row),
        rejects.map((r) => r.reason.slice(0, 300)),
        rejects.map((r) => r.text.slice(0, 300)),
      ],
    );
  }
}

export interface FinishImport {
  readonly grain: 'day' | 'period';
  readonly statedCostMicros: number | null;
  readonly warnings: readonly string[];
  readonly rows: number;
  /** What to do with an earlier report that only partly overlaps this one. */
  readonly overlap?: 'replace';
}

interface Earlier {
  readonly id: string;
  readonly file_name: string;
  readonly grain: 'day' | 'period';
  readonly from: string;
  readonly to: string;
  readonly products: string[];
}

const product = (name: string): string => name.toLowerCase().replace(/ campaigns?$/, '');
const anyProduct = (products: readonly string[]): boolean => products.includes(ANY_PRODUCT);

/** The products in `old` that `newer` also covers. Null means all of them, because one of the files doesn't say. */
function sharedProducts(
  old: readonly string[],
  newer: readonly string[],
): readonly string[] | null {
  if (anyProduct(old) || anyProduct(newer)) return null;
  const wanted = new Set(newer.map(product));
  return old.filter((p) => wanted.has(product(p)));
}
const overlaps = (old: Earlier, products: readonly string[]): boolean =>
  sharedProducts(old.products, products)?.length !== 0;

/** Hides the lines of an older file that a newer one replaces: same product, and any day in common. */
async function hide(
  tx: Sql,
  old: Earlier,
  newer: Omit<Earlier, 'file_name' | 'grain'>,
): Promise<void> {
  await tx.query(
    `update facts set hidden_by = $2 where import_id = $1 and hidden_by is null and day <= $4 and day + days - 1 >= $3
       and ($5::text[] is null or ad_product = any ($5::text[]))`,
    [old.id, newer.id, newer.from, newer.to, sharedProducts(old.products, newer.products)],
  );
}

export interface Finished {
  readonly accepted: number;
  readonly from: string;
  readonly to: string;
  readonly replaced: readonly {
    readonly fileName: string;
    readonly from: string;
    readonly to: string;
  }[];
  readonly gapDays: number;
}

/**
 * Makes an import visible. The newest file wins for any day it covers, because platforms keep
 * correcting recent days. Two summaries that overlap only in part can't be split by day, so a person decides.
 */
export async function finishImport(
  tx: Sql,
  scope: Scope,
  clientId: string,
  importId: string,
  input: FinishImport,
): Promise<Finished> {
  const { account_id } = await openImport(tx, clientId, importId);
  await tx.query('select pg_advisory_xact_lock(hashtext($1))', [`import:${account_id}`]);
  const [found] = await tx.query<{
    from: string | null;
    to: string | null;
    accepted: number;
    cost: number;
    products: string[];
    rejected: number;
  }>(
    `select min(day)::text as from, max(day + days - 1)::text as to, count(*)::int as accepted, coalesce(sum(cost_micros), 0)::bigint as cost,
       coalesce(array_agg(distinct ad_product), '{}') as products,
       (select count(*)::int from import_rejects where import_id = $1) as rejected
     from facts where import_id = $1`,
    [importId],
  );
  if (!found?.from || !found.to) {
    const [why] = await tx.query<{ reason: string }>(
      'select reason from import_rejects where import_id = $1 group by reason order by count(*) desc limit 1',
      [importId],
    );
    throw new ApiError(
      422,
      'no_rows',
      `None of the lines could be read, so nothing was imported.${why ? ` ${why.reason}` : ''}`,
    );
  }
  const { from, to } = found;

  if (input.grain === 'period') {
    await tx.query(
      'update facts set day = $2, days = $3 where import_id = $1 and (day <> $2 or days <> $3)',
      [importId, from, spanDays(from, to)],
    );
  }
  const earlier = (
    await tx.query<Earlier>(
      `select id, file_name, grain, range_from::text as from, range_to::text as to, products from imports
       where account_id = $1 and kind = 'report' and status = 'ready' and range_from <= $3 and range_to >= $2 order by finished_seq`,
      [account_id, from, to],
    )
  ).filter((e) => overlaps(e, found.products));

  // A line that covers several days can't be cut where the new file starts or ends.
  const cut = await tx.query<{ import_id: string }>(
    `select distinct import_id from facts
     where import_id = any ($1::uuid[]) and hidden_by is null and days > 1 and day <= $3 and day + days - 1 >= $2 and (day < $2 or day + days - 1 > $3)`,
    [earlier.map((e) => e.id), from, to],
  );
  // A file that could only be read in part must not quietly take the place of a complete one.
  if (earlier.length > 0 && found.rejected > found.accepted * 0.05 && input.overlap !== 'replace') {
    throw new ApiError(
      409,
      'partial_overlap',
      `${found.rejected} of the ${found.rejected + found.accepted} lines in this file could not be read, and it covers days that "${earlier[0]?.file_name}" already has. Replacing would lose those lines.`,
      { files: earlier.map((p) => ({ fileName: p.file_name, from: p.from, to: p.to })) },
    );
  }
  const partly = earlier.filter((e) => cut.some((c) => c.import_id === e.id));
  if (partly.length > 0 && input.overlap !== 'replace') {
    const [first] = partly;
    throw new ApiError(
      409,
      'partial_overlap',
      `"${first?.file_name}" has ${first?.grain === 'period' ? `one total for ${formatDay(first.from)} to ${formatDay(first.to)}` : 'weekly lines'} that overlap${first?.grain === 'period' ? 's' : ''} this file in part. Keeping both would count some days twice. Replacing leaves out the older lines that overlap.`,
      { files: partly.map((p) => ({ fileName: p.file_name, from: p.from, to: p.to })) },
    );
  }
  for (const e of earlier) await hide(tx, e, { id: importId, from, to, products: found.products });
  await tx.query(
    `update imports set status = 'ready', finished_seq = nextval('import_finish'), grain = $2, range_from = $3, range_to = $4, products = $5, rows = $6, accepted = $7, rejected = $8,
       cost_micros = $9, stated_cost_micros = $10, warnings = $11 where id = $1`,
    [
      importId,
      input.grain,
      from,
      to,
      found.products,
      input.rows,
      found.accepted,
      found.rejected,
      found.cost,
      input.statedCostMicros,
      JSON.stringify(input.warnings),
    ],
  );
  const [before] = await tx.query<{ to: string | null }>(
    `select max(range_to)::text as to from imports where account_id = $1 and kind = 'report' and status = 'ready' and id <> $2 and range_to < $3`,
    [account_id, importId, from],
  );
  const [row] = await tx.query<{ file_name: string }>(
    'select file_name from imports where id = $1',
    [importId],
  );
  const replaced = earlier.map((e) => ({ fileName: e.file_name, from: e.from, to: e.to }));
  await record(tx, scope, [
    {
      clientId,
      type: 'import',
      summary: `Imported "${row?.file_name}", ${found.accepted.toLocaleString('en-US')} lines from ${formatDay(from)} to ${formatDay(to)}`,
      detail: { importId, rejected: found.rejected, replaced: replaced.map((r) => r.fileName) },
    },
  ]);
  const gapDays = before?.to && before.to < addDays(from, -1) ? spanDays(before.to, from) - 2 : 0;
  return { accepted: found.accepted, from, to, replaced, gapDays };
}

/** Takes an import out and brings back whatever it had replaced. */
export async function removeImport(
  tx: Sql,
  scope: Scope,
  clientId: string,
  importId: string,
): Promise<void> {
  const [row] = await tx.query<{
    file_name: string;
    account_id: string;
    status: string;
    kind: string;
  }>('select file_name, account_id, status, kind from imports where id = $1 and client_id = $2', [
    importId,
    clientId,
  ]);
  if (!row) throw notFound('The import');
  await tx.query('delete from imports where id = $1', [importId]);
  if (row.status !== 'ready' || row.kind !== 'report') return;
  await tx.query('update facts set hidden_by = null where account_id = $1 and hidden_by = $2', [
    row.account_id,
    importId,
  ]);
  // Something newer may cover the days that just came back, so the order of files is played again.
  const files = await tx.query<Earlier>(
    `select id, file_name, grain, range_from::text as from, range_to::text as to, products from imports
     where account_id = $1 and kind = 'report' and status = 'ready' order by finished_seq`,
    [row.account_id],
  );
  for (const [i, e] of files.entries()) {
    // Newest first, so each line ends up hidden by the last file that covers it.
    for (const newer of files.slice(i + 1).reverse()) {
      if (newer.from <= e.to && newer.to >= e.from && overlaps(e, newer.products))
        await hide(tx, e, newer);
    }
  }
  await record(tx, scope, [
    {
      clientId,
      type: 'import_removed',
      summary: `Removed the import "${row.file_name}"`,
      detail: { importId },
    },
  ]);
}

/** Replaces what is known about an account's campaigns, keywords, negatives and bids. */
export async function saveSetup(
  tx: Sql,
  scope: Scope,
  clientId: string,
  input: {
    accountId: string;
    fileName: string;
    fileHash: string;
    bytes: number;
    entities: readonly Entity[];
  },
): Promise<{ id: string }> {
  const account = await getAccount(tx, clientId, input.accountId);
  await tx.query(`delete from imports where account_id = $1 and kind = 'setup'`, [account.id]);
  const [row] = await tx.query<{ id: string }>(
    `insert into imports (agency_id, client_id, account_id, kind, status, format_id, file_name, file_hash, bytes, rows, accepted, created_by)
     values ($1, $2, $3, 'setup', 'ready', 'setup', $4, $5, $6, $7, $7, $8) returning id`,
    [
      scope.agencyId,
      clientId,
      account.id,
      input.fileName.slice(0, 255),
      input.fileHash,
      input.bytes,
      input.entities.length,
      scope.userId,
    ],
  );
  if (!row) throw new Error('setup not created');
  for (let i = 0; i < input.entities.length; i += 5000) {
    await tx.query(
      `insert into entities (agency_id, client_id, account_id, import_id, data)
       select $1::uuid, $2::uuid, $3::uuid, $4::uuid, value from jsonb_array_elements($5::jsonb)`,
      [
        scope.agencyId,
        clientId,
        account.id,
        row.id,
        JSON.stringify(input.entities.slice(i, i + 5000)),
      ],
    );
  }
  await record(tx, scope, [
    {
      clientId,
      type: 'setup',
      summary: `Imported the account setup for ${account.label} from "${input.fileName}"`,
      detail: { entities: input.entities.length },
    },
  ]);
  return row;
}

export const listImports = (tx: Sql, clientId: string): Promise<Record<string, unknown>[]> =>
  tx.query(
    `select i.id, i.kind, i.account_id as "accountId", a.label as account, a.platform, a.currency, i.file_name as "fileName", i.format_id as "formatId", i.grain,
       i.range_from::text as from, i.range_to::text as to, i.rows, i.accepted, i.rejected, i.cost_micros as "costMicros", i.stated_cost_micros as "statedCostMicros",
       i.warnings, i.created_at as at,
       coalesce((select count(*)::int from facts f where f.import_id = i.id and f.hidden_by is not null), 0) as replaced
     from imports i join accounts a on a.id = i.account_id where i.client_id = $1 and i.status = 'ready' order by i.seq desc limit 200`,
    [clientId],
  );
