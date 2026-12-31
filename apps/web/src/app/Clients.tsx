import { Plus } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { api } from '../lib/api.ts';
import { cash, count, formatDay, PLATFORM_SHORT, plural } from '../lib/format.ts';
import { useRefresh } from '../lib/session.ts';
import type { Client, Me } from '../lib/types.ts';
import { Building } from '../ui/lights.tsx';
import type { Light } from '../lib/lights.ts';
import { Button, Dialog, Loaded, messageOf, Note, Price } from '../ui/ui.tsx';

const waiting = (c: Client): number => (c.counts.open ?? 0) + (c.counts.recommended ?? 0);
const lastDay = (c: Client): string | null =>
  c.accounts.reduce<string | null>(
    (a, x) => (x.lastDay && (!a || x.lastDay < a) ? x.lastDay : a),
    null,
  );

/** One window per few suggestions, so a long queue still fits on the street. Lit ones are waiting. */
function windows(c: Client): Light[] {
  const MOST = 60;
  const open = waiting(c);
  const done = (c.counts.approved ?? 0) + (c.counts.uploaded ?? 0);
  const scale = Math.max(1, Math.ceil((open + done) / MOST));
  const on = Math.ceil(open / scale);
  return Array.from({ length: Math.max(5, on + Math.ceil(done / scale)) }, (_, i) => ({
    id: String(i),
    state: i < on ? ('on' as const) : ('off' as const),
    fill: 'var(--lit)',
    title: i < on ? 'Waiting for a decision' : 'Decided',
  }));
}

export function Clients({
  query,
  me,
}: {
  query: {
    data: Client[] | undefined;
    error: unknown;
    refetch: () => unknown;
    isFetching: boolean;
  };
  me: Me;
}): ReactNode {
  const [adding, setAdding] = useState(false);
  const mayAdd = me.person?.clientIds.length === 0;
  return (
    <div className="page">
      <Loaded query={query}>
        {(clients) => {
          const top = clients.toSorted(
            (a, b) => (b.waste[0]?.micros ?? 0) - (a.waste[0]?.micros ?? 0),
          )[0];
          const waste = top?.waste[0];
          return (
            <>
              <div className="page-head">
                <div>
                  <h1>
                    {clients.length === 0
                      ? 'Add your first client'
                      : plural(clients.length, 'client')}
                  </h1>
                  {clients.length === 0 && (
                    <p>
                      Then import a search term report from Amazon, Walmart, Google or Microsoft.
                    </p>
                  )}
                </div>
                {mayAdd && (
                  <Button
                    className="push"
                    kind={clients.length === 0 ? 'main' : undefined}
                    onClick={() => setAdding(true)}
                  >
                    <Plus size={18} aria-hidden />
                    Add a client
                  </Button>
                )}
              </div>
              {clients.length > 1 && (
                <div className="street">
                  {clients.map((c) => (
                    <Link key={c.id} href={`/c/${c.id}${c.accounts.length === 0 ? '/import' : ''}`}>
                      <Building
                        label={`${plural(waiting(c), 'suggestion')} waiting for ${c.name}`}
                        columns={5}
                        lights={windows(c)}
                      />
                      <span>
                        <b className="clip">{c.name}</b>
                        <small>
                          {c.waste.length === 0
                            ? 'No waste found'
                            : `${cash(c.waste[0]?.micros ?? 0, c.waste[0]?.currency ?? 'USD')} a week${c.waste.length > 1 ? ' and more' : ''}`}
                        </small>
                      </span>
                    </Link>
                  ))}
                </div>
              )}
              {top && waste && waste.micros > 0 && (
                <section className="ticket first-up">
                  <div>
                    <h2>Start with {top.name}</h2>
                    <p style={{ margin: '0.4rem 0 1.125rem' }}>
                      {plural(waiting(top), 'suggestion')} to review. The searches we'd switch off
                      cost this much every week.
                    </p>
                    <Link href={`/c/${top.id}`} className="btn main">
                      Review {top.name}
                    </Link>
                  </div>
                  <Price text={cash(waste.micros, waste.currency)} label="a week, for nothing" />
                </section>
              )}
              {clients.length > 0 && (
                <div className="sheet table-scroll">
                  <table className="table clients">
                    <thead>
                      <tr>
                        <th scope="col">Client</th>
                        <th scope="col" className="hide-small">
                          Accounts
                        </th>
                        <th scope="col" className="num">
                          To review
                        </th>
                        <th scope="col" className="num">
                          Waste a week
                        </th>
                        <th scope="col" className="num hide-small">
                          Approved, not sent
                        </th>
                        <th scope="col" className="num hide-small">
                          Data up to
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {clients.map((c) => {
                        const day = lastDay(c);
                        return (
                          <tr key={c.id}>
                            <th scope="row">
                              <Link href={`/c/${c.id}${c.accounts.length === 0 ? '/import' : ''}`}>
                                {c.name}
                              </Link>
                              <div className="soft" style={{ fontWeight: 450 }}>
                                {c.sells}
                              </div>
                            </th>
                            <td className="hide-small soft">
                              {[...new Set(c.accounts.map((a) => PLATFORM_SHORT[a.platform]))].join(
                                ', ',
                              ) || 'None yet'}
                            </td>
                            <td className="num strong">{count(waiting(c))}</td>
                            <td className="num strong">
                              {c.waste.length === 0
                                ? '–'
                                : c.waste.map((w) => (
                                    <div key={w.currency} className="loss">
                                      {cash(w.micros, w.currency)}
                                    </div>
                                  ))}
                            </td>
                            <td className="num hide-small">{c.counts.approved ?? '–'}</td>
                            <td className="num hide-small soft">
                              {day ? formatDay(day, false) : 'Nothing yet'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          );
        }}
      </Loaded>
      {adding && <AddClient onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddClient({ onClose }: { onClose: () => void }): ReactNode {
  const [, go] = useLocation();
  const refresh = useRefresh();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    try {
      const { id } = await api.post<{ id: string }>('/clients', {
        name: data.get('name'),
        sells: data.get('sells'),
      });
      await refresh();
      go(`/c/${id}/settings`);
    } catch (caught) {
      setError(messageOf(caught));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Add a client"
      onClose={onClose}
      actions={
        <Button kind="main" type="submit" form="add-client" busy={busy}>
          Add client
        </Button>
      }
    >
      <form id="add-client" className="stack" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Name</span>
          <input className="input" name="name" required maxLength={120} autoFocus />
        </label>
        <label className="field">
          <span>What they sell</span>
          <input className="input" name="sells" maxLength={200} />
          <small>Optional. It helps you tell clients apart.</small>
        </label>
        {error && <Note tone="bad">{error}</Note>}
      </form>
    </Dialog>
  );
}
