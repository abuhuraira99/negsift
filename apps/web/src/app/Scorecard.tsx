import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link } from 'wouter';
import type { Scorecard as Data, ScoreRow } from '@negsift/api';
import { api } from '../lib/api.ts';
import { cash, count, formatDay, plural } from '../lib/format.ts';
import { canApprove, useRefresh } from '../lib/session.ts';
import type { Client, Me } from '../lib/types.ts';
import { Button, Loaded, messageOf, Note, useToast } from '../ui/ui.tsx';

const STEP = { stop: 'Stop', lower: 'Lower', raise: 'Raise', wait: 'Wait', hold: 'Hold' } as const;
const DUE: ReadonlySet<string> = new Set(['stop', 'lower', 'raise']);

function why(r: ScoreRow): string {
  const orders = plural(Math.round(r.ordersMilli / 1000), 'order');
  if (r.ratio === null)
    return r.step === 'stop'
      ? `${count(r.clicks)} clicks and no order in four weeks.`
      : 'No order yet, and too few clicks to say why.';
  const cost =
    r.ratio >= 1.95
      ? `${r.ratio.toFixed(1)} times what it may cost`
      : r.ratio > 1
        ? `${Math.round((r.ratio - 1) * 100)}% over what it may cost`
        : `${Math.round((1 - r.ratio) * 100)}% under what it may cost`;
  const next = {
    stop: 'Pause it, or start again with a new idea.',
    lower: 'Take 20% off its budget or bids.',
    raise: 'Give it 20% more budget, then look again next week.',
    wait: 'Too close to call.',
    hold: 'Leave it as it is.',
  }[r.step];
  return `${orders}, and one costs ${cost}. ${next}`;
}

export default function Scorecard({ client, me }: { client: Client; me: Me }): ReactNode {
  const query = useQuery({
    queryKey: ['scorecard', client.id],
    queryFn: () => api.get<Data>(`/clients/${client.id}/scorecard`),
  });
  const [all, setAll] = useState(false);
  const queries = useQueryClient();
  const toast = useToast();
  const approver = canApprove(me);
  const mark = async (week: string, r: ScoreRow): Promise<void> => {
    const done = r.doneBy === null;
    // It shows at once. A refusal puts it back.
    queries.setQueryData<Data>(
      ['scorecard', client.id],
      (d) =>
        d && {
          ...d,
          rows: d.rows.map((x) =>
            x.source === r.source && x.campaign === r.campaign
              ? { ...x, doneBy: done ? (me.person?.name ?? '') : null }
              : x,
          ),
        },
    );
    try {
      await api.post(`/clients/${client.id}/scorecard`, {
        week,
        source: r.source,
        campaign: r.campaign,
        step: r.step,
        done,
      });
    } catch (e) {
      toast(messageOf(e));
      await query.refetch();
    }
  };
  return (
    <div className="page">
      <Loaded query={query}>
        {(card) => {
          if (!card.week || !card.to)
            return (
              <div className="sheet empty">
                <h1>No reports yet</h1>
                <p className="soft">Import a report, and every campaign gets one step a week.</p>
                <Link href={`/c/${client.id}/import`} className="btn main">
                  Import a report
                </Link>
              </div>
            );
          const { week } = card;
          const due = card.rows.filter((r) => DUE.has(r.step));
          const rest = card.rows.filter((r) => !DUE.has(r.step));
          const done = due.filter((r) => r.doneBy !== null).length;
          return (
            <>
              <div className="page-head">
                <div>
                  <h1>
                    {due.length === 0
                      ? 'Nothing is due this week'
                      : done === due.length
                        ? 'Everything due this week is done'
                        : `${plural(due.length - done, 'step')} left this week`}
                  </h1>
                  <p>
                    Week of {formatDay(week)}, judged on the four weeks up to{' '}
                    {formatDay(card.to, false)}. {done} of {due.length} done.
                  </p>
                </div>
              </div>
              {card.missed.length > 0 && (
                <Note tone="warn">
                  Missed last week, and still due:{' '}
                  {card.missed
                    .map((m) => `${STEP[m.step].toLowerCase()} "${m.campaign}" on ${m.label}`)
                    .join('; ')}
                  .
                </Note>
              )}
              {due.length > 0 && (
                <section className="sheet fact" aria-label="Due this week">
                  <ul className="steps-list">
                    {due.map((r) => (
                      <li
                        key={`${r.source}/${r.campaign}`}
                        data-done={r.doneBy !== null || undefined}
                      >
                        <span className="step" data-step={r.step}>
                          {STEP[r.step]}
                        </span>
                        <div className="say">
                          <b>{r.campaign}</b>
                          <div className="soft">
                            {r.label}, {cash(r.costMicros, r.currency)}. {why(r)}
                            {r.doneBy ? ` Done by ${r.doneBy}.` : ''}
                          </div>
                        </div>
                        {approver && (
                          <Button
                            small
                            aria-pressed={r.doneBy !== null}
                            kind={r.doneBy !== null ? 'main' : undefined}
                            aria-label={`${r.doneBy !== null ? 'Take back' : 'Mark as done'}: ${r.campaign}`}
                            onClick={() => void mark(week, r)}
                          >
                            <Check size={16} aria-hidden />
                            Done
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {rest.length > 0 && (
                <div>
                  <Button small onClick={() => setAll(!all)} aria-expanded={all}>
                    {all ? 'Hide' : 'Show'} {plural(rest.length, 'campaign')} to leave alone
                  </Button>
                </div>
              )}
              {all && (
                <section className="sheet fact" aria-label="Leave alone">
                  <ul className="steps-list">
                    {rest.map((r) => (
                      <li key={`${r.source}/${r.campaign}`}>
                        <span className="step">{STEP[r.step]}</span>
                        <div className="say">
                          <b>{r.campaign}</b>
                          <div className="soft">
                            {r.label}, {cash(r.costMicros, r.currency)}. {why(r)}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <h2>Budget for the month</h2>
              <div className="paces">
                {card.pacing.map((p) => (
                  <Pacing key={`${p.source}/${p.pace?.budgetMicros}`} p={p} client={client} />
                ))}
              </div>
              <p>
                Negsift doesn't change campaigns. Make the change in the ad account, then press
                Done. It goes into the log.
              </p>
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function Pacing({ p, client }: { p: Data['pacing'][number]; client: Client }): ReactNode {
  const refresh = useRefresh();
  const toast = useToast();
  const [editing, setEditing] = useState(p.pace === null);
  const [busy, setBusy] = useState(false);
  const { pace } = p;
  const money = (n: number): string => cash(n, p.currency, true);
  const save = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const value = Number(new FormData(e.currentTarget).get('budget'));
    const { [p.source]: _old, ...others } = client.settings.budgets ?? {};
    setBusy(true);
    try {
      await api.patch(`/clients/${client.id}`, {
        settings: {
          ...client.settings,
          budgets: value > 0 ? { ...others, [p.source]: Math.round(value * 1e6) } : others,
        },
      });
      await refresh();
    } catch (error) {
      toast(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const top = pace ? Math.max(pace.budgetMicros, pace.endMicros) : 1;
  return (
    <section className="sheet fact" style={{ padding: '1.25rem 1.5rem' }}>
      <h3>{p.label}</h3>
      <p>
        {money(p.spentMicros)} spent in {MONTHS[Number(p.month.slice(5)) - 1]}
        {pace ? ` of ${money(pace.budgetMicros)}` : ''}.
      </p>
      {pace && (
        <>
          <div
            className="pace"
            data-state={pace.state}
            role="img"
            aria-label={`Spent ${money(pace.spentMicros)}, on course for ${money(pace.endMicros)}, budget ${money(pace.budgetMicros)}`}
          >
            <i className="end" style={{ width: `${(pace.endMicros / top) * 100}%` }} />
            <i style={{ width: `${(pace.spentMicros / top) * 100}%` }} />
            <b style={{ left: `calc(${(pace.budgetMicros / top) * 100}% - 4px)` }} />
          </div>
          <p className={pace.state === 'over' ? 'loss strong' : 'strong'}>
            {pace.state === 'fine'
              ? `On course for ${money(pace.endMicros)}.`
              : pace.state === 'over'
                ? `Ends at ${money(pace.endMicros)}, ${money(pace.endMicros - pace.budgetMicros)} too much.`
                : `Ends at ${money(pace.endMicros)}, ${money(pace.budgetMicros - pace.endMicros)} unused.`}
          </p>
          {pace.state !== 'fine' && pace.daysLeft > 0 && (
            <p className="soft">
              {cash(pace.perDayMicros, p.currency)} a day for {plural(pace.daysLeft, 'day')} would
              end on the budget.
            </p>
          )}
        </>
      )}
      {editing ? (
        <form
          className="row"
          style={{ marginTop: '0.75rem', flexWrap: 'nowrap' }}
          onSubmit={(e) => void save(e)}
        >
          <input
            className="input"
            name="budget"
            type="number"
            min={0}
            step={1}
            defaultValue={pace ? Math.round(pace.budgetMicros / 1e6) : undefined}
            placeholder={`Budget in ${p.currency}`}
            aria-label={`Monthly budget for ${p.label} in ${p.currency}`}
          />
          <Button small type="submit" busy={busy}>
            Save
          </Button>
        </form>
      ) : (
        <Button
          small
          kind="plain"
          style={{ marginLeft: '-0.95rem' }}
          onClick={() => setEditing(true)}
        >
          Change the budget
        </Button>
      )}
    </section>
  );
}
