import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { api } from '../lib/api.ts';
import {
  cash,
  count,
  efficiency,
  efficiencyName,
  formatDay,
  orderCount,
  plural,
} from '../lib/format.ts';
import type { Client, Findings as Data } from '../lib/types.ts';
import { Loaded } from '../ui/ui.tsx';

/** What the analysis found that isn't a decision yet. */
export function Findings({ client, tab }: { client: Client; tab: string }): ReactNode {
  const query = useQuery({
    queryKey: ['findings', client.id],
    queryFn: () => api.get<Data>(`/clients/${client.id}/findings`),
  });
  return (
    <Loaded query={query}>
      {(data) =>
        tab === 'watch' ? (
          <Watch client={client} data={data} />
        ) : tab === 'jumps' ? (
          <Jumps client={client} data={data} />
        ) : tab === 'overlap' ? (
          <Overlaps client={client} data={data} />
        ) : (
          <Protected client={client} data={data} />
        )
      }
    </Loaded>
  );
}

const label = (client: Client, id: string): string =>
  client.accounts.find((a) => a.id === id)?.label ?? '';

function Head({ title, children }: { title: string; children: ReactNode }): ReactNode {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        <p>{children}</p>
      </div>
    </div>
  );
}

function Watch({ client, data }: { client: Client; data: Data }): ReactNode {
  // Largest first. Amounts in different currencies can't be ranked together, so those stay in groups.
  const watch = data.watch.toSorted((a, b) =>
    a.currency < b.currency
      ? -1
      : a.currency > b.currency
        ? 1
        : b.totals.costMicros - a.totals.costMicros,
  );
  return (
    <>
      <Head title={`${plural(data.watch.length, 'search', 'searches')} to watch`}>
        Most have too few clicks to be fair to them yet. Some do sell, but probably cost more than
        they bring in. Blocking those would lose the orders too, so lower the bid that lets them in
        or give them more time.
      </Head>
      <div className="sheet table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Search</th>
              <th scope="col" className="hide-small">
                Account
              </th>
              <th scope="col" className="num">
                Spent
              </th>
              <th scope="col" className="num">
                Clicks
              </th>
              <th scope="col" className="num hide-small">
                Orders
              </th>
              <th scope="col" className="num">
                What settles it
              </th>
            </tr>
          </thead>
          <tbody>
            {watch.slice(0, 200).map((w) => (
              <tr key={`${w.account}/${w.term}`}>
                <th scope="row">{w.term}</th>
                <td className="soft hide-small">{label(client, w.account)}</td>
                <td className="num strong">{cash(w.totals.costMicros, w.currency)}</td>
                <td className="num">{count(w.totals.clicks)}</td>
                <td className="num hide-small">{orderCount(w.totals)}</td>
                <td className="num">
                  {w.clicksToDecide === null
                    ? 'Sells, costs too much'
                    : `About ${plural(w.clicksToDecide, 'more click')} without an order`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Jumps({ client, data }: { client: Client; data: Data }): ReactNode {
  return (
    <>
      <Head
        title={
          data.drift.length === 0
            ? 'No unusual weeks'
            : `${plural(data.drift.length, 'campaign')} outside the usual range`
        }
      >
        {data.drift.length === 0
          ? 'Every campaign spent about what it usually does last week.'
          : 'Last week against the weeks before it. Red is the week that stands out.'}
      </Head>
      {data.drift.map((d) => {
        const top = Math.max(...d.weeks.map((w) => w.costMicros));
        return (
          <section key={`${d.account}/${d.campaign}`} className="sheet fact">
            <h2>{d.campaign}</h2>
            <p>
              {d.reason}
              {d.driver?.target ? ` Most of it came through "${d.driver.target}".` : ''}
            </p>
            <div
              className="weeks"
              role="img"
              aria-label={`Weekly spend: ${d.weeks.map((w) => cash(w.costMicros, d.currency, true)).join(', ')}`}
            >
              {d.weeks.map((w, i) => (
                <div
                  key={w.week}
                  title={`Week of ${formatDay(w.week)}: ${cash(w.costMicros, d.currency)}, ${plural(w.clicks, 'click')}`}
                >
                  <span>{cash(w.costMicros, d.currency, true)}</span>
                  <i
                    className={i === d.weeks.length - 1 ? 'out' : undefined}
                    style={{ height: `${(w.costMicros / top) * 100}%` }}
                  />
                  <small>{formatDay(w.week, false)}</small>
                </div>
              ))}
            </div>
            <p className="soft" style={{ margin: '0.75rem 0 0' }}>
              {label(client, d.account)}
            </p>
          </section>
        );
      })}
    </>
  );
}

function Overlaps({ client, data }: { client: Client; data: Data }): ReactNode {
  const goal = client.settings.goal;
  return (
    <>
      <Head title={`${plural(data.overlaps.length, 'search', 'searches')} in several campaigns`}>
        That isn't wrong by itself. When one campaign clearly wins, the queue suggests keeping only
        that one.
      </Head>
      <div className="sheet table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Search</th>
              <th scope="col">Campaign</th>
              <th scope="col" className="num">
                Spent
              </th>
              <th scope="col" className="num hide-small">
                Orders
              </th>
              <th scope="col" className="num">
                {efficiencyName(goal)}
              </th>
              <th scope="col">Verdict</th>
            </tr>
          </thead>
          {data.overlaps.slice(0, 80).map((o) => (
            <tbody key={`${o.account}/${o.term}`}>
              {o.campaigns.map((c, i) => (
                <tr key={c.campaign}>
                  {i === 0 && (
                    <th scope="rowgroup" rowSpan={o.campaigns.length}>
                      {o.term}
                      <div className="soft" style={{ fontWeight: 450 }}>
                        {label(client, o.account)}
                      </div>
                    </th>
                  )}
                  <td>{c.campaign}</td>
                  <td className="num">{cash(c.totals.costMicros, o.currency)}</td>
                  <td className="num hide-small">{orderCount(c.totals)}</td>
                  <td className="num">{efficiency(c.totals, goal, o.currency)}</td>
                  {i === 0 && (
                    <td rowSpan={o.campaigns.length}>
                      {
                        {
                          suggested: 'In the queue',
                          unclear: 'No clear winner yet',
                          protected: 'Protected',
                          handled: 'Settled by negatives',
                        }[o.outcome]
                      }
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </>
  );
}

function Protected({ client, data }: { client: Client; data: Data }): ReactNode {
  const goal = client.settings.goal;
  return (
    <>
      <Head title={`${plural(data.protectedItems.length, 'search', 'searches')} left alone`}>
        These match a brand name or a search you protected in Settings. Nothing here is ever
        suggested for blocking, misspellings included.
      </Head>
      <div className="sheet table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Search</th>
              <th scope="col">Matches</th>
              <th scope="col" className="hide-small">
                Account
              </th>
              <th scope="col" className="num">
                Spent
              </th>
              <th scope="col" className="num">
                Orders
              </th>
              <th scope="col" className="num">
                {efficiencyName(goal)}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.protectedItems.slice(0, 300).map((p) => (
              <tr key={`${p.account}/${p.term}`}>
                <th scope="row">{p.term}</th>
                <td>
                  {p.kind === 'brand' ? 'Brand' : 'Protected'}: {p.entry}
                </td>
                <td className="soft hide-small">{label(client, p.account)}</td>
                <td className="num">{cash(p.totals.costMicros, p.currency)}</td>
                <td className="num">{orderCount(p.totals)}</td>
                <td className="num">{efficiency(p.totals, goal, p.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
