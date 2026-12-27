import {
  accountKey,
  addDays,
  analyse,
  bidKey,
  Collector,
  DEFAULT_SETTINGS,
  joinKey,
} from '@negsift/engine';
import type {
  Action,
  AnalysisResult,
  ClientSettings,
  Fact,
  Known,
  MatchType,
  Rule,
  Suggestion,
} from '@negsift/engine';
import { AccountStructure } from '@negsift/formats';
import type { Entity } from '@negsift/formats';
import type { Scope, Sql } from './db.ts';
import { notFound } from './errors.ts';
import { LIVE } from './imports.ts';
import type { AccountRow } from './imports.ts';

/** Weeks of history a decision rests on. Older clicks say little about how a search sells now. */
export const EVIDENCE_DAYS = 56;
/** After a bid change, this many days of new data come in before the same bid is judged again. */
export const BID_REST_DAYS = 28;
const FETCH = 20_000;

export async function getSettings(
  tx: Sql,
  clientId: string,
): Promise<{ name: string; settings: ClientSettings }> {
  const [row] = await tx.query<{ name: string; settings: Partial<ClientSettings> }>(
    'select name, settings from clients where id = $1',
    [clientId],
  );
  if (!row) throw notFound('The client');
  return { name: row.name, settings: { ...DEFAULT_SETTINGS, ...row.settings } };
}

/** The columns read for the analysis, joined into one text. One field a line reads several times faster than fourteen. */
const FACT_COLUMNS =
  'account_id, day, days, ad_product, campaign, ad_group, target, match_type, term, impressions, clicks, cost_micros, orders_milli, sales_micros';
const SEPARATOR = '\u001f';

export async function getAccounts(tx: Sql, clientId: string): Promise<AccountRow[]> {
  return tx.query<AccountRow>(
    'select id, client_id, platform, label, currency, time_zone from accounts where client_id = $1 order by created_at, label',
    [clientId],
  );
}

/** Streams a client's current lines to a callback, a page at a time, so memory stays flat. */
export async function eachFact(
  tx: Sql,
  clientId: string,
  accounts: readonly AccountRow[],
  options: {
    from?: string | null;
    accountId?: string | null;
    structures?: ReadonlyMap<string, AccountStructure>;
  },
  use: (fact: Fact) => void,
): Promise<void> {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  await tx.query(
    `declare facts_cursor no scroll cursor for
     select concat_ws(chr(31), ${FACT_COLUMNS}) as line from facts where client_id = '${uuid(clientId)}' and ${LIVE}
       ${options.accountId ? `and account_id = '${uuid(options.accountId)}'` : ''}
       ${options.from ? `and day >= '${isoDay(options.from)}'` : ''}`,
  );
  const googleMatch = new Map<string, MatchType>();
  for (;;) {
    const rows = await tx.query<{ line: string }>(`fetch ${FETCH} from facts_cursor`);
    for (const { line } of rows) {
      const v = line.split(SEPARATOR);
      const at = (n: number): string => v[n] ?? '';
      const account = byId.get(at(0));
      if (!account) continue;
      const [campaign, adGroup, target] = [at(4), at(5), at(6)];
      let matchType = at(7) as MatchType;
      if (account.platform === 'google' && target !== '') {
        // Google's report shows how the search matched. The keyword's own type comes from the account setup.
        const key = joinKey(account.id, campaign, adGroup, target, matchType);
        let own = googleMatch.get(key);
        if (own === undefined) {
          own =
            ownMatchType(
              options.structures?.get(account.id),
              campaign,
              adGroup,
              target,
              matchType,
            ) ?? matchType;
          googleMatch.set(key, own);
        }
        matchType = own;
      }
      use({
        platform: account.platform,
        account: account.id,
        currency: account.currency,
        day: at(1),
        days: Number(at(2)),
        adProduct: at(3),
        campaign,
        adGroup,
        target,
        matchType,
        term: at(8),
        impressions: Number(at(9)),
        clicks: Number(at(10)),
        costMicros: Number(at(11)),
        ordersMilli: Number(at(12)),
        salesMicros: Number(at(13)),
      });
    }
    if (rows.length < FETCH) break;
  }
  await tx.query('close facts_cursor');
}

const uuid = (text: string): string => {
  if (!/^[0-9a-f-]{36}$/i.test(text)) throw notFound('It');
  return text;
};
const isoDay = (text: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error('not a day');
  return text;
};

function ownMatchType(
  structure: AccountStructure | undefined,
  campaign: string,
  adGroup: string,
  target: string,
  reported: MatchType,
): MatchType | null {
  if (!structure) return null;
  const found = (['exact', 'phrase', 'broad'] as const).filter((m) =>
    structure.target(campaign, adGroup, target, m),
  );
  // The same text can be a keyword under several match types. Then the report's own wording decides.
  return found.length === 1
    ? (found[0] ?? null)
    : found.includes(reported as 'exact')
      ? reported
      : null;
}

export async function getStructures(
  tx: Sql,
  clientId: string,
  accounts: readonly AccountRow[],
): Promise<Map<string, AccountStructure>> {
  const rows = await tx.query<{ account_id: string; list: Entity[] }>(
    'select account_id, jsonb_agg(data) as list from entities where client_id = $1 group by account_id',
    [clientId],
  );
  const out = new Map<string, AccountStructure>();
  for (const r of rows) {
    const account = accounts.find((a) => a.id === r.account_id);
    if (account) out.set(r.account_id, new AccountStructure(account.platform, r.list));
  }
  return out;
}

export async function getRules(
  tx: Sql,
  clientId: string,
): Promise<(Rule & { enabled: boolean })[]> {
  return tx.query(
    'select id, name, effect, conditions as "when", enabled from rules where client_id = $1 order by created_at',
    [clientId],
  );
}

/** Negatives, keywords and bids already sent to a platform, which a bulk file from before the upload won't show. */
async function sentChanges(tx: Sql, clientId: string): Promise<Map<string, Sent[]>> {
  const rows = await tx.query<Sent & { account_id: string }>(
    `select e.account_id, i.action, e.uploaded_on::text as on,
       e.marked_at > coalesce((select max(s.created_at) from imports s where s.account_id = e.account_id and s.kind = 'setup'), '-infinity') as "afterSetup"
     from export_items i join exports e on e.id = i.export_id
     where e.client_id = $1 and e.kind = 'changes' and e.uploaded_on is not null and not ${UNDONE}
     order by e.uploaded_on, e.created_at`,
    [clientId],
  );
  return Map.groupBy(rows, (r) => r.account_id);
}

/** True for an item (i) of an export (e) that an uploaded undo file took back. */
export const UNDONE = `exists (
  select 1 from exports u join export_items ui on ui.export_id = u.id
  where u.undoes = e.id and u.uploaded_on is not null and ui.suggestion_id = i.suggestion_id)`;

interface Sent {
  readonly action: Action;
  readonly on: string;
  /** False when a setup file was imported since. That file is then the truth, whatever was sent before it. */
  readonly afterSetup: boolean;
}

/** The setup as it stands now: the last bulk file, plus what was uploaded after it. */
function withSent(
  structure: AccountStructure | undefined,
  sent: readonly Sent[],
  platform: AccountRow['platform'],
): AccountStructure | null {
  const recent = sent.filter((s) => s.afterSetup).map((s) => s.action);
  if (!structure || recent.length === 0) return structure ?? null;
  const entities = [...structure.entities];
  const add = (
    e: Pick<Entity, 'kind' | 'campaign' | 'adGroup' | 'text' | 'matchType' | 'bidMicros'>,
  ): void => {
    // Its ID is only known after the next bulk file, and an empty one is never written to a file.
    entities.push({
      adProduct: '',
      source: '',
      campaignId: '',
      adGroupId: '',
      id: '',
      state: 'enabled',
      ...e,
    });
  };
  for (const a of recent) {
    if (a.type === 'bid') {
      const at = entities.findLastIndex(
        (e) =>
          (e.kind === 'keyword' || e.kind === 'target') &&
          e.state !== 'archived' &&
          bidKey(e.campaign, e.adGroup, e.text, e.matchType) ===
            bidKey(a.campaign, a.adGroup, a.target, a.matchType),
      );
      const found = entities[at];
      if (found) entities[at] = { ...found, bidMicros: a.toMicros };
    } else if (a.type === 'negative') {
      for (const p of a.places)
        add({
          kind: 'negative',
          campaign: p.campaign,
          adGroup: p.adGroup,
          text: a.text,
          matchType: a.match,
          bidMicros: null,
        });
    } else {
      add({
        kind: 'keyword',
        campaign: a.campaign,
        adGroup: a.adGroup,
        text: a.text,
        matchType: 'exact',
        bidMicros: a.bidMicros,
      });
      if (a.blockSource)
        for (const s of a.sources)
          add({
            kind: 'negative',
            campaign: s.campaign,
            adGroup: s.adGroup,
            text: a.text,
            matchType: 'exact',
            bidMicros: null,
          });
    }
  }
  return new AccountStructure(platform, entities);
}

/** The same without any setup file: what was sent is all that is known. */
function knownFrom(
  structure: AccountStructure | null,
  sent: readonly Sent[],
  last: string | null,
): Known {
  const known =
    structure?.known() ??
    withSent(new AccountStructure('google', []), sent, 'google')?.known() ??
    {};
  const bids = new Map(known.bids);
  const restingBids = new Set<string>();
  for (const { action: a, on, afterSetup } of sent) {
    if (a.type !== 'bid') continue;
    const key = bidKey(a.campaign, a.adGroup, a.target, a.matchType);
    if (afterSetup) bids.set(key, a.toMicros);
    if (last && last < addDays(on, BID_REST_DAYS)) restingBids.add(key);
  }
  return { ...known, bids, restingBids };
}

export interface Loaded {
  readonly accounts: AccountRow[];
  /** Setup files as imported, with the platforms' own IDs. */
  readonly structures: Map<string, AccountStructure>;
  /** The same with later uploads applied. This is what new files are checked against. */
  readonly current: Map<string, AccountStructure>;
  readonly known: Map<string, Known>;
  readonly settings: ClientSettings;
  readonly name: string;
}

export async function load(tx: Sql, clientId: string): Promise<Loaded> {
  const { settings, name } = await getSettings(tx, clientId);
  const accounts = await getAccounts(tx, clientId);
  const structures = await getStructures(tx, clientId, accounts);
  const sent = await sentChanges(tx, clientId);
  const last = new Map(
    (
      await tx.query<{ account_id: string; last: string }>(
        `select account_id, max(range_to)::text as last from imports where client_id = $1 and kind = 'report' and status = 'ready' group by 1`,
        [clientId],
      )
    ).map((r) => [r.account_id, r.last]),
  );
  const current = new Map<string, AccountStructure>();
  const known = new Map<string, Known>();
  for (const a of accounts) {
    const mine = sent.get(a.id) ?? [];
    const now = withSent(structures.get(a.id), mine, a.platform);
    if (now) current.set(a.id, now);
    known.set(
      accountKey(a.platform, a.id, a.currency),
      knownFrom(now, mine, last.get(a.id) ?? null),
    );
  }
  return { accounts, structures, current, known, settings, name };
}

export async function lastDay(tx: Sql, clientId: string): Promise<string | null> {
  const [row] = await tx.query<{ last: string | null }>(
    `select max(range_to)::text as last from imports where client_id = $1 and kind = 'report' and status = 'ready'`,
    [clientId],
  );
  return row?.last ?? null;
}

export async function evidenceStart(tx: Sql, clientId: string): Promise<string | null> {
  const last = await lastDay(tx, clientId);
  return last ? addDays(last, -EVIDENCE_DAYS + 1) : null;
}

/** Re-reads a client's lines, judges everything again and brings the queue up to date. */
export async function runAnalysis(
  tx: Sql,
  scope: Scope,
  clientId: string,
  /** Lines already in memory, exactly as stored. Saves the sample builder from reading back what it just wrote. */
  inMemory?: Iterable<Fact>,
  /** Set when the goal changed. Approvals given under the old goal then have to hold up under the new one. */
  goalChanged = false,
): Promise<AnalysisResult | null> {
  await tx.query('select pg_advisory_xact_lock(hashtext($1))', [`run:${clientId}`]);
  const { accounts, structures, known, settings } = await load(tx, clientId);
  const from = await evidenceStart(tx, clientId);
  const rules = (await getRules(tx, clientId)).filter((r) => r.enabled);
  const collector = new Collector();
  if (from && inMemory) {
    for (const f of inMemory) if (f.day >= from) collector.add(f);
  } else if (from)
    await eachFact(tx, clientId, accounts, { from, structures }, (f) => collector.add(f));
  const result = analyse(collector, settings, { known, rules });
  const before = goalChanged ? await reopenApproved(tx, clientId) : [];
  await syncQueue(tx, scope, clientId, result.suggestions);
  if (before.length > 0) await approveUnchanged(tx, clientId, before);
  const { suggestions, ...rest } = result;
  await tx.query(
    'insert into runs (agency_id, client_id, engine_version, settings, result) values ($1, $2, $3, $4, $5)',
    [
      scope.agencyId,
      clientId,
      result.engineVersion,
      JSON.stringify(settings),
      JSON.stringify({ ...rest, suggested: suggestions.length }),
    ],
  );
  await tx.query(
    'delete from runs where client_id = $1 and id not in (select id from runs where client_id = $1 order by seq desc limit 20)',
    [clientId],
  );
  return result;
}

const reopenApproved = (tx: Sql, clientId: string): Promise<{ id: string; action: Action }[]> =>
  tx.query(
    `update suggestions set status = 'open' where client_id = $1 and status = 'approved' returning id, data->'action' as action`,
    [clientId],
  );

/** Puts back the approvals that the new goal still supports. The others return to the queue with a note. */
async function approveUnchanged(
  tx: Sql,
  clientId: string,
  before: readonly { id: string; action: Action }[],
): Promise<void> {
  await tx.query(
    `update suggestions s set
       status = case when s.data->'action' = b.action then 'approved' else 'open' end,
       note = case when s.data->'action' = b.action then s.note else 'It was approved before the goal changed. Look at it again.' end
     from jsonb_to_recordset($2::jsonb) as b(id uuid, action jsonb)
     where s.client_id = $1 and s.id = b.id and s.status = 'open'`,
    [clientId, JSON.stringify(before)],
  );
}

/**
 * Matches fresh suggestions with the queue. A decision stands until the evidence changes a lot:
 * something rejected comes back only after it has spent twice as much as when it was rejected.
 */
async function syncQueue(
  tx: Sql,
  scope: Scope,
  clientId: string,
  suggestions: readonly Suggestion[],
): Promise<void> {
  const refused = new Set(
    (
      await tx.query<{ key: string }>(
        `select key from suggestions where client_id = $1 and kind = 'block_phrase' and status = 'rejected'`,
        [clientId],
      )
    ).map((r) => r.key),
  );
  const rows = suggestions.map((s) => ({
    key: s.key,
    account_id: s.account,
    kind: s.kind,
    subject: s.subject,
    weekly_micros: s.weeklyMicros,
    cost_micros: s.evidence.totals.costMicros,
    confidence: s.evidence.confidence,
    data: s,
    // A search inside a suggested word block waits behind it, and comes forward if the word block is rejected.
    status: s.coveredBy && !refused.has(s.coveredBy) ? 'gone' : 'open',
  }));
  await tx.query(
    `insert into suggestions as s (agency_id, client_id, account_id, key, kind, subject, weekly_micros, cost_micros, confidence, data, status)
     select $1, $2, r.account_id, r.key, r.kind, r.subject, r.weekly_micros, r.cost_micros, r.confidence, r.data, r.status
     from jsonb_to_recordset($3::jsonb) as r(key text, account_id uuid, kind text, subject text, weekly_micros bigint, cost_micros bigint, confidence double precision, data jsonb, status text)
     on conflict (client_id, key) do update set
       weekly_micros = excluded.weekly_micros, cost_micros = excluded.cost_micros, confidence = excluded.confidence, data = excluded.data, updated_at = now(),
       status = case
         when excluded.status = 'gone' and s.status in ('open', 'recommended') then 'gone'
         when s.status = 'gone' then excluded.status
         when s.status = 'snoozed' and s.snooze_until <= current_date then 'open'
         when s.status = 'rejected' and excluded.cost_micros >= 2 * coalesce(s.decided_cost_micros, 0) then 'open'
         when s.status = 'uploaded' and excluded.kind = 'bid' then 'open'
         else s.status end,
       -- An edit belongs to the numbers it was made for.
       edited = case when s.status in ('gone', 'rejected', 'uploaded') or excluded.data->'action' is distinct from s.data->'action' then null else s.edited end,
       note = case
         when s.status = 'rejected' and excluded.cost_micros >= 2 * coalesce(s.decided_cost_micros, 0) then 'Rejected before. It has spent at least twice as much since.'
         when s.status in ('open', 'recommended') and s.edited is not null and excluded.data->'action' is distinct from s.data->'action' then 'It was edited before, but the numbers have changed since.'
         when s.status in ('gone', 'uploaded') then ''
         else s.note end
     where s.status not in ('approved', 'exported')`,
    [scope.agencyId, clientId, JSON.stringify(rows)],
  );
  await tx.query(
    `update suggestions set status = 'gone', updated_at = now()
     where client_id = $1 and status in ('open', 'recommended', 'snoozed') and key <> all ($2::text[])`,
    [clientId, rows.map((r) => r.key)],
  );
}
