import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { addDays } from '@negsift/engine';
import { api } from '../lib/api.ts';
import { formatDay, today } from '../lib/format.ts';
import { canApprove, useRefresh } from '../lib/session.ts';
import type { Client, Me } from '../lib/types.ts';
import { Button, Loaded, messageOf, Note } from '../ui/ui.tsx';

interface ReportRow {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly publishedAt: string | null;
}

export default function Reports({ client, me }: { client: Client; me: Me }): ReactNode {
  const query = useQuery({
    queryKey: ['reports', client.id],
    queryFn: async () =>
      (await api.get<{ reports: ReportRow[] }>(`/clients/${client.id}/reports`)).reports,
  });
  const [, go] = useLocation();
  const refresh = useRefresh();
  const last = client.accounts.reduce<string | null>(
    (a, x) => (x.lastDay && (!a || x.lastDay > a) ? x.lastDay : a),
    null,
  );
  const [to, setTo] = useState(last ?? today());
  const [from, setFrom] = useState(addDays(last ?? today(), -13));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const make = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { id } = await api.post<{ id: string }>(`/clients/${client.id}/reports`, { from, to });
      await refresh();
      go(`/c/${client.id}/reports/${id}`);
    } catch (caught) {
      setError(messageOf(caught));
      setBusy(false);
    }
  };
  return (
    <div className="page narrow">
      <div className="page-head">
        <div>
          <h1>Reports for {client.name}</h1>
          <p>What was wasted, what was changed, why, and what happened next.</p>
        </div>
      </div>
      {me.person?.role !== 'client' && client.run && (
        <section className="ticket first-up">
          <div>
            <h2>Audit for a new client</h2>
            <p style={{ marginTop: '0.4rem' }}>
              Where the money goes, whether tracking can be trusted, a plan for 30 days and a fix
              list for Excel.
            </p>
          </div>
          <Link href={`/c/${client.id}/audit`} className="btn main">
            Open the audit
          </Link>
        </section>
      )}
      {canApprove(me) && (
        <form className="sheet form" onSubmit={(e) => void make(e)}>
          <div className="form-grid">
            <label className="field">
              <span>First day</span>
              <input
                className="input"
                type="date"
                required
                value={from}
                max={to}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Last day</span>
              <input
                className="input"
                type="date"
                required
                value={to}
                min={from}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </div>
          {error && <Note tone="bad">{error}</Note>}
          <div>
            <Button kind="main" type="submit" busy={busy}>
              Write the report
            </Button>
          </div>
        </form>
      )}
      <Loaded query={query}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="soft">
              {me.person?.role === 'client'
                ? "Your agency hasn't shared a report yet."
                : 'No reports yet.'}
            </p>
          ) : (
            <div className="sheet table-scroll">
              <table className="table clients">
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <th scope="row">
                        <Link href={`/c/${client.id}/reports/${r.id}`}>
                          {formatDay(r.from, false)} to {formatDay(r.to)}
                        </Link>
                      </th>
                      <td className="num soft">
                        {r.publishedAt
                          ? `Shared ${formatDay(r.publishedAt.slice(0, 10), false)}`
                          : 'Draft'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Loaded>
    </div>
  );
}
