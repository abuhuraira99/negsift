import { formatMoney, money, spanDays } from '@negsift/engine';
import type { AccountSummary, Action, DriftAlert, Finding } from '@negsift/engine';
import { writeXlsx } from '@negsift/formats';
import type { CellValue } from '@negsift/formats';
import { getAccounts, getSettings } from './analysis.ts';
import { getChecks } from './checks.ts';
import type { Sql } from './db.ts';
import { getQueue } from './decisions.ts';
import type { QueueRow } from './decisions.ts';
import { ApiError } from './errors.ts';

/** Everything worth doing in an account, in the order to do it. Written from the queue and the checks as they stand. */

export interface AuditItem {
  readonly week: 1 | 2 | 3 | 4;
  readonly what: string;
  readonly subject: string;
  readonly where: string;
  readonly from: string;
  readonly to: string;
  readonly weeklyMicros: number | null;
  readonly currency: string;
  readonly account: string;
  readonly confidence: number | null;
  readonly why: string;
}
export interface Audit {
  readonly client: string;
  readonly from: string;
  readonly to: string;
  readonly accounts: readonly {
    readonly label: string;
    readonly currency: string;
    readonly costMicros: number;
    readonly salesMicros: number;
    readonly ordersMilli: number;
    /** What the searches suggested for blocking cost a week. */
    readonly wasteWeeklyMicros: number;
    readonly spendWeeklyMicros: number;
    readonly noOrderMicros: number;
  }[];
  readonly items: readonly AuditItem[];
  readonly tracking: readonly Finding[] | null;
  readonly amazon: readonly Finding[];
  readonly jumps: readonly { readonly campaign: string; readonly reason: string }[];
  readonly watching: number;
}

const STOPS: ReadonlySet<string> = new Set(['block', 'block_phrase', 'compete']);
/** Stopping losses comes first, then paying less, then growing what sells. */
const weekOf = (row: QueueRow, action: Action): 1 | 2 | 3 => {
  if (row.kind === 'block' || row.kind === 'block_phrase') return row.confidence >= 0.95 ? 1 : 2;
  if (row.kind === 'compete') return 2;
  if (action.type === 'bid') return (action.fromMicros ?? 0) > action.toMicros ? 2 : 3;
  return 3;
};
const NAMES: Record<string, string> = {
  block: 'Block the search',
  block_phrase: 'Block the word',
  compete: 'Keep one campaign',
  promote: 'Add as an exact keyword',
};

export async function getAudit(tx: Sql, clientId: string): Promise<Audit> {
  const { name } = await getSettings(tx, clientId);
  const accounts = await getAccounts(tx, clientId);
  const [run] = await tx.query<{
    result: { accounts: AccountSummary[]; drift: DriftAlert[]; watch: unknown[] };
  }>('select result from runs where client_id = $1 order by seq desc limit 1', [clientId]);
  if (!run || run.result.accounts.length === 0)
    throw new ApiError(422, 'no_data', 'Import a search term report first.');
  const { result } = run;
  const queue = await getQueue(tx, clientId, ['open', 'recommended', 'approved']);
  const checks = await getChecks(tx, clientId);
  const labels = new Map(accounts.map((a) => [a.id, a.label]));

  const items = queue.map((row): AuditItem => {
    const action = row.edited ?? row.data.action;
    const { currency } = row.data;
    const cash = (micros: number): string => formatMoney(money(micros, currency));
    const place =
      action.type === 'negative'
        ? action.places.map((p) => [p.campaign, p.adGroup].filter(Boolean).join(' / ')).join('; ')
        : [action.campaign, action.adGroup].filter(Boolean).join(' / ') || 'Choose a campaign';
    return {
      week: weekOf(row, action),
      what:
        NAMES[row.kind] ??
        (action.type === 'bid' && (action.fromMicros ?? 0) > action.toMicros
          ? 'Lower the bid'
          : 'Raise the bid'),
      subject: row.subject,
      where: place,
      from: action.type === 'bid' && action.fromMicros !== null ? cash(action.fromMicros) : '',
      to:
        action.type === 'negative'
          ? `Negative ${action.match}`
          : cash(action.type === 'bid' ? action.toMicros : action.bidMicros),
      weeklyMicros: row.weekly_micros,
      currency,
      account: labels.get(row.account_id) ?? '',
      confidence: row.confidence,
      why: row.data.reason,
    };
  });
  const fromFinding =
    (week: 1 | 3, account: string, currency: string) =>
    (f: Finding): AuditItem[] =>
      f.fix && f.level !== 'good'
        ? [
            {
              week,
              what: week === 1 ? 'Repair the tracking' : 'Follow up',
              subject: f.title,
              where: account,
              from: '',
              to: f.fix,
              weeklyMicros: null,
              currency,
              account,
              confidence: null,
              why: f.detail,
            },
          ]
        : [];
  const currency = accounts[0]?.currency ?? 'USD';
  const all = [
    ...(checks.tracking?.findings.flatMap(fromFinding(1, 'Shop', currency)) ?? []),
    ...items,
    ...checks.amazon.flatMap((a) => a.findings.flatMap(fromFinding(3, a.label, a.currency))),
    ...(checks.meta?.findings.flatMap(fromFinding(3, 'Meta', checks.meta.currency)) ?? []),
  ].sort((a, b) => a.week - b.week);

  const first = result.accounts.reduce(
    (d, a) => (a.from < d ? a.from : d),
    result.accounts[0]?.from ?? '',
  );
  const last = result.accounts.reduce((d, a) => (a.to > d ? a.to : d), first);
  return {
    client: name,
    from: first,
    to: last,
    accounts: result.accounts.map((a) => {
      const weeks = Math.max(1, spanDays(a.from, a.to) / 7);
      return {
        label: labels.get(a.account) ?? '',
        currency: a.currency,
        costMicros: a.totals.costMicros,
        salesMicros: a.totals.salesMicros,
        ordersMilli: a.totals.ordersMilli,
        spendWeeklyMicros: Math.round(a.totals.costMicros / weeks),
        wasteWeeklyMicros: queue
          .filter((r) => r.account_id === a.account && STOPS.has(r.kind))
          .reduce((n, r) => n + r.weekly_micros, 0),
        noOrderMicros: a.noOrderMicros,
      };
    }),
    items: all,
    tracking: checks.tracking?.findings ?? null,
    amazon: checks.amazon.flatMap((a) => a.findings),
    jumps: result.drift.map((d) => ({ campaign: d.campaign, reason: d.reason })),
    watching: result.watch.length,
  };
}

const PLAN: Record<number, string> = {
  1: 'Week 1: repair and stop',
  2: 'Week 2: pay less',
  3: 'Week 3: grow what sells',
  4: 'Week 4: compare',
};

/** The same list as a workbook, one line per job, for whoever does the work. */
export function fixList(audit: Audit): Uint8Array {
  const rows: (readonly CellValue[])[] = [
    [
      'When',
      'Account',
      'Do this',
      'Search, keyword or topic',
      'Where',
      'Now',
      'Change to',
      'Money a week',
      'Currency',
      'How sure',
      'Why',
      'Done',
    ],
    ...audit.items.map((i) => [
      PLAN[i.week] ?? '',
      i.account,
      i.what,
      i.subject,
      i.where,
      i.from,
      i.to,
      i.weeklyMicros === null ? '' : { number: (i.weeklyMicros / 1e6).toFixed(2) },
      i.weeklyMicros === null ? '' : i.currency,
      i.confidence === null ? '' : `${Math.min(99, Math.round(i.confidence * 100))}%`,
      i.why,
      '',
    ]),
  ];
  return writeXlsx([{ name: 'Fix list', rows }]);
}
