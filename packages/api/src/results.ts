import { addDays, compareChanges } from '@negsift/engine';
import type { Action, AppliedChange, Comparison, Fact, Platform } from '@negsift/engine';
import { eachFact, getAccounts, getSettings, getStructures, UNDONE } from './analysis.ts';
import type { Sql } from './db.ts';

export interface Result extends Comparison {
  readonly subject: string;
  readonly kind: string;
  readonly reason: string;
  readonly platform: Platform;
  readonly account: string;
  readonly currency: string;
  readonly uploadedOn: string;
  readonly action: Action;
  readonly undone: boolean;
}

/** What happened after each uploaded change, newest upload first. */
export async function getResults(tx: Sql, clientId: string): Promise<Result[]> {
  const items = await tx.query<{
    id: string;
    account_id: string;
    action: Action;
    on: string;
    subject: string;
    kind: string;
    reason: string;
    undone: boolean;
  }>(
    `select s.id, e.account_id, i.action, e.uploaded_on::text as on, s.subject, s.kind,
       coalesce((select ev.detail->>'reason' from events ev where ev.suggestion_id = s.id and ev.type = 'approve' and ev.at <= e.created_at order by ev.id desc limit 1), s.data->>'reason') as reason,
       ${UNDONE} as undone
     from export_items i join exports e on e.id = i.export_id join suggestions s on s.id = i.suggestion_id
     where i.client_id = $1 and e.kind = 'changes' and e.uploaded_on is not null
     order by e.uploaded_on desc, s.weekly_micros desc`,
    [clientId],
  );
  if (items.length === 0) return [];
  const accounts = await getAccounts(tx, clientId);
  const structures = await getStructures(tx, clientId, accounts);
  const first = items.reduce((a, i) => (i.on < a ? i.on : a), items[0]?.on ?? '');
  const facts: Fact[] = [];
  await eachFact(tx, clientId, accounts, { from: addDays(first, -35), structures }, (f) =>
    facts.push(f),
  );
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const changes: AppliedChange[] = [];
  const details: (typeof items)[number][] = [];
  for (const i of items) {
    const account = byId.get(i.account_id);
    if (!account) continue;
    changes.push({
      id: i.id,
      platform: account.platform,
      account: account.id,
      currency: account.currency,
      action: i.action,
      appliedOn: i.on,
    });
    details.push(i);
  }
  const { settings } = await getSettings(tx, clientId);
  return compareChanges(facts, changes, settings.settlingDays).map((c, n) => {
    const i = details[n] as (typeof items)[number];
    const account = byId.get(i.account_id) as (typeof accounts)[number];
    return {
      ...c,
      subject: i.subject,
      kind: i.kind,
      reason: i.reason,
      platform: account.platform,
      account: account.label,
      currency: account.currency,
      uploadedOn: i.on,
      action: i.action,
      undone: i.undone,
    };
  });
}
