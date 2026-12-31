import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { Checks as Data } from '@negsift/api';
import { EXTRA_NAMES, PMAX_NEGATIVES } from '@negsift/engine';
import type { ExtraKind, Finding, TrackingCheck } from '@negsift/engine';
import { api } from '../lib/api.ts';
import { cash, count, formatDay, plural } from '../lib/format.ts';
import type { Client } from '../lib/types.ts';
import { Button, Loaded, messageOf, useToast } from '../ui/ui.tsx';

type Tab = 'tracking' | 'pmax' | 'amazon' | 'shop';
const TABS: readonly (readonly [Tab, string])[] = [
  ['tracking', 'Sales tracking'],
  ['pmax', 'Performance Max'],
  ['amazon', 'Amazon reports'],
  ['shop', 'Shop and ads'],
];

export default function Checks({
  client,
  tab: wanted,
}: {
  client: Client;
  tab?: string | undefined;
}): ReactNode {
  const query = useQuery({
    queryKey: ['checks', client.id],
    queryFn: () => api.get<Data>(`/clients/${client.id}/checks`),
  });
  const [, go] = useLocation();
  return (
    <div className="page">
      <Loaded query={query}>
        {(data) => {
          const filled: Record<Tab, boolean> = {
            tracking: data.tracking !== null,
            pmax: data.pmax.length > 0,
            amazon: data.amazon.some((a) => a.findings.length > 0 || a.placements.length > 0),
            shop: (data.shop?.weeks.length ?? 0) > 0,
          };
          const tab =
            TABS.find(([id]) => id === wanted)?.[0] ??
            TABS.find(([id]) => filled[id])?.[0] ??
            'tracking';
          return (
            <>
              <nav className="subnav" aria-label="Checks">
                {TABS.map(([id, name]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={tab === id}
                    onClick={() => go(`/c/${client.id}/checks/${id}`)}
                  >
                    {name}
                  </button>
                ))}
              </nav>
              {tab === 'tracking' &&
                (data.tracking ? (
                  <Tracking check={data.tracking} />
                ) : (
                  <Needs
                    client={client}
                    title="Can the numbers be trusted?"
                    text="Compares the shop's own orders with what Google Ads and Google Analytics counted. It finds sales counted twice, days with no tracking, missing orders and wrong values."
                    kinds={['orders', 'conversions', 'analytics']}
                  />
                ))}
              {tab === 'pmax' &&
                (filled.pmax ? (
                  data.pmax.map((p) => <Pmax key={p.accountId} account={p} client={client} />)
                ) : (
                  <Needs
                    client={client}
                    title="See inside Performance Max"
                    text="Import the search terms of your Performance Max campaigns like any other report. Wasteful ones appear in the review queue. Add the campaign report to see how much of the spend Google keeps hidden."
                    kinds={['campaigns']}
                  />
                ))}
              {tab === 'amazon' &&
                (filled.amazon ? (
                  data.amazon.map((a) => <Amazon key={a.accountId} account={a} />)
                ) : (
                  <Needs
                    client={client}
                    title="What Amazon's other reports show"
                    text="Finds the places where ads lose money, products that don't pay, searches with room to grow, and good campaigns that run out of budget."
                    kinds={['placement', 'products', 'purchased', 'share', 'budget']}
                  />
                ))}
              {tab === 'shop' &&
                (filled.shop && data.shop ? (
                  <Shop shop={data.shop} />
                ) : (
                  <Needs
                    client={client}
                    title="Ads against everything the shop sells"
                    text="Puts the spend of Google and Microsoft ads beside everything the shop sold, week by week."
                    kinds={['orders']}
                  />
                ))}
              {data.files.length > 0 && <Files client={client} files={data.files} />}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

const WHERE: Record<ExtraKind, string> = {
  orders:
    'Shopify: Orders, then Export. Any CSV with an order number, a date and a total works too.',
  analytics:
    'Google Analytics: Reports, Ecommerce purchases, by Transaction ID and date. Download as CSV.',
  conversions:
    'Google Ads: a report by day and conversion action, with "Conversions (by conv. time)" and its value.',
  campaigns:
    'Google Ads: Campaigns, with the columns Campaign type, Cost and Conversions. Download as CSV.',
  placement: 'Amazon Ads: the Placement report.',
  products: 'Amazon Ads: the Advertised product report.',
  purchased: 'Amazon Ads: the Purchased product report.',
  share: 'Amazon Ads: the Search term impression share report.',
  budget: 'Amazon Ads: the Budget report.',
};

function Needs({
  client,
  title,
  text,
  kinds,
}: {
  client: Client;
  title: string;
  text: string;
  kinds: readonly ExtraKind[];
}): ReactNode {
  return (
    <section className="sheet form">
      <div>
        <h1>{title}</h1>
        <p style={{ marginTop: '0.6rem' }}>{text}</p>
      </div>
      <dl className="bring">
        {kinds.map((k) => (
          <div key={k}>
            <dt>{EXTRA_NAMES[k]}</dt>
            <dd>{WHERE[k]}</dd>
          </div>
        ))}
      </dl>
      <div className="row">
        <Link href={`/c/${client.id}/import`} className="btn main">
          Add the files
        </Link>
        <a className="btn" href="../files/google-ads-weekly-export.js" download>
          Google Ads script that exports them
        </a>
      </div>
    </section>
  );
}

const LEVEL: Record<Finding['level'], string> = { fault: 'Fix', look: 'Look at', good: 'Fine' };

function Findings({ list, first = 6 }: { list: readonly Finding[]; first?: number }): ReactNode {
  const [all, setAll] = useState(false);
  return (
    <>
      <h2 className="sr">What was found</h2>
      <ul className="found">
        {list.slice(0, all ? undefined : first).map((f) => (
          <li key={f.id} data-level={f.level}>
            <span className="level">{LEVEL[f.level]}</span>
            <div>
              <h3>{f.title}</h3>
              <p>{f.detail}</p>
              {f.examples && <p className="soft">For example {f.examples.join(', ')}.</p>}
              {f.fix && (
                <p className="fix">
                  <ChevronRight size={18} aria-hidden />
                  <span>{f.fix}</span>
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      {!all && list.length > first && (
        <div>
          <Button small onClick={() => setAll(true)}>
            Show all {list.length}
          </Button>
        </div>
      )}
    </>
  );
}

function Tracking({ check }: { check: TrackingCheck }): ReactNode {
  const faults = check.findings.filter((f) => f.level === 'fault').length;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            {faults === 0
              ? 'Sales tracking looks right'
              : `Sales tracking has ${plural(faults, 'fault')}`}
          </h1>
          <p>
            {formatDay(check.from, false)} to {formatDay(check.to)}, online orders only.
          </p>
        </div>
      </div>
      <section className="sheet fact">
        <Lines check={check} />
      </section>
      <section className="sheet fact">
        <Findings list={check.findings} />
      </section>
    </>
  );
}

const SERIES = [
  ['orders', 'Shop orders'],
  ['ads', 'Google Ads'],
  ['analytics', 'Google Analytics'],
] as const;

/** Orders a day from each source, on one scale. */
function Lines({ check }: { check: TrackingCheck }): ReactNode {
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const { days } = check;
  const shown = SERIES.filter(([key]) => key === 'orders' || check[key] !== null);
  const W = 1000;
  const H = 230;
  const top = Math.max(1, ...days.flatMap((d) => shown.map(([k]) => d[k] ?? 0)));
  const x = (i: number): number =>
    days.length < 2 ? W / 2 : 8 + (i / (days.length - 1)) * (W - 16);
  const y = (n: number): number => H - 8 - (n / top) * (H - 24);
  const totals = { orders: check.orders, ads: check.ads, analytics: check.analytics };
  const here = at === null ? null : days[at];
  return (
    <figure className="lines">
      <figcaption>
        {shown.map(([key, name]) => (
          <span key={key} className={`key ${key}`}>
            <i />
            {name}{' '}
            <b>
              {count(here ? Math.round((here[key] ?? 0) * 10) / 10 : Math.round(totals[key] ?? 0))}
            </b>
          </span>
        ))}
        <span className="push soft">{here ? formatDay(here.day) : 'The whole period'}</span>
        <Button small onClick={() => setTable(!table)}>
          {table ? 'Show the lines' : 'Show as a table'}
        </Button>
      </figcaption>
      {table ? (
        <div className="table-scroll" style={{ maxHeight: 320 }}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Day</th>
                {shown.map(([key, name]) => (
                  <th key={key} scope="col" className="num">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day}>
                  <th scope="row">{formatDay(d.day, false)}</th>
                  {shown.map(([key]) => (
                    <td key={key} className="num">
                      {count(Math.round((d[key] ?? 0) * 10) / 10)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Orders a day: ${shown.map(([k, name]) => `${name} ${Math.round(totals[k] ?? 0)}`).join(', ')} in total`}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const part = (e.clientX - box.left) / box.width;
              setAt(Math.max(0, Math.min(days.length - 1, Math.round(part * (days.length - 1)))));
            }}
            onPointerLeave={() => setAt(null)}
          >
            {at !== null && <path d={`M${x(at)} 0V${H}`} className="cross" />}
            {shown.toReversed().map(([key]) => (
              <path
                key={key}
                className={key}
                d={days.map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i)} ${y(d[key] ?? 0)}`).join('')}
              />
            ))}
          </svg>
          <div className="ends soft">
            <span>{formatDay(check.from, false)}</span>
            <span>Orders a day, up to {Math.ceil(top)}</span>
            <span>{formatDay(check.to, false)}</span>
          </div>
        </>
      )}
    </figure>
  );
}

function Pmax({ account, client }: { account: Data['pmax'][number]; client: Client }): ReactNode {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Inside Performance Max</h1>
          <p>
            {account.label}, {formatDay(account.from, false)} to {formatDay(account.to)}.
          </p>
        </div>
      </div>
      {account.campaigns.map((c) => {
        const all = c.visible.costMicros + (c.hiddenMicros ?? 0);
        const part = all > 0 ? c.visible.costMicros / all : 1;
        const money = (n: number): string => cash(n, account.currency);
        return (
          <section key={c.campaign} className="sheet form">
            <div>
              <h2>{c.campaign}</h2>
              <p style={{ marginTop: '0.4rem' }}>
                {c.hiddenMicros === null
                  ? `${plural(c.searches, 'search', 'searches')} cost ${money(c.visible.costMicros)}. Add the campaign report to see how much spend has no search behind it.`
                  : `You can see the search behind ${Math.round(part * 100)}% of the spend. The other ${money(c.hiddenMicros)} went to rare searches Google keeps back, or to places without a search.`}
              </p>
            </div>
            {c.hiddenMicros !== null && (
              <div>
                <div
                  className="split-bar"
                  role="img"
                  aria-label={`${money(c.visible.costMicros)} with a search, ${money(c.hiddenMicros)} without`}
                >
                  <i style={{ flexGrow: part }} />
                  <i className="dark" style={{ flexGrow: 1 - part }} />
                </div>
                <div className="ends">
                  <span>
                    <b>{money(c.visible.costMicros)}</b> with a search
                  </span>
                  <span>
                    <b>{money(c.hiddenMicros)}</b> without
                  </span>
                </div>
              </div>
            )}
            <dl className="pairs">
              <dt>Searches you can see</dt>
              <dd>{count(c.searches)}</dd>
              <dt>Orders from them</dt>
              <dd>{count(Math.round(c.visible.ordersMilli / 100) / 10)}</dd>
              {c.negatives !== null && (
                <>
                  <dt>Negative keywords in use</dt>
                  <dd>
                    {count(c.negatives)} of {count(PMAX_NEGATIVES)}
                  </dd>
                </>
              )}
            </dl>
            <div>
              <Link href={`/c/${client.id}`} className="btn main">
                Review its searches
              </Link>
            </div>
          </section>
        );
      })}
    </>
  );
}

const VERDICT = { pays: 'Pays', loses: 'Loses money', unclear: 'Too early to say' } as const;

function Amazon({ account }: { account: Data['amazon'][number] }): ReactNode {
  const { findings, placements, currency } = account;
  if (findings.length === 0 && placements.length === 0) return null;
  const faults = findings.filter((f) => f.level === 'fault').length;
  const campaigns = [...Map.groupBy(placements, (p) => p.campaign)];
  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            {faults === 0 ? 'Nothing to fix' : `${plural(faults, 'thing')} to fix`} on{' '}
            {account.label}
          </h1>
          <p>Placements, products, impression share and budgets, against this client's target.</p>
        </div>
      </div>
      {findings.length > 0 && (
        <section className="sheet fact">
          <Findings list={findings} />
        </section>
      )}
      {campaigns.length > 0 && (
        <section className="sheet table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Campaign</th>
                <th scope="col">Placement</th>
                <th scope="col" className="num">
                  Spent
                </th>
                <th scope="col" className="num hide-small">
                  Orders
                </th>
                <th scope="col" className="num">
                  ACOS
                </th>
                <th scope="col">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.flatMap(([campaign, list]) =>
                list.map((p, i) => (
                  <tr key={`${campaign}/${p.placement}`}>
                    <th scope="row">
                      {i === 0 ? campaign : <span className="sr">{campaign}</span>}
                    </th>
                    <td>{p.placement}</td>
                    <td className="num">{cash(p.costMicros, currency)}</td>
                    <td className="num hide-small">{count(Math.round(p.ordersMilli / 1000))}</td>
                    <td className="num">
                      {p.salesMicros > 0
                        ? `${Math.round((p.costMicros / p.salesMicros) * 100)}%`
                        : 'No sales'}
                    </td>
                    <td className={p.verdict === 'loses' ? 'loss strong' : undefined}>
                      {VERDICT[p.verdict]}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

function Shop({ shop }: { shop: NonNullable<Data['shop']> }): ReactNode {
  const sales = shop.weeks.reduce((n, w) => n + w.salesMicros, 0);
  const ads = shop.weeks.reduce((n, w) => n + w.adMicros, 0);
  const top = Math.max(...shop.weeks.map((w) => Math.max(w.salesMicros, w.adMicros)), 1);
  const percent = (part: number, of: number): string =>
    of > 0 ? `${Math.round((part / of) * 100)}%` : '–';
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Ads take {percent(ads, sales)} of everything the shop sells</h1>
          <p>
            {cash(ads, shop.currency)} of Google and Microsoft ads against{' '}
            {cash(sales, shop.currency)} of sales, after refunds and without shipping and tax.
            Sellers call this TACoS. Amazon and Walmart are left out, because they sell in their own
            shops.
          </p>
        </div>
      </div>
      <section className="sheet fact">
        <h2>Sales a week, with the ad spend inside</h2>
        <div className="weeks stacked">
          {shop.weeks.map((w) => (
            <div
              key={w.week}
              title={`${cash(w.adMicros, shop.currency)} of ${cash(w.salesMicros, shop.currency)}`}
            >
              <span>{percent(w.adMicros, w.salesMicros)}</span>
              <div className="bar" style={{ height: `${(w.salesMicros / top) * 100}%` }}>
                <i style={{ height: percent(w.adMicros, w.salesMicros) }} />
              </div>
              <small>{formatDay(w.week, false)}</small>
            </div>
          ))}
        </div>
        <p className="soft" style={{ marginTop: '0.75rem' }}>
          The red part is ad spend. A week where sales fall and the share rises needs a look.
        </p>
      </section>
    </>
  );
}

function Files({ client, files }: { client: Client; files: Data['files'] }): ReactNode {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const query = useQuery({
    queryKey: ['checks', client.id],
    queryFn: () => api.get<Data>(`/clients/${client.id}/checks`),
  });
  const remove = async (id: string): Promise<void> => {
    setBusy(id);
    try {
      await api.delete(`/clients/${client.id}/extras/${id}`);
      await query.refetch();
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <details className="sheet fact files">
      <summary>{plural(files.length, 'file')} behind these checks</summary>
      <ul>
        {files.map((f) => (
          <li key={f.id}>
            <div>
              <b>{EXTRA_NAMES[f.kind]}</b>
              <div className="soft" style={{ overflowWrap: 'anywhere' }}>
                {f.fileName}, {plural(f.rows, 'line')}
                {f.from && f.to ? `, ${formatDay(f.from, false)} to ${formatDay(f.to, false)}` : ''}
              </div>
            </div>
            <Button
              small
              kind="plain"
              busy={busy === f.id}
              aria-label={`Remove ${f.fileName}`}
              onClick={() => void remove(f.id)}
            >
              <Trash2 size={17} aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <Link href={`/c/${client.id}/import`} className="btn">
        Add or replace files
      </Link>
    </details>
  );
}
