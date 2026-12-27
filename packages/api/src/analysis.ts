import {
  accountKey,
  addDays,
  analyse,
  bidKey,
  Collector,
  DEFAULT_SETTINGS,
  joinKey,
  PLATFORM_NAMES,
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

interface FactRow {
  account_id: string;
  day: string;
  days: number;
  ad_product: string;
  campaign: string;
  ad_group: string;
  target: string;
  match_type: MatchType;
  term: string;
  impressions: number;
  clicks: number;
  cost_micros: number;
  orders_milli: number;
  sales_micros: number;
}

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
     select account_id, day::text, days, ad_product, campaign, ad_group, target, match_type, term, impressions, clicks, cost_micros, orders_milli, sales_micros
     from facts where client_id = '${uuid(clientId)}' and hidden_by is null
       ${options.accountId ? `and account_id = '${uuid(options.accountId)}'` : ''}
       ${options.from ? `and day >= '${isoDay(options.from)}'` : ''}`,
  );
  const googleMatch = new Map<string, MatchType>();
  for (;;) {
    const rows = await tx.query<FactRow>(`fetch ${FETCH} from facts_cursor`);
    for (const r of rows) {
      const account = byId.get(r.account_id);
      if (!account) continue;
      let matchType = r.match_type;
      if (account.platform === 'google' && r.target !== '') {
        // Google's report shows how the search matched. The keyword's own type comes from the account setup.
        const key = joinKey(r.account_id, r.campaign, r.ad_group, r.target, r.match_type);
        let own = googleMatch.get(key);
        if (own === undefined) {
          own = ownMatchType(options.structures?.get(r.account_id), r) ?? r.match_type;
          googleMatch.set(key, own);
        }
        matchType = own;
      }
      use({
        platform: account.platform,
        account: account.id,
        currency: account.currency,
        adProduct: r.ad_product,
        day: r.day,
        days: r.days,
        campaign: r.campaign,
        adGroup: r.ad_group,
        target: r.target,
        matchType,
        term: r.term,
        impressions: r.impressions,
        clicks: r.clicks,
        costMicros: r.cost_micros,
        ordersMilli: r.orders_milli,
        salesMicros: r.sales_micros,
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

function ownMatchType(structure: AccountStructure | undefined, r: FactRow): MatchType | null {
  if (!structure) return null;
  const found = (['exact', 'phrase', 'broad'] as const).filter((m) =>
    structure.target(r.campaign, r.ad_group, r.target, m),
  );
  // The same text can be a keyword under several match types. Then the report's own wording decides.
  return found.length === 1
    ? (found[0] ?? null)
    : found.includes(r.match_type as 'exact')
      ? r.match_type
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
    `select e.account_id, i.action, e.uploaded_on::text as on from export_items i join exports e on e.id = i.export_id
     where e.client_id = $1 and e.kind = 'changes' and e.uploaded_on is not null
       and not exists (select 1 from exports u where u.undoes = e.id and u.uploaded_on is not null)
     order by e.uploaded_on, e.created_at`,
    [clientId],
  );
  return Map.groupBy(rows, (r) => r.account_id);
}

interface Sent {
  readonly action: Action;
  readonly on: string;
}

function withSent(known: Known, sent: readonly Sent[], lastDay: string | null): Known {
  const restingBids = new Set<string>();
  const negatives = [...(known.negatives ?? [])];
  const exactKeywords = new Set(known.exactKeywords ?? []);
  const bids = new Map(known.bids ?? []);
  for (const { action: a, on } of sent) {
    if (a.type === 'negative') {
      for (const p of a.places)
        negatives.push({ campaign: p.campaign, adGroup: p.adGroup, text: a.text, match: a.match });
    } else if (a.type === 'keyword') {
      exactKeywords.add(a.text.toLowerCase());
      if (a.blockSource)
        for (const s of a.sources)
          negatives.push({
            campaign: s.campaign,
            adGroup: s.adGroup,
            text: a.text,
            match: 'exact',
          });
    } else {
      const key = bidKey(a.campaign, a.adGroup, a.target, a.matchType);
      bids.set(key, a.toMicros);
      if (lastDay && lastDay < addDays(on, BID_REST_DAYS)) restingBids.add(key);
    }
  }
  return { negatives, exactKeywords, bids, restingBids };
}

export interface Loaded {
  readonly accounts: AccountRow[];
  readonly structures: Map<string, AccountStructure>;
  readonly known: Map<string, Known>;
  readonly settings: ClientSettings;
  readonly name: string;
}

export async function load(tx: Sql, clientId: string): Promise<Loaded> {
  const { settings, name } = await getSettings(tx, clientId);
  const accounts = await getAccounts(tx, clientId);
  const structures = await getStructures(tx, clientId, accounts);
  const sent = await sentChanges(tx, clientId);
  const last = await lastDay(tx, clientId);
  const known = new Map(
    accounts.map((a) => [
      accountKey(a.platform, a.id, a.currency),
      withSent(structures.get(a.id)?.known() ?? {}, sent.get(a.id) ?? [], last),
    ]),
  );
  return { accounts, structures, known, settings, name };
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
  await syncQueue(tx, scope, clientId, result.suggestions);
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
    'delete from runs where client_id = $1 and id not in (select id from runs where client_id = $1 order by created_at desc limit 20)',
    [clientId],
  );
  return result;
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
  const rows = suggestions
    .filter((s) => !s.coveredBy)
    .map((s) => ({
      key: s.key,
      account_id: s.account,
      kind: s.kind,
      subject: s.subject,
      weekly_micros: s.weeklyMicros,
      cost_micros: s.evidence.totals.costMicros,
      confidence: s.evidence.confidence,
      data: s,
    }));
  await tx.query(
    `insert into suggestions as s (agency_id, client_id, account_id, key, kind, subject, weekly_micros, cost_micros, confidence, data)
     select $1, $2, r.account_id, r.key, r.kind, r.subject, r.weekly_micros, r.cost_micros, r.confidence, r.data
     from jsonb_to_recordset($3::jsonb) as r(key text, account_id uuid, kind text, subject text, weekly_micros bigint, cost_micros bigint, confidence double precision, data jsonb)
     on conflict (client_id, key) do update set
       weekly_micros = excluded.weekly_micros, cost_micros = excluded.cost_micros, confidence = excluded.confidence, data = excluded.data, updated_at = now(),
       status = case
         when s.status = 'gone' then 'open'
         when s.status = 'snoozed' and s.snooze_until <= current_date then 'open'
         when s.status = 'rejected' and excluded.cost_micros >= 2 * coalesce(s.decided_cost_micros, 0) then 'open'
         when s.status = 'uploaded' and excluded.kind = 'bid' then 'open'
         else s.status end,
       note = case when s.status = 'rejected' and excluded.cost_micros >= 2 * coalesce(s.decided_cost_micros, 0)
         then 'Rejected before. It has spent at least twice as much since.' else s.note end
     where s.status not in ('approved', 'exported')`,
    [scope.agencyId, clientId, JSON.stringify(rows)],
  );
  await tx.query(
    `update suggestions set status = 'gone', updated_at = now()
     where client_id = $1 and status in ('open', 'recommended', 'snoozed') and key <> all ($2::text[])`,
    [clientId, rows.map((r) => r.key)],
  );
}

export const platformName = (p: AccountRow['platform']): string => PLATFORM_NAMES[p];
