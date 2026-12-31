import {
  addDays,
  checkAmazon,
  checkMeta,
  checkTracking,
  explainChange,
  forShop,
  isPmax,
  productProfit,
  shopWeeks,
} from '@negsift/engine';
import type {
  AmazonCheck,
  Change,
  Extra,
  ExtraKind,
  ExtraOf,
  Numbers,
  MetaCheck,
  PmaxCampaign,
  Profit,
  ShopWeek,
  TrackingCheck,
} from '@negsift/engine';
import { getAccounts, getSettings } from './analysis.ts';
import type { Scope, Sql } from './db.ts';
import { ApiError, notFound } from './errors.ts';
import { getAccount, LIVE } from './imports.ts';
import { record } from './log.ts';

/** The files beside the search terms, and what they show together. One file of a kind is kept per account. */

export interface ExtraInput {
  readonly accountId: string | null;
  readonly fileName: string;
  readonly extra: Extra;
}

export async function saveExtra(
  tx: Sql,
  scope: Scope,
  clientId: string,
  input: ExtraInput,
): Promise<{ id: string }> {
  const { extra } = input;
  const shop = forShop(extra.kind);
  if (!shop && !input.accountId)
    throw new ApiError(422, 'no_account', 'Choose the ad account this file belongs to.');
  const account = shop ? null : await getAccount(tx, clientId, input.accountId ?? '');
  if (account && extra.currency && extra.currency !== account.currency)
    throw new ApiError(
      422,
      'currency',
      `This file is in ${extra.currency}, but ${account.label} uses ${account.currency}.`,
    );
  await tx.query(
    'delete from extras where client_id = $1 and kind = $2 and account_id is not distinct from $3',
    [clientId, extra.kind, account?.id ?? null],
  );
  const [row] = await tx.query<{ id: string }>(
    `insert into extras (agency_id, client_id, account_id, kind, file_name, lines, data, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
    [
      scope.agencyId,
      clientId,
      account?.id ?? null,
      extra.kind,
      input.fileName.slice(0, 255),
      extra.rows.length,
      JSON.stringify(extra),
      scope.userId,
    ],
  );
  if (!row) throw new Error('file not stored');
  await record(tx, scope, [
    {
      clientId,
      type: 'extra',
      summary: `Added "${input.fileName}" to the checks`,
      detail: { kind: extra.kind, rows: extra.rows.length },
    },
  ]);
  return row;
}

export async function removeExtra(
  tx: Sql,
  scope: Scope,
  clientId: string,
  id: string,
): Promise<void> {
  const [row] = await tx.query<{ file_name: string }>(
    'delete from extras where id = $1 and client_id = $2 returning file_name',
    [id, clientId],
  );
  if (!row) throw notFound('The file');
  await record(tx, scope, [
    { clientId, type: 'extra', summary: `Removed "${row.file_name}" from the checks` },
  ]);
}

export interface Checks {
  readonly files: readonly {
    readonly id: string;
    readonly kind: ExtraKind;
    readonly accountId: string | null;
    readonly fileName: string;
    readonly rows: number;
    readonly from: string | null;
    readonly to: string | null;
    readonly at: string;
  }[];
  readonly tracking: TrackingCheck | null;
  readonly shop: { readonly currency: string; readonly weeks: readonly ShopWeek[] } | null;
  readonly pmax: readonly {
    readonly accountId: string;
    readonly label: string;
    readonly currency: string;
    readonly from: string;
    readonly to: string;
    readonly campaigns: readonly PmaxCampaign[];
  }[];
  readonly amazon: readonly ({
    readonly accountId: string;
    readonly label: string;
    readonly currency: string;
  } & AmazonCheck & { readonly profit: Profit | null })[];
  readonly meta: ({ readonly currency: string } & MetaCheck) | null;
  readonly changes: readonly {
    readonly accountId: string;
    readonly label: string;
    readonly currency: string;
    readonly from: string;
    readonly middle: string;
    readonly to: string;
    readonly change: Change;
    /** Searches of the second half that weren't there before, and never sold. */
    readonly fresh: { readonly searches: number; readonly costMicros: number };
  }[];
}

interface StoredExtra {
  readonly id: string;
  readonly kind: ExtraKind;
  readonly account_id: string | null;
  readonly file_name: string;
  readonly at: string;
  readonly data: Extra;
}

export async function getChecks(tx: Sql, clientId: string): Promise<Checks> {
  const { settings } = await getSettings(tx, clientId);
  const accounts = await getAccounts(tx, clientId);
  const stored = await tx.query<StoredExtra>(
    'select id, kind, account_id, file_name, created_at as at, data from extras where client_id = $1 order by created_at, id',
    [clientId],
  );
  const get = <K extends ExtraKind>(kind: K, account: string | null): ExtraOf<K> | null =>
    (stored.find((s) => s.kind === kind && s.account_id === account)?.data as
      ExtraOf<K> | undefined) ?? null;
  const orders = get('orders', null);
  const meta = get('meta', null);
  const costs = get('costs', null);
  // A shop can advertise from several Google accounts. The one with a conversions file is compared.
  const google = accounts.find((a) => get('conversions', a.id));

  let shop: Checks['shop'] = null;
  if (orders) {
    const currency = orders.currency ?? accounts[0]?.currency ?? 'USD';
    // Amazon and Walmart sell in their own shops. Their orders never reach this export, so their ads stay out too.
    const spend = await tx.query<{ week: string; micros: number }>(
      `select date_trunc('week', f.day)::date::text as week, sum(f.cost_micros)::bigint as micros from facts f join accounts a on a.id = f.account_id
       where f.client_id = $1 and a.currency = $2 and a.platform in ('google', 'microsoft') and f.days <= 7 and ${LIVE} group by 1`,
      [clientId, currency],
    );
    const social = meta && (meta.currency ?? currency) === currency ? meta : null;
    shop = { currency, weeks: shopWeeks(orders, spend, social) };
  }

  const pmax: Checks['pmax'][number][] = [];
  for (const a of accounts.filter((x) => x.platform === 'google')) {
    const report = get('campaigns', a.id);
    const [span] = await tx.query<{ last: string | null }>(
      `select max(day + days - 1)::text as last from facts where account_id = $1 and ${LIVE}`,
      [a.id],
    );
    if (!span?.last) continue;
    const to = report?.to ?? span.last;
    const from = report?.from ?? addDays(to, -27);
    const rows = await tx.query<{
      campaign: string;
      searches: number;
      clicks: number;
      cost: number;
      orders: number;
      sales: number;
      negatives: number;
    }>(
      `select campaign, count(distinct term)::int as searches, sum(clicks)::bigint as clicks, sum(cost_micros)::bigint as cost,
         sum(orders_milli)::bigint as orders, sum(sales_micros)::bigint as sales,
         (select count(*)::int from entities e where e.account_id = $1 and e.data->>'kind' = 'negative' and e.data->>'campaign' = f.campaign) as negatives
       from facts f where account_id = $1 and day >= $2 and day + days - 1 <= $3 and ad_product ~* 'performance ?max|pmax' and ${LIVE}
       group by campaign order by 4 desc`,
      [a.id, from, to],
    );
    if (rows.length === 0) continue;
    const setup = await tx.query('select 1 from entities where account_id = $1 limit 1', [a.id]);
    pmax.push({
      accountId: a.id,
      label: a.label,
      currency: a.currency,
      from,
      to,
      campaigns: rows.map((r) => {
        // The report may hold one line per campaign, or one per day.
        const all = report?.rows.filter((c) => c.campaign === r.campaign && isPmax(c.type)) ?? [];
        return {
          campaign: r.campaign,
          searches: r.searches,
          visible: {
            clicks: Number(r.clicks),
            costMicros: Number(r.cost),
            ordersMilli: Number(r.orders),
            salesMicros: Number(r.sales),
          },
          hiddenMicros:
            all.length > 0
              ? Math.max(0, all.reduce((n, c) => n + c.costMicros, 0) - Number(r.cost))
              : null,
          negatives: setup.length > 0 ? r.negatives : null,
        };
      }),
    });
  }

  const changes: Checks['changes'][number][] = [];
  for (const a of accounts) {
    const [span] = await tx.query<{ last: string | null }>(
      `select max(day + days - 1)::text as last from facts where account_id = $1 and ${LIVE}`,
      [a.id],
    );
    if (!span?.last) continue;
    const to = span.last;
    const middle = addDays(to, -27);
    const from = addDays(to, -55);
    const rows = await tx.query<{
      campaign: string;
      late: boolean;
      clicks: number;
      cost: number;
      orders: number;
      sales: number;
    }>(
      `select campaign, day >= $3 as late, sum(clicks)::bigint as clicks, sum(cost_micros)::bigint as cost,
         sum(orders_milli)::bigint as orders, sum(sales_micros)::bigint as sales
       from facts where account_id = $1 and day >= $2 and (day >= $3 or day + days - 1 < $3) and ${LIVE} group by 1, 2`,
      [a.id, from, middle],
    );
    const side = (campaign: string, late: boolean): Numbers => {
      const r = rows.find((x) => x.campaign === campaign && x.late === late);
      return {
        clicks: Number(r?.clicks ?? 0),
        costMicros: Number(r?.cost ?? 0),
        ordersMilli: Number(r?.orders ?? 0),
        salesMicros: Number(r?.sales ?? 0),
      };
    };
    const change = explainChange(
      [...new Set(rows.map((r) => r.campaign))].map((campaign) => ({
        campaign,
        before: side(campaign, false),
        after: side(campaign, true),
      })),
    );
    if (!change) continue;
    const [fresh] = await tx.query<{ searches: number; cost: number }>(
      `select count(*)::int as searches, coalesce(sum(cost), 0)::bigint as cost from (
         select lower(term) as term, sum(cost_micros) as cost from facts
         where account_id = $1 and day >= $2 and ${LIVE} group by 1
         having min(day) >= $3 and sum(orders_milli) = 0) t`,
      [a.id, from, middle],
    );
    changes.push({
      accountId: a.id,
      label: a.label,
      currency: a.currency,
      from,
      middle,
      to,
      change,
      fresh: { searches: fresh?.searches ?? 0, costMicros: Number(fresh?.cost ?? 0) },
    });
  }

  return {
    changes,
    meta: meta
      ? {
          currency: meta.currency ?? accounts[0]?.currency ?? 'USD',
          ...checkMeta(meta, settings, meta.currency ?? accounts[0]?.currency ?? 'USD'),
        }
      : null,
    files: stored.map((s) => ({
      id: s.id,
      kind: s.kind,
      accountId: s.account_id,
      fileName: s.file_name,
      rows: s.data.rows.length,
      from: s.data.from,
      to: s.data.to,
      at: s.at,
    })),
    tracking: orders
      ? checkTracking(
          orders,
          get('analytics', null),
          google ? get('conversions', google.id) : null,
          meta,
        )
      : null,
    shop,
    pmax,
    amazon: accounts
      .filter((a) => a.platform === 'amazon')
      .map((a) => ({
        accountId: a.id,
        label: a.label,
        currency: a.currency,
        profit: ((ads) => (ads && costs ? productProfit(ads.rows, costs.rows, settings) : null))(
          get('products', a.id),
        ),
        ...checkAmazon(
          {
            placement: get('placement', a.id),
            products: get('products', a.id),
            purchased: get('purchased', a.id),
            share: get('share', a.id),
            budget: get('budget', a.id),
          },
          settings,
          a.currency,
        ),
      })),
  };
}
