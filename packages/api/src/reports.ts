import { addDays, emptyTotals, formatDay, spanDays } from '@negsift/engine';
import type { AccountSummary, Goal, Platform, Totals, WatchItem } from '@negsift/engine';
import { getAccounts, getSettings } from './analysis.ts';
import type { Scope, Sql } from './db.ts';
import { STATUS } from './decisions.ts';
import { LIVE } from './imports.ts';
import { ApiError, notFound } from './errors.ts';
import { record } from './log.ts';
import { getResults } from './results.ts';
import type { Result } from './results.ts';

/** A client report is a snapshot. Later imports never change what a client has already read. */
export interface ReportData {
  readonly client: string;
  readonly agency: string;
  readonly logo: string | null;
  readonly sample: boolean;
  readonly goal: Goal;
  readonly from: string;
  readonly to: string;
  readonly accounts: readonly {
    readonly platform: Platform;
    readonly label: string;
    readonly currency: string;
    readonly now: Totals;
    /** Spend in rows that cover several days and cross an edge of the period. Not in the numbers above. */
    readonly cutMicros?: number;
    /** The same number of days just before. Null when those days were not imported. */
    readonly before: Totals | null;
    readonly weeks: readonly {
      readonly week: string;
      readonly costMicros: number;
      readonly salesMicros: number;
      readonly ordersMilli: number;
    }[];
    /** Spend the tool is confident was wasted, over its evidence period. */
    readonly wasteMicros: number;
    readonly wasteFrom: string | null;
    readonly wasteTo: string | null;
  }[];
  readonly changes: readonly Result[];
  readonly pending: number;
  readonly watch: readonly {
    readonly term: string;
    readonly account: string;
    readonly currency: string;
    readonly costMicros: number;
    readonly clicks: number;
  }[];
}

export interface ReportNotes {
  readonly intro?: string;
  readonly next?: string;
}

const WATCHED = 4;

export async function buildReport(
  tx: Sql,
  clientId: string,
  from: string,
  to: string,
  agency: { name: string; logo: string | null; is_sample: boolean },
): Promise<ReportData> {
  const { name, settings } = await getSettings(tx, clientId);
  const accounts = await getAccounts(tx, clientId);
  const length = spanDays(from, to);
  const beforeFrom = addDays(from, -length);
  const sums = await tx.query<{
    account_id: string;
    now: boolean;
    impressions: number;
    clicks: number;
    cost: number;
    orders: number;
    sales: number;
  }>(
    `select account_id, day >= $3 as now, sum(impressions)::bigint as impressions, sum(clicks)::bigint as clicks, sum(cost_micros)::bigint as cost,
       sum(orders_milli)::bigint as orders, sum(sales_micros)::bigint as sales
     from facts where client_id = $1 and ${LIVE} and ((day >= $3 and day + days - 1 <= $4) or (day >= $2 and day + days - 1 < $3)) group by 1, 2`,
    [clientId, beforeFrom, from, to],
  );
  // A weekly row that starts before the period or ends after it can't be split, so it is left out and said so.
  const cut = await tx.query<{ account_id: string; cost: number }>(
    `select account_id, sum(cost_micros)::bigint as cost from facts
     where client_id = $1 and ${LIVE} and day <= $3 and day + days - 1 >= $2 and not (day >= $2 and day + days - 1 <= $3) group by 1`,
    [clientId, from, to],
  );
  const covered = await tx.query<{ account_id: string; first: string }>(
    `select account_id, min(range_from)::text as first from imports where client_id = $1 and kind = 'report' and status = 'ready' group by 1`,
    [clientId],
  );
  const weeks = await tx.query<{
    account_id: string;
    week: string;
    cost: number;
    sales: number;
    orders: number;
  }>(
    `select account_id, ($3::date - 6 - 7 * (($3::date - (day + days - 1)) / 7))::text as week, sum(cost_micros)::bigint as cost, sum(sales_micros)::bigint as sales, sum(orders_milli)::bigint as orders
     from facts where client_id = $1 and ${LIVE} and days <= 7 and day >= $2 and day + days - 1 <= $3 group by 1, 2 order by 2`,
    [clientId, addDays(to, -83), to],
  );
  const [run] = await tx.query<{ result: { accounts: AccountSummary[]; watch: WatchItem[] } }>(
    'select result from runs where client_id = $1 order by seq desc limit 1',
    [clientId],
  );
  const [pending] = await tx.query<{ n: number }>(
    `select count(*)::int as n from suggestions where client_id = $1 and ${STATUS} in ('open', 'recommended', 'approved', 'exported')`,
    [clientId],
  );
  const totals = (id: string, now: boolean): Totals | null => {
    const s = sums.find((r) => r.account_id === id && r.now === now);
    return s
      ? {
          impressions: s.impressions,
          clicks: s.clicks,
          costMicros: s.cost,
          ordersMilli: s.orders,
          salesMicros: s.sales,
        }
      : null;
  };
  const results = await getResults(tx, clientId);
  return {
    client: name,
    agency: agency.name,
    logo: agency.logo,
    sample: agency.is_sample,
    goal: settings.goal,
    from,
    to,
    accounts: accounts.map((a) => {
      const summary = run?.result.accounts.find((s) => s.account === a.id);
      const first = covered.find((c) => c.account_id === a.id)?.first;
      return {
        platform: a.platform,
        label: a.label,
        currency: a.currency,
        now: totals(a.id, true) ?? emptyTotals(),
        cutMicros: cut.find((x) => x.account_id === a.id)?.cost ?? 0,
        before: first && first <= beforeFrom ? totals(a.id, false) : null,
        weeks: weeks
          .filter((w) => w.account_id === a.id)
          .map((w) => ({
            week: w.week,
            costMicros: w.cost,
            salesMicros: w.sales,
            ordersMilli: w.orders,
          })),
        wasteMicros: summary?.wasteMicros ?? 0,
        wasteFrom: summary?.from ?? null,
        wasteTo: summary?.to ?? null,
      };
    }),
    changes: results.filter((r) => !r.undone && r.uploadedOn >= beforeFrom && r.uploadedOn <= to),
    pending: pending?.n ?? 0,
    // The largest few of each account. Amounts in different currencies can't share one ranking.
    watch: accounts
      .flatMap((a) => (run?.result.watch ?? []).filter((w) => w.account === a.id).slice(0, WATCHED))
      .map((w) => ({
        term: w.term,
        account: accounts.find((a) => a.id === w.account)?.label ?? '',
        currency: w.currency,
        costMicros: w.totals.costMicros,
        clicks: w.totals.clicks,
      })),
  };
}

export async function createReport(
  tx: Sql,
  scope: Scope,
  clientId: string,
  from: string,
  to: string,
  agency: { name: string; logo: string | null; is_sample: boolean },
): Promise<{ id: string }> {
  if (to < from || spanDays(from, to) > 366)
    throw new ApiError(
      422,
      'bad_range',
      'Choose a period of up to a year that ends after it starts.',
    );
  const data = await buildReport(tx, clientId, from, to, agency);
  if (data.accounts.every((a) => a.now.clicks === 0))
    throw new ApiError(422, 'no_data', 'Nothing was imported for this period yet.');
  const [row] = await tx.query<{ id: string }>(
    'insert into reports (agency_id, client_id, range_from, range_to, data) values ($1, $2, $3, $4, $5) returning id',
    [scope.agencyId, clientId, from, to, JSON.stringify(data)],
  );
  if (!row) throw new Error('report not created');
  await record(tx, scope, [
    {
      clientId,
      type: 'report',
      summary: `Started a client report for ${formatDay(from)} to ${formatDay(to)}`,
      detail: { reportId: row.id },
    },
  ]);
  return row;
}

export const listReports = (
  tx: Sql,
  clientId: string,
  publishedOnly: boolean,
): Promise<Record<string, unknown>[]> =>
  tx.query(
    `select id, range_from::text as from, range_to::text as to, published_at as "publishedAt", created_at as at from reports
     where client_id = $1 and ($2 = false or published_at is not null) order by created_at desc limit 100`,
    [clientId, publishedOnly],
  );

export async function getReport(
  tx: Sql,
  clientId: string,
  id: string,
  publishedOnly: boolean,
): Promise<Record<string, unknown>> {
  const [row] = await tx.query(
    'select id, data, notes, published_at as "publishedAt" from reports where client_id = $1 and id = $2 and ($3 = false or published_at is not null)',
    [clientId, id, publishedOnly],
  );
  if (!row) throw notFound('The report');
  return row;
}

export async function updateReport(
  tx: Sql,
  scope: Scope,
  clientId: string,
  id: string,
  change: { notes?: ReportNotes; publish?: boolean },
): Promise<void> {
  const [row] = await tx.query<{ published_at: string | null }>(
    'select published_at from reports where client_id = $1 and id = $2 for update',
    [clientId, id],
  );
  if (!row) throw notFound('The report');
  if (row.published_at)
    throw new ApiError(409, 'published', 'This report was sent. Make a new one to change it.');
  if (change.notes)
    await tx.query('update reports set notes = $3 where client_id = $1 and id = $2', [
      clientId,
      id,
      JSON.stringify(change.notes),
    ]);
  if (change.publish) {
    await tx.query('update reports set published_at = now() where client_id = $1 and id = $2', [
      clientId,
      id,
    ]);
    await record(tx, scope, [
      {
        clientId,
        type: 'publish',
        summary: 'Shared a report with the client',
        detail: { reportId: id },
      },
    ]);
  }
}
