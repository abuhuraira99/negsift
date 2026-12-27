import {
  clickCost,
  createProtector,
  formatDay,
  formatMoney,
  money,
  negativeBlocks,
  normaliseTerm,
} from '@negsift/engine';
import type { Action, ClientSettings, Suggestion } from '@negsift/engine';
import { getSettings } from './analysis.ts';
import type { Scope, Sql } from './db.ts';
import { ApiError, notFound } from './errors.ts';
import { record } from './log.ts';
import type { LogEntry } from './log.ts';
import { allow, can } from './security.ts';

export type Status =
  'open' | 'recommended' | 'approved' | 'rejected' | 'snoozed' | 'exported' | 'uploaded' | 'gone';

export interface QueueRow {
  readonly id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly subject: string;
  readonly status: Status;
  readonly weekly_micros: number;
  readonly cost_micros: number;
  readonly confidence: number;
  readonly data: Suggestion;
  readonly edited: Action | null;
  readonly note: string;
  readonly snooze_until: string | null;
  /** Changes when the action or its evidence does. An approval names the version the person was looking at. */
  readonly version: string;
}

/** A suggestion that was put off is open again from its day on, also when no new file arrived. */
export const STATUS = `case when status = 'snoozed' and snooze_until <= current_date then 'open' else status end`;
const COLUMNS = `id, account_id, kind, subject, ${STATUS} as status, weekly_micros, cost_micros, confidence, data, edited, note, snooze_until::text,
  md5(coalesce(edited, data->'action')::text || (data->'evidence')::text) as version`;

export const getQueue = async (
  tx: Sql,
  clientId: string,
  statuses: readonly Status[],
): Promise<QueueRow[]> =>
  (
    await tx.query<QueueRow>(
      `select ${COLUMNS} from suggestions where client_id = $1 and ${STATUS} = any ($2::text[]) order by weekly_micros desc, key`,
      [clientId, statuses],
    )
  ).map(withWeekly);

export type Decision =
  | { readonly type: 'approve' }
  | { readonly type: 'recommend' }
  | { readonly type: 'reject'; readonly reason: string }
  | { readonly type: 'snooze'; readonly until: string }
  | { readonly type: 'reopen' };

const TARGET: Record<Decision['type'], Status> = {
  approve: 'approved',
  recommend: 'recommended',
  reject: 'rejected',
  snooze: 'snoozed',
  reopen: 'open',
};
/** Once a change is in an export file, it can only be undone through the export. */
const CHANGEABLE: readonly Status[] = ['open', 'recommended', 'approved', 'rejected', 'snoozed'];

const VERB: Record<Decision['type'], string> = {
  approve: 'Approved',
  recommend: 'Recommended',
  reject: 'Rejected',
  snooze: 'Put off',
  reopen: 'Put back',
};

const KIND: Record<string, string> = {
  block: 'blocking',
  block_phrase: 'blocking the words',
  promote: 'promoting',
  bid: 'the bid change for',
  compete: 'keeping one campaign for',
};

function describe(action: Action, currency: string): string {
  if (action.type === 'bid') {
    const to = formatMoney(money(action.toMicros, currency));
    return action.fromMicros === null
      ? `bid to ${to}`
      : `bid ${formatMoney(money(action.fromMicros, currency))} to ${to}`;
  }
  if (action.type === 'keyword')
    return `exact keyword at ${formatMoney(money(action.bidMicros, currency))}`;
  return `negative ${action.match} in ${action.places.length} ${action.places.length === 1 ? 'place' : 'places'}`;
}

/** Applies one decision to any number of suggestions, all or nothing. Returns how each stood before, for undo. */
export async function decide(
  tx: Sql,
  scope: Scope,
  clientId: string,
  ids: readonly string[],
  decision: Decision,
  versions: Readonly<Record<string, string>> = {},
): Promise<{ id: string; was: Status }[]> {
  allow(scope.role, decision.type === 'approve' ? 'approve' : 'recommend');
  const rows = await tx.query<QueueRow>(
    `select ${COLUMNS} from suggestions where client_id = $1 and id = any ($2::uuid[]) for update`,
    [clientId, ids],
  );
  if (rows.length !== new Set(ids).size) throw notFound('One of the suggestions');
  const stuck = rows.find((r) => !CHANGEABLE.includes(r.status));
  if (stuck) {
    throw new ApiError(
      409,
      'already_sent',
      `"${stuck.subject}" is ${stuck.status === 'gone' ? 'no longer suggested' : 'already in an export file'}.`,
    );
  }
  if (!can(scope.role, 'approve')) {
    const approved = rows.find((r) => r.status === 'approved');
    if (approved)
      throw new ApiError(
        403,
        'not_allowed',
        `"${approved.subject}" is approved. Only an approver can change that.`,
      );
  }
  const changed = rows.find((r) => versions[r.id] !== undefined && versions[r.id] !== r.version);
  if (changed) {
    throw new ApiError(
      409,
      'changed',
      `"${changed.subject}" changed since you opened it. Look at it again before deciding.`,
    );
  }
  if (decision.type === 'approve') {
    const { settings } = await getSettings(tx, clientId);
    for (const r of rows) {
      const guarded = guardedBy(r.edited ?? r.data.action, settings);
      if (guarded)
        throw new ApiError(
          422,
          'protected',
          `"${r.subject}" would block "${guarded}", which is protected for this client.`,
        );
    }
  }
  const incomplete =
    decision.type === 'approve' && rows.find((r) => needsPlace(r.edited ?? r.data.action));
  if (incomplete)
    throw new ApiError(422, 'needs_place', `Choose where to add "${incomplete.subject}" first.`);

  await tx.query(
    `update suggestions set status = $3, snooze_until = $4, note = $5, decided_cost_micros = cost_micros, updated_at = now()
     where client_id = $1 and id = any ($2::uuid[])`,
    [
      clientId,
      ids,
      TARGET[decision.type],
      decision.type === 'snooze' ? decision.until : null,
      decision.type === 'reject' ? decision.reason : '',
    ],
  );
  // The searches inside a word block come forward when it is rejected, and step back when it is not.
  const words = rows.filter((r) => r.kind === 'block_phrase').map((r) => r.data.key);
  if (words.length > 0) {
    const [from, to] = decision.type === 'reject' ? ['gone', 'open'] : ['open', 'gone'];
    await tx.query(
      `update suggestions set status = $3, updated_at = now() where client_id = $1 and data->>'coveredBy' = any ($2::text[]) and status = $4`,
      [clientId, words, to, from],
    );
  }
  await record(
    tx,
    scope,
    rows.map((r): LogEntry => {
      const action = r.edited ?? r.data.action;
      const tail =
        decision.type === 'reject' && decision.reason
          ? `: ${decision.reason}`
          : decision.type === 'snooze'
            ? ` until ${formatDay(decision.until)}`
            : '';
      return {
        clientId,
        type: decision.type,
        suggestionId: r.id,
        summary: `${VERB[decision.type]} ${KIND[r.kind] ?? ''} "${r.subject}" (${describe(action, r.data.currency)})${tail}`,
        // The evidence as it stood at this moment. Later imports change the queue, never this.
        detail: { reason: r.data.reason, evidence: r.data.evidence, action, was: r.status },
      };
    }),
  );
  return rows.map((r) => ({ id: r.id, was: r.status }));
}

const needsPlace = (action: Action): boolean =>
  action.type === 'keyword' && (action.campaign === '' || action.adGroup === '');

const show = (micros: number, currency: string): string => formatMoney(money(micros, currency));

/** A bid this far above today's is a slip of the keyboard. */
const MOST_TIMES_THE_BID = 5;

/** What the keyword bids now, or what its clicks cost when no bid is known. */
const usualBid = (s: Suggestion): number =>
  (s.action.type === 'bid' ? s.action.fromMicros : null) ??
  Math.round(clickCost(s.evidence.totals));

/** Money a week an edited bid moves. The stored figure belongs to the bid that was suggested. */
function withWeekly<T extends QueueRow>(row: T): T {
  const { edited, data } = row;
  if (edited?.type !== 'bid' || data.action.type !== 'bid') return row;
  const usual = usualBid(data);
  const suggested = Math.abs(data.action.toMicros / usual - 1);
  if (suggested === 0) return row;
  return {
    ...row,
    weekly_micros: Math.round(
      (data.weeklyMicros * Math.abs(edited.toMicros / usual - 1)) / suggested,
    ),
  };
}

const spot = (p: { campaign: string; adGroup: string }): string => `${p.campaign}\n${p.adGroup}`;

/** Takes only what a person may change from an edit. Everything else stays as the engine suggested it. */
function merge(original: Action, edit: Action): Action {
  if (edit.type === 'negative' && original.type === 'negative') {
    const wanted = new Set(edit.places.map(spot));
    const places = original.places.filter((p) => wanted.has(spot(p)));
    if (places.length === 0)
      throw new ApiError(422, 'no_places', 'Keep at least one place, or reject the suggestion.');
    if (places.length !== wanted.size)
      throw new ApiError(
        422,
        'new_place',
        'Only places where the search spent money can be blocked.',
      );
    return { ...original, places };
  }
  if (edit.type === 'keyword' && original.type === 'keyword') {
    return {
      ...original,
      campaign: edit.campaign,
      adGroup: edit.adGroup,
      bidMicros: edit.bidMicros,
      blockSource: edit.blockSource,
    };
  }
  if (edit.type === 'bid' && original.type === 'bid') {
    if (
      edit.target !== original.target ||
      spot(edit) !== spot(original) ||
      edit.matchType !== original.matchType
    )
      throw new ApiError(422, 'wrong_target', 'Only the new bid can be edited.');
    return { ...original, toMicros: edit.toMicros };
  }
  throw new ApiError(422, 'wrong_action', "An edit can't turn one kind of change into another.");
}

/** The brand or protected entry a change would block, or null. Checked again at approval and when a file is made. */
export function guardedBy(action: Action, settings: ClientSettings): string | null {
  if (action.type === 'bid' || (action.type === 'keyword' && !action.blockSource)) return null;
  const negative = {
    text: action.text,
    match: action.type === 'negative' ? action.match : ('exact' as const),
  };
  const entries = [...settings.brandTerms, ...settings.protectedTerms];
  return (
    entries.find((e) => negativeBlocks(negative, e)) ??
    createProtector(settings.brandTerms, settings.protectedTerms)(action.text)?.entry ??
    null
  );
}

async function adGroupExists(
  tx: Sql,
  clientId: string,
  accountId: string,
  campaign: string,
  adGroup: string,
): Promise<boolean> {
  const found = await tx.query(
    `select 1 from entities where client_id = $1 and account_id = $2 and data->>'campaign' = $3 and data->>'adGroup' = $4
     union all select 1 from facts where client_id = $1 and account_id = $2 and campaign = $3 and ad_group = $4 limit 1`,
    [clientId, accountId, campaign, adGroup],
  );
  return found.length > 0;
}

/** Changes what will be done, before it is approved. The original suggestion stays on record. */
export async function edit(
  tx: Sql,
  scope: Scope,
  clientId: string,
  id: string,
  action: Action,
): Promise<QueueRow> {
  allow(scope.role, 'recommend');
  const [row] = await tx.query<QueueRow>(
    `select ${COLUMNS} from suggestions where client_id = $1 and id = $2 for update`,
    [clientId, id],
  );
  if (!row) throw notFound('The suggestion');
  if (!['open', 'recommended'].includes(row.status))
    throw new ApiError(409, 'decided', 'Put this back in the queue before editing it.');
  const original = row.data.action;
  const { settings } = await getSettings(tx, clientId);
  const next = merge(original, action);
  const usual = next.type === 'negative' ? null : usualBid(row.data);
  const wanted = next.type === 'bid' ? next.toMicros : next.type === 'keyword' ? next.bidMicros : 0;
  if (usual && wanted > usual * MOST_TIMES_THE_BID) {
    throw new ApiError(
      422,
      'bid_too_high',
      `${show(wanted, row.data.currency)} is more than ${MOST_TIMES_THE_BID} times what a click costs here now (${show(usual, row.data.currency)}). Check the decimal point.`,
    );
  }
  const guarded = guardedBy(next, settings);
  if (guarded)
    throw new ApiError(
      422,
      'protected',
      `"${row.subject}" would block "${guarded}", which is protected for this client.`,
    );
  if (
    next.type === 'keyword' &&
    !(await adGroupExists(tx, clientId, row.account_id, next.campaign, next.adGroup))
  ) {
    throw new ApiError(
      422,
      'no_ad_group',
      `There is no ad group "${next.adGroup}" in "${next.campaign}" in this account.`,
    );
  }
  const [saved] = await tx.query<QueueRow>(
    `update suggestions set edited = $3, updated_at = now() where client_id = $1 and id = $2 returning ${COLUMNS}`,
    [clientId, id, JSON.stringify(next)],
  );
  if (!saved) throw notFound('The suggestion');
  await record(tx, scope, [
    {
      clientId,
      type: 'edit',
      suggestionId: id,
      summary: `Edited "${row.subject}" to ${describe(next, row.data.currency)}`,
      detail: { from: row.edited ?? original, to: next },
    },
  ]);
  return withWeekly(saved);
}

/** Every imported line behind a suggestion, with the file and row it came from. */
export async function sourceRows(
  tx: Sql,
  clientId: string,
  id: string,
  limit = 500,
): Promise<{ total: number; rows: Record<string, unknown>[] }> {
  const [row] = await tx.query<QueueRow>(
    `select ${COLUMNS} from suggestions where client_id = $1 and id = $2`,
    [clientId, id],
  );
  if (!row) throw notFound('The suggestion');
  const { action, evidence } = row.data;
  const values: unknown[] = [clientId, row.account_id, evidence.from, evidence.to];
  let where: string;
  if (action.type === 'bid') {
    values.push(action.campaign, action.adGroup, action.target);
    where = 'f.campaign = $5 and f.ad_group = $6 and lower(f.target) = lower($7)';
  } else {
    const terms = row.data.members?.map((m) => m.term) ?? [normaliseTerm(row.subject)];
    values.push(terms);
    where = `regexp_replace(lower(normalize(f.term, NFKC)), '\\s+', ' ', 'g') = any ($5::text[])`;
  }
  const rows = await tx.query<Record<string, unknown>>(
    `select i.file_name as file, f.row, f.day::text, f.days, f.campaign, f.ad_group as "adGroup", f.target, f.match_type as "matchType", f.term, f.impressions, f.clicks,
       f.cost_micros as "costMicros", f.orders_milli as "ordersMilli", f.sales_micros as "salesMicros", (count(*) over ())::int as total
     from facts f join imports i on i.id = f.import_id
     where f.client_id = $1 and f.account_id = $2 and f.hidden_by is null and i.status = 'ready' and f.day >= $3 and f.day <= $4 and ${where}
     order by f.day desc, f.cost_micros desc limit ${limit}`,
    values,
  );
  return { total: Number(rows[0]?.total ?? 0), rows: rows.map(({ total: _, ...r }) => r) };
}
