import { useQuery } from '@tanstack/react-query';
import { Copy, FileSpreadsheet, Printer } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Audit as Data, AuditItem } from '@negsift/api';
import { api, save } from '../lib/api.ts';
import { cash, formatDay, plural } from '../lib/format.ts';
import type { Client, Me } from '../lib/types.ts';
import { Button, Loaded, messageOf, useToast } from '../ui/ui.tsx';

const WEEKS = [
  [
    1,
    'Week 1: repair and stop',
    'Tracking first, because every other number depends on it. Then the searches that almost surely lose money.',
  ],
  [
    2,
    'Week 2: pay less',
    'The less certain blocks, searches that run in two campaigns, and bids above what a click is worth.',
  ],
  [
    3,
    'Week 3: grow what sells',
    'Searches that sell get their own keyword, better bids and a better place.',
  ],
  [
    4,
    'Week 4: compare',
    'Import the new reports and set each change beside the same number of days before it.',
  ],
] as const;

const lost = (i: AuditItem): boolean => /^(?:Block|Keep)/.test(i.what);

export default function Audit({ client, me }: { client: Client; me: Me }): ReactNode {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['audit', client.id],
    queryFn: () => api.get<Data>(`/clients/${client.id}/audit`),
  });
  const sheet = async (): Promise<void> => {
    setBusy(true);
    try {
      save(await api.file(`/clients/${client.id}/audit/fix-list`));
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page narrow">
      <Loaded query={query}>
        {(audit) => (
          <>
            <div className="row no-print">
              <Button kind="main" onClick={() => window.print()}>
                <Printer size={18} aria-hidden />
                Print or save as PDF
              </Button>
              <Button busy={busy} onClick={() => void sheet()}>
                <FileSpreadsheet size={18} aria-hidden />
                Fix list for Excel
              </Button>
              <Button
                onClick={() =>
                  void navigator.clipboard.writeText(message(audit)).then(
                    () => toast('Copied. Paste it into Slack, email or WhatsApp'),
                    () => toast("The browser didn't allow copying"),
                  )
                }
              >
                <Copy size={18} aria-hidden />
                Copy as a message
              </Button>
            </div>
            <Paper audit={audit} agency={me.person?.agency ?? ''} demo={!!me.person?.sample} />
          </>
        )}
      </Loaded>
    </div>
  );
}

const byCurrency = (audit: Data): [string, { waste: number; spend: number }][] => {
  const sums = new Map<string, { waste: number; spend: number }>();
  for (const a of audit.accounts) {
    const s = sums.get(a.currency) ?? { waste: 0, spend: 0 };
    s.waste += a.wasteWeeklyMicros;
    s.spend += a.spendWeeklyMicros;
    sums.set(a.currency, s);
  }
  return [...sums];
};

/** The short version for a chat. */
function message(audit: Data): string {
  const top = audit.items
    .filter(lost)
    .toSorted((a, b) => (b.weeklyMicros ?? 0) - (a.weeklyMicros ?? 0))
    .slice(0, 3);
  const faults = audit.tracking?.filter((f) => f.level === 'fault') ?? [];
  return [
    `${audit.client}, ads from ${formatDay(audit.from, false)} to ${formatDay(audit.to)}`,
    ...byCurrency(audit).map(
      ([c, s]) =>
        `${cash(s.waste, c)} of ${cash(s.spend, c)} a week goes to searches that don't pay.`,
    ),
    ...(faults.length > 0 ? [`Tracking: ${faults[0]?.title}.`] : []),
    ...(top.length > 0 ? ['Switch off first:'] : []),
    ...top.map((i) => `- "${i.subject}", ${cash(i.weeklyMicros ?? 0, i.currency)} a week`),
    `${plural(audit.items.length, 'job')} on the list.`,
  ].join('\n');
}

function Paper({ audit, agency, demo }: { audit: Data; agency: string; demo: boolean }): ReactNode {
  const waste = audit.items
    .filter(lost)
    .toSorted((a, b) => (b.weeklyMicros ?? 0) - (a.weeklyMicros ?? 0));
  const faults = audit.tracking?.filter((f) => f.level !== 'good') ?? [];
  return (
    <article className="report">
      <header>
        <div className="report-brand">
          <b>{agency}</b>
          <span className="soft">{demo ? 'Demo client' : 'Ad account audit'}</span>
        </div>
        <h1>{audit.client}: where the ad money goes</h1>
        <p className="lede">
          {formatDay(audit.from)} to {formatDay(audit.to)}. {plural(audit.items.length, 'job')} in
          the order to do them.
        </p>
      </header>
      {byCurrency(audit).map(([currency, s]) => (
        <section key={currency} className="ticket report-ticket">
          {s.waste === 0
            ? `No clear waste in the ${currency} accounts, which spend ${cash(s.spend, currency)} a week.`
            : `${cash(s.waste, currency)} of ${cash(s.spend, currency)} a week goes to searches that don't pay. That is ${Math.round((s.waste / s.spend) * 100)}% of the spend.`}
        </section>
      ))}
      {audit.tracking && (
        <section>
          <h2>Can the numbers be trusted?</h2>
          {faults.length === 0 ? (
            <p>Yes. The shop's orders and the tracked sales agree.</p>
          ) : (
            faults.slice(0, 5).map((f) => (
              <div key={f.id}>
                <h3>{f.title}</h3>
                <p>{f.detail}</p>
                {f.fix && <p className="strong">{f.fix}</p>}
              </div>
            ))
          )}
        </section>
      )}
      {waste.length > 0 && (
        <section>
          <h2>Searches that cost money and don't sell</h2>
          <table className="small-table">
            <thead>
              <tr>
                <th scope="col">Search or word</th>
                <th scope="col">A week</th>
                <th scope="col">Account</th>
              </tr>
            </thead>
            <tbody>
              {waste.slice(0, 10).map((i) => (
                <tr key={`${i.account}/${i.what}/${i.subject}`}>
                  <td>
                    <b>{i.subject}</b>
                    <div className="soft">{i.why}</div>
                  </td>
                  <td>{cash(i.weeklyMicros ?? 0, i.currency)}</td>
                  <td>{i.account}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {waste.length > 10 && (
            <p className="soft">And {waste.length - 10} more in the fix list.</p>
          )}
        </section>
      )}
      <section>
        <h2>A plan for 30 days</h2>
        {WEEKS.map(([week, name, why]) => {
          const jobs = audit.items.filter((i) => i.week === week);
          const groups = [...Map.groupBy(jobs, (i) => i.what)];
          return (
            <div key={week}>
              <h3>{name}</h3>
              <p>{why}</p>
              {groups.length > 0 && (
                <ul className="plan">
                  {groups.map(([what, list]) => (
                    <li key={what}>
                      <b>
                        {what}: {list.length}
                      </b>
                      <span className="soft">
                        {list
                          .slice(0, 3)
                          .map((i) => i.subject)
                          .join('; ')}
                        {list.length > 3 ? ' and more' : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </section>
      <footer className="soft">
        Weekly amounts are averages over the period. Stopping a search ends its spend, and part of
        that money may move to other searches.{' '}
        {plural(audit.watching, 'more search', 'more searches')} had too few clicks to judge.
      </footer>
    </article>
  );
}
