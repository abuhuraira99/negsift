import { addDays, pace, scoreCampaign, weekStart } from '@negsift/engine';
import type { ExtraOf, Numbers, Pace, Step } from '@negsift/engine';
import { getAccounts, getSettings } from './analysis.ts';
import type { Scope, Sql } from './db.ts';
import { LIVE } from './imports.ts';
import { record } from './log.ts';

/** One step for each campaign this week, what was missed last week, and whether the month's budget holds. */

const WINDOW = 28;

export interface ScoreRow extends Numbers {
  /** An ad account, or 'meta'. */
  readonly source: string;
  readonly label: string;
  readonly currency: string;
  readonly campaign: string;
  readonly step: Step;
  readonly ratio: number | null;
  readonly doneBy: string | null;
}
export interface Scorecard {
  readonly week: string | null;
  readonly to: string | null;
  readonly rows: readonly ScoreRow[];
  /** Due a week earlier, not marked as done, and still due. */
  readonly missed: readonly {
    readonly source: string;
    readonly label: string;
    readonly campaign: string;
    readonly step: Step;
  }[];
  readonly pacing: readonly ({
    readonly source: string;
    readonly label: string;
    readonly currency: string;
    readonly month: string;
    readonly spentMicros: number;
  } & { readonly pace: Pace | null })[];
}

const EMPTY: Numbers = { clicks: 0, costMicros: 0, ordersMilli: 0, salesMicros: 0 };
const sum = (list: readonly Numbers[]): Numbers =>
  list.reduce(
    (a, b) => ({
      clicks: a.clicks + b.clicks,
      costMicros: a.costMicros + b.costMicros,
      ordersMilli: a.ordersMilli + b.ordersMilli,
      salesMicros: a.salesMicros + b.salesMicros,
    }),
    EMPTY,
  );
const monthEnd = (day: string): string =>
  addDays(`${addDays(`${day.slice(0, 7)}-28`, 5).slice(0, 7)}-01`, -1);

export async function getScorecard(tx: Sql, clientId: string): Promise<Scorecard> {
  const { settings } = await getSettings(tx, clientId);
  const accounts = await getAccounts(tx, clientId);
  const [stored] = await tx.query<{ data: ExtraOf<'meta'> }>(
    `select data from extras where client_id = $1 and kind = 'meta'`,
    [clientId],
  );
  const meta = stored?.data.rows.some((r) => r.day !== null) ? stored.data : null;

  /** Campaigns of each source for the four weeks that end on a day. */
  const at = async (
    source: string,
    end: string,
  ): Promise<readonly (Numbers & { campaign: string })[]> => {
    const from = addDays(end, 1 - WINDOW);
    if (source === 'meta')
      return [
        ...Map.groupBy(
          (meta?.rows ?? []).filter((r) => r.day !== null && r.day >= from && r.day <= end),
          (r) => r.campaign,
        ),
      ].map(([campaign, rows]) => ({ campaign, ...sum(rows) }));
    const rows = await tx.query<{
      campaign: string;
      clicks: number;
      cost: number;
      orders: number;
      sales: number;
    }>(
      `select campaign, sum(clicks)::bigint as clicks, sum(cost_micros)::bigint as cost, sum(orders_milli)::bigint as orders,
         sum(sales_micros)::bigint as sales
       from facts where account_id = $1 and day >= $2 and day + days - 1 <= $3 and ${LIVE} group by 1`,
      [source, from, end],
    );
    return rows.map((r) => ({
      campaign: r.campaign,
      clicks: Number(r.clicks),
      costMicros: Number(r.cost),
      ordersMilli: Number(r.orders),
      salesMicros: Number(r.sales),
    }));
  };
  const score = (list: readonly (Numbers & { campaign: string })[]) => {
    const whole = sum(list);
    return list.map((n) => ({ ...n, ...scoreCampaign(n.campaign, n, whole, settings) }));
  };

  const spans = await tx.query<{ account_id: string; last: string }>(
    `select account_id, max(day + days - 1)::text as last from facts where client_id = $1 and ${LIVE} group by 1`,
    [clientId],
  );
  const sources = [
    ...accounts.flatMap((a) => {
      const last = spans.find((s) => s.account_id === a.id)?.last;
      return last ? [{ source: a.id, label: a.label, currency: a.currency, last }] : [];
    }),
    ...(meta
      ? [
          {
            source: 'meta',
            label: 'Meta',
            currency: meta.currency ?? accounts[0]?.currency ?? 'USD',
            last: meta.rows.reduce((d, r) => (r.day && r.day > d ? r.day : d), ''),
          },
        ]
      : []),
  ];
  if (sources.length === 0) return { week: null, to: null, rows: [], missed: [], pacing: [] };
  const to = sources.reduce((d, s) => (s.last > d ? s.last : d), '');
  const week = weekStart(to);
  const before = addDays(week, -7);
  const done = await tx.query<{ week: string; source: string; campaign: string; by: string }>(
    'select week::text, source, campaign, done_by as by from scores where client_id = $1 and week in ($2, $3)',
    [clientId, week, before],
  );
  const doneIn = (w: string, source: string, campaign: string): string | null =>
    done.find((d) => d.week === w && d.source === source && d.campaign === campaign)?.by ?? null;

  const rows: ScoreRow[] = [];
  const missed: Scorecard['missed'][number][] = [];
  const pacing: Scorecard['pacing'][number][] = [];
  for (const s of sources) {
    const now = score(await at(s.source, s.last));
    const then = score(await at(s.source, addDays(s.last, -7)));
    for (const n of now) {
      const { source, label, currency } = s;
      rows.push({
        source,
        label,
        currency,
        ...n,
        doneBy: doneIn(week, source, n.campaign),
      });
      const old = then.find((t) => t.campaign === n.campaign);
      if (
        old &&
        old.step === n.step &&
        (n.step === 'lower' || n.step === 'stop') &&
        !doneIn(before, source, n.campaign)
      )
        missed.push({ source, label, campaign: n.campaign, step: n.step });
    }
    const month = `${s.last.slice(0, 7)}-01`;
    const spent =
      s.source === 'meta'
        ? (meta?.rows ?? [])
            .filter((r) => r.day !== null && r.day >= month)
            .reduce((n, r) => n + r.costMicros, 0)
        : Number(
            (
              await tx.query<{ spent: number }>(
                // A weekly line that crosses the first of the month counts by its days.
                `select coalesce(sum(cost_micros * (day + days - greatest(day, $2::date)) / days), 0)::bigint as spent
                 from facts where account_id = $1 and day + days - 1 >= $2 and ${LIVE}`,
                [s.source, month],
              )
            )[0]?.spent ?? 0,
          );
    const budget = settings.budgets?.[s.source];
    const recent = sum(now).costMicros / WINDOW;
    const left = Math.round((Date.parse(monthEnd(month)) - Date.parse(s.last)) / 86_400_000);
    pacing.push({
      source: s.source,
      label: s.label,
      currency: s.currency,
      month: month.slice(0, 7),
      spentMicros: spent,
      pace: budget ? pace(spent, budget, recent, left) : null,
    });
  }
  const ORDER: Record<Step, number> = { stop: 0, lower: 1, raise: 2, wait: 3, hold: 4 };
  return {
    week,
    to,
    rows: rows.sort((a, b) => ORDER[a.step] - ORDER[b.step] || b.costMicros - a.costMicros),
    missed,
    pacing,
  };
}

export async function markScore(
  tx: Sql,
  scope: Scope,
  clientId: string,
  input: {
    readonly week: string;
    readonly source: string;
    readonly campaign: string;
    readonly step: 'raise' | 'lower' | 'stop';
    readonly done: boolean;
  },
): Promise<void> {
  const { week, source, campaign, step } = input;
  if (input.done)
    await tx.query(
      `insert into scores (agency_id, client_id, week, source, campaign, step, done_by) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (client_id, week, source, campaign) do update set step = excluded.step, done_by = excluded.done_by, done_at = now()`,
      [scope.agencyId, clientId, week, source, campaign, step, scope.userName],
    );
  else
    await tx.query(
      'delete from scores where client_id = $1 and week = $2 and source = $3 and campaign = $4',
      [clientId, week, source, campaign],
    );
  const words = { raise: 'Raised the budget of', lower: 'Lowered', stop: 'Stopped' } as const;
  await record(tx, scope, [
    {
      clientId,
      type: 'score',
      summary: input.done
        ? `${words[step]} "${campaign}"`
        : `Took back the step for "${campaign}" in the week of ${week}`,
      detail: { week, source, step },
    },
  ]);
}
