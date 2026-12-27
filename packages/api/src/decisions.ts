import { formatDay, formatMoney, money, negativeBlocks, normaliseTerm } from '@negsift/engine';
import type { Action, Suggestion } from '@negsift/engine';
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
}

const COLUMNS = `id, account_id, kind, subject, status, weekly_micros, cost_micros, confidence, data, edited, note, snooze_until::text`;

export const getQueue = (
  tx: Sql,
  clientId: string,
  statuses: readonly Status[],
): Promise<QueueRow[]> =>
  tx.query<QueueRow>(
    `select ${COLUMNS} from suggestions where client_id = $1 and status = any ($2::text[]) order by weekly_micros desc, key`,
    [clientId, statuses],
  );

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
  if (action.type !== original.type)
    throw new ApiError(422, 'wrong_action', "An edit can't turn one kind of change into another.");
  if (action.type === 'negative' && original.type === 'negative') {
    if (action.places.length === 0)
      throw new ApiError(422, 'no_places', 'Keep at least one place, or reject the suggestion.');
    const { settings } = await getSettings(tx, clientId);
    for (const guarded of [...settings.brandTerms, ...settings.protectedTerms]) {
      if (negativeBlocks(action, guarded)) {
        throw new ApiError(
          422,
          'protected',
          `"${action.text}" would block "${guarded}", which is protected for this client.`,
        );
      }
    }
    const allowed = new Set(original.places.map((p) => `${p.campaign}\n${p.adGroup}`));
    if (action.places.some((p) => !allowed.has(`${p.campaign}\n${p.adGroup}`)))
      throw new ApiError(
        422,
        'new_place',
        'Only places where the search spent money can be blocked.',
      );
  }
  if (
    action.type === 'bid' &&
    original.type === 'bid' &&
    (action.target !== original.target ||
      action.campaign !== original.campaign ||
      action.adGroup !== original.adGroup ||
      action.matchType !== original.matchType)
  ) {
    throw new ApiError(422, 'wrong_target', 'Only the new bid can be edited.');
  }
  const [saved] = await tx.query<QueueRow>(
    `update suggestions set edited = $3, updated_at = now() where client_id = $1 and id = $2 returning ${COLUMNS}`,
    [clientId, id, JSON.stringify(action)],
  );
  if (!saved) throw notFound('The suggestion');
  await record(tx, scope, [
    {
      clientId,
      type: 'edit',
      suggestionId: id,
      summary: `Edited "${row.subject}" to ${describe(action, row.data.currency)}`,
      detail: { from: row.edited ?? original, to: action },
    },
  ]);
  return saved;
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
     where f.client_id = $1 and f.account_id = $2 and f.hidden_by is null and f.day >= $3 and f.day <= $4 and ${where}
     order by f.day desc, f.cost_micros desc limit ${limit}`,
    values,
  );
  return { total: Number(rows[0]?.total ?? 0), rows: rows.map(({ total: _, ...r }) => r) };
}
