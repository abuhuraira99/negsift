import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, Keyboard, LayoutList, Table2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'wouter';
import type { QueueRow } from '@negsift/api';
import { addDays } from '@negsift/engine';
import type { SuggestionKind } from '@negsift/engine';
import {
  cash,
  count,
  efficiency,
  efficiencyName,
  KIND_NAMES,
  KIND_ORDER,
  orderCount,
  plural,
  sure,
  today,
} from '../lib/format.ts';
import { glow } from '../lib/lights.ts';
import { canApprove } from '../lib/session.ts';
import type { Client, Me } from '../lib/types.ts';
import { Building } from '../ui/lights.tsx';
import { Button, Dialog, isTyping, Loaded, useMedia, useToast } from '../ui/ui.tsx';
import { Edit } from './Edit.tsx';
import type { AdGroup } from './Edit.tsx';
import { Findings } from './Findings.tsx';
import { actionOf, brief, doing, Lines, Reject, sign, Ticket } from './Ticket.tsx';
import { useQueue } from './useQueue.ts';

type Filter = SuggestionKind | 'all' | 'ready' | 'recommended' | 'later';
type Sort = 'waste' | 'subject' | 'kind' | 'clicks' | 'orders' | 'weekly' | 'sure';
type Open = 'reject' | 'snooze' | 'edit' | 'lines' | 'keys' | null;

const WASTE: ReadonlySet<string> = new Set(['block', 'block_phrase', 'compete']);
const byMoney = (a: QueueRow, b: QueueRow): number => b.weekly_micros - a.weekly_micros;
const COMPARE: Record<Sort, (a: QueueRow, b: QueueRow) => number> = {
  // Money being lost comes before money that could be moved around.
  waste: (a, b) => Number(WASTE.has(b.kind)) - Number(WASTE.has(a.kind)) || byMoney(a, b),
  subject: (a, b) => a.subject.localeCompare(b.subject),
  kind: (a, b) =>
    KIND_ORDER.indexOf(a.data.kind) - KIND_ORDER.indexOf(b.data.kind) || byMoney(a, b),
  clicks: (a, b) => b.data.evidence.totals.clicks - a.data.evidence.totals.clicks,
  orders: (a, b) => b.data.evidence.totals.ordersMilli - a.data.evidence.totals.ordersMilli,
  weekly: byMoney,
  sure: (a, b) => b.confidence - a.confidence || byMoney(a, b),
};

const TABS = [
  ['queue', 'To review'],
  ['watch', 'Watching'],
  ['jumps', 'Spend jumps'],
  ['overlap', 'In several campaigns'],
  ['protected', 'Protected'],
] as const;

export function Review({ client, me, tab }: { client: Client; me: Me; tab: string }): ReactNode {
  if (tab !== 'queue') {
    return (
      <div className="page">
        <ReviewTabs client={client} tab={tab} />
        <Findings client={client} tab={tab} />
      </div>
    );
  }
  return <QueueScreen client={client} me={me} />;
}

export function ReviewTabs({ client, tab }: { client: Client; tab: string }): ReactNode {
  return (
    <nav className="subnav" aria-label="Review">
      {TABS.map(([id, name]) => (
        <Link
          key={id}
          href={`/c/${client.id}${id === 'queue' ? '' : `/${id}`}`}
          aria-current={tab === id ? 'page' : undefined}
        >
          {name}
        </Link>
      ))}
    </nav>
  );
}

function QueueScreen({ client, me }: { client: Client; me: Me }): ReactNode {
  const { query, decide, undo, edit, returned } = useQueue(client.id);
  if (query.data === undefined) return <Loaded query={query}>{() => null}</Loaded>;
  return (
    <Desk
      client={client}
      me={me}
      rows={query.data}
      decide={decide}
      undo={undo}
      edit={edit}
      returned={returned}
    />
  );
}

function Desk({
  client,
  me,
  rows,
  decide,
  undo,
  edit,
  returned,
}: { client: Client; me: Me; rows: readonly QueueRow[] } & Pick<
  ReturnType<typeof useQueue>,
  'decide' | 'undo' | 'edit' | 'returned'
>): ReactNode {
  const approver = canApprove(me);
  const toast = useToast();
  const phone = useMedia('(max-width: 860px)');
  const [filter, setFilter] = useState<Filter>('all');
  const [account, setAccount] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('waste');
  const [cursor, setCursor] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [table, setTable] = useState(() => localStorage.getItem('negsift-view') === 'table');
  const [reading, setReading] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const find = useRef<HTMLInputElement>(null);

  const todo = useMemo(() => rows.filter((r) => r.status !== 'approved'), [rows]);
  const waiting = useMemo(() => todo.some((r) => r.status !== 'snoozed'), [todo]);
  const approved = useMemo(() => rows.filter((r) => r.status === 'approved'), [rows]);
  const inAccount = useMemo(() => {
    const text = search.trim().toLowerCase();
    return todo.filter(
      (r) =>
        (!account || r.account_id === account) && (!text || r.subject.toLowerCase().includes(text)),
    );
  }, [todo, account, search]);
  const matches = useCallback(
    (r: QueueRow, f: Filter) =>
      f === 'later'
        ? r.status === 'snoozed'
        : r.status !== 'snoozed' &&
          (f === 'all' ||
            (f === 'ready'
              ? !!r.data.readyBy
              : f === 'recommended'
                ? r.status === 'recommended'
                : r.kind === f)),
    [],
  );
  const shown = useMemo(
    () => inAccount.filter((r) => matches(r, filter)).sort(COMPARE[sort]),
    [inAccount, filter, matches, sort],
  );

  // When a decided row leaves, the cursor keeps its place in the list and the next one slides in under it.
  const [place, setPlace] = useState(0);
  const found = shown.findIndex((r) => r.id === cursor);
  const index = found >= 0 ? found : Math.min(place, shown.length - 1);
  const row = shown[index];
  const goTo = (id: string | null): void => {
    setCursor(id);
    const at = shown.findIndex((r) => r.id === id);
    setPlace(at >= 0 ? at : Math.max(index, 0));
  };

  // An undo goes back to what it brought back, whatever is being filtered.
  const [seen, setSeen] = useState(returned);
  if (returned !== seen) {
    setSeen(returned);
    if (returned) {
      setCursor(returned.id);
      if (!shown.some((r) => r.id === returned.id)) {
        setFilter('all');
        setSearch('');
        setAccount('');
      }
    }
  }

  const targets = picked.size > 0 ? shown.filter((r) => picked.has(r.id)) : row ? [row] : [];
  const finish = (ids: readonly string[]): void => {
    setPicked(new Set());
    setOpen(null);
    // Keep the cursor where it is; the decided row leaves and the next takes its place.
    if (ids.includes(row?.id ?? '')) {
      setCursor(shown.find((r, i) => i > index && !ids.includes(r.id))?.id ?? null);
      setPlace(shown.slice(0, index).filter((r) => !ids.includes(r.id)).length);
    }
    if (phone) setReading(shown.length > ids.length);
    // The last match is decided, so the search has done its job.
    if (shown.every((r) => ids.includes(r.id))) {
      setSearch('');
      setFilter('all');
    }
  };
  const yes = (): void => {
    if (targets.length === 0) return;
    const incomplete =
      approver &&
      targets.find((r) => {
        const a = actionOf(r);
        return a.type === 'keyword' && !a.campaign;
      });
    if (incomplete) {
      goTo(incomplete.id);
      setPicked(new Set());
      setOpen('edit');
      toast(`Choose where to add "${incomplete.subject}" first`);
      return;
    }
    const ids = targets.map((r) => r.id);
    decide(ids, { type: approver ? 'approve' : 'recommend' });
    finish(ids);
  };
  const move = (to: number): void => {
    const next = shown[Math.max(0, Math.min(shown.length - 1, to))];
    if (next) goTo(next.id);
  };
  const toggle = (id: string): void =>
    setPicked((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const showTable = (on: boolean): void => {
    setTable(on);
    localStorage.setItem('negsift-view', on ? 'table' : 'ticket');
  };
  const act = (what: 'yes' | 'reject' | 'snooze' | 'edit' | 'lines'): void => {
    if (what === 'yes') yes();
    // Opened before the next key arrives, so R then 2 works however fast it is typed.
    else if (row) flushSync(() => setOpen(what));
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = (e) => {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        open ||
        document.querySelector('dialog[open], .menu:popover-open')
      )
        return;
      if (isTyping(e.target)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      const onButton = e.target instanceof HTMLElement && e.target.matches('button, a, input');
      const moves: Record<string, () => void> = {
        j: () => move(index + 1),
        ArrowDown: () => move(index + 1),
        k: () => move(index - 1),
        ArrowUp: () => move(index - 1),
        Home: () => move(0),
        End: () => move(shown.length - 1),
        a: yes,
        r: () => act('reject'),
        s: () => act('snooze'),
        e: () => act('edit'),
        o: () => act('lines'),
        u: undo,
        z: undo,
        x: () => (row && toggle(row.id), move(index + 1)),
        t: () => showTable(!table),
        '/': () => find.current?.focus(),
        '?': () => setOpen('keys'),
        Escape: () => (picked.size > 0 ? setPicked(new Set()) : setReading(false)),
      };
      if (e.key === 'Enter' && !onButton && table && row) {
        showTable(false);
        return;
      }
      const run = moves[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!run || (e.repeat && !/^(?:Arrow|j$|k$)/i.test(e.key))) return;
      e.preventDefault();
      run();
    };
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent): void => keys.current(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  const homes = useMemo(() => {
    const seen = new Map<string, AdGroup>();
    for (const r of rows) {
      if (r.account_id !== row?.account_id) continue;
      const add = (h: AdGroup): void =>
        void (
          h.campaign &&
          h.adGroup &&
          seen.set(`${h.campaign}/${h.adGroup}`, {
            campaign: h.campaign,
            adGroup: h.adGroup,
            adProduct: h.adProduct,
          })
        );
      r.data.places.forEach((p) => p.targets.some((t) => t.matchType !== 'auto') && add(p));
      const a = r.data.action;
      if (a.type === 'keyword') add(a);
    }
    return [...seen.values()].sort((a, b) => (a.campaign < b.campaign ? -1 : 1));
  }, [rows, row?.account_id]);

  const filters: Filter[] = ['all', 'ready', 'recommended', ...KIND_ORDER, 'later'];
  const names: Record<Filter, string> = {
    all: 'All',
    ready: 'Ready',
    recommended: 'Recommended',
    later: 'Later',
    ...KIND_NAMES,
  };
  const allPicked = shown.length > 0 && shown.every((r) => picked.has(r.id));

  return (
    <div className="desk" data-open={reading || undefined}>
      {table && <h1 className="sr">Suggestions for {client.name}</h1>}
      <ReviewTabs client={client} tab="queue" />
      <div className={`review${table ? ' as-table' : ''}`} data-open={reading || undefined}>
        <section className="pane list" aria-label="Suggestions">
          <div className="filters">
            <div className="kinds" role="group" aria-label="Show">
              {filters.map((f) => {
                const n = inAccount.filter((r) => matches(r, f)).length;
                return n === 0 && f !== 'all' ? null : (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    onClick={() => (setFilter(f), setPicked(new Set()))}
                  >
                    {names[f]} <span>{n}</span>
                  </button>
                );
              })}
            </div>
            <div className="find">
              <input
                ref={find}
                className="input"
                type="search"
                placeholder="Find a search"
                aria-label="Find a search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <span className="row" style={{ gap: 2, flexWrap: 'nowrap' }}>
                <button
                  type="button"
                  className="hit hide-small"
                  onClick={() => showTable(!table)}
                  title={table ? 'One at a time (T)' : 'Everything in a table (T)'}
                  aria-label={table ? 'Show one at a time' : 'Show everything in a table'}
                >
                  {table ? <LayoutList size={19} aria-hidden /> : <Table2 size={19} aria-hidden />}
                </button>
                <button
                  type="button"
                  className="hit hide-small"
                  onClick={() => setOpen('keys')}
                  title="Keyboard (?)"
                  aria-label="Keyboard shortcuts"
                >
                  <Keyboard size={19} aria-hidden />
                </button>
              </span>
            </div>
            {client.accounts.length > 1 && (
              <select
                className="input"
                style={{ minHeight: 40, paddingBlock: '0.3rem' }}
                aria-label="Ad account"
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              >
                <option value="">All ad accounts</option>
                {client.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          {shown.length === 0 ? (
            <Nothing
              client={client}
              filtered={waiting}
              approved={approved.length}
              clear={() => (setFilter('all'), setSearch(''), setAccount(''))}
            />
          ) : (
            <Rows
              rows={shown}
              client={client}
              table={table}
              sort={sort}
              onSort={setSort}
              index={index}
              picked={picked}
              onToggle={toggle}
              onPick={(id) => (goTo(id), setReading(true))}
              onOpen={(id) => (goTo(id), showTable(false))}
            />
          )}
          {(picked.size > 0 || table || filter === 'ready') && shown.length > 0 && (
            <div className="selected-bar">
              <label className="check">
                <input
                  type="checkbox"
                  checked={allPicked}
                  onChange={() =>
                    setPicked(allPicked ? new Set() : new Set(shown.map((r) => r.id)))
                  }
                />
                <span>
                  {picked.size > 0 ? `${picked.size} picked` : `Pick all ${shown.length}`}
                </span>
              </label>
              <span className="push" />
              <Button small kind="main" disabled={targets.length === 0} onClick={yes}>
                {approver ? 'Approve' : 'Recommend'}
                {picked.size > 1 ? ` ${picked.size}` : ''}
              </Button>
              <Button small disabled={targets.length === 0} onClick={() => setOpen('reject')}>
                Reject
              </Button>
              <Button small disabled={targets.length === 0} onClick={() => setOpen('snooze')}>
                Later
              </Button>
            </div>
          )}
        </section>
        {!table && (
          <section className="pane main" aria-label="The suggestion">
            {row && (
              <Ticket
                key={row.id}
                row={row}
                account={client.accounts.find((a) => a.id === row.account_id)}
                settings={client.settings}
                approver={approver}
                onAct={act}
                onBack={() => setReading(false)}
                clientId={client.id}
              />
            )}
          </section>
        )}
        <Receipt
          client={client}
          approver={approver}
          approved={approved}
          todo={todo}
          here={row?.id}
          onGo={(id) => {
            if (!shown.some((r) => r.id === id)) {
              setFilter('all');
              setSearch('');
              setAccount('');
            }
            goTo(id);
          }}
          onRemove={(id) => decide([id], { type: 'reopen' })}
        />
        {open === 'reject' && (
          <Reject
            count={targets.length}
            onClose={() => setOpen(null)}
            onDone={(reason) => {
              const ids = targets.map((r) => r.id);
              decide(ids, { type: 'reject', reason });
              finish(ids);
            }}
          />
        )}
        {open === 'snooze' && (
          <Snooze
            onClose={() => setOpen(null)}
            onDone={(until) => {
              const ids = targets.map((r) => r.id);
              decide(ids, { type: 'snooze', until });
              finish(ids);
            }}
          />
        )}
        {open === 'edit' && row && (
          <Edit
            row={row}
            homes={homes}
            onClose={() => setOpen(null)}
            onSave={(action) => edit(row.id, action)}
          />
        )}
        {open === 'lines' && row && (
          <Lines clientId={client.id} row={row} onClose={() => setOpen(null)} />
        )}
        {open === 'keys' && <Keys approver={approver} onClose={() => setOpen(null)} />}
      </div>
    </div>
  );
}

function Rows({
  rows,
  client,
  table,
  sort,
  onSort,
  index,
  picked,
  onToggle,
  onPick,
  onOpen,
}: {
  sort: Sort;
  onSort: (s: Sort) => void;
  rows: readonly QueueRow[];
  client: Client;
  table: boolean;
  index: number;
  picked: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onPick: (id: string) => void;
  onOpen: (id: string) => void;
}): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const size = table ? 42 : 58;
  // eslint-disable-next-line react-hooks/incompatible-library
  const list = useVirtualizer({
    count: rows.length,
    getScrollElement: () => box.current,
    estimateSize: () => size,
    overscan: 12,
    scrollPaddingStart: table ? 40 : 0,
  });
  useEffect(() => {
    list.measure();
  }, [size, list]);
  useEffect(() => {
    if (index >= 0) list.scrollToIndex(index, { align: 'auto' });
  }, [index, list]);
  const labels = new Map(client.accounts.map((a) => [a.id, a.label]));
  const goal = client.settings.goal;
  const head = (key: Sort, name: string): ReactNode => (
    <button
      type="button"
      className="sort"
      data-on={sort === key}
      onClick={() => onSort(sort === key ? 'waste' : key)}
      title={sort === key ? 'Back to waste first' : `Sort by ${name.toLowerCase()}`}
    >
      {name}
      {sort === key && <ArrowDown size={14} aria-hidden />}
    </button>
  );
  return (
    <div
      ref={box}
      className="queue"
      role="grid"
      aria-label="Suggestions"
      aria-rowcount={rows.length}
      aria-activedescendant={rows[index] ? `row-${rows[index].id}` : undefined}
      tabIndex={0}
    >
      {table && (
        <div className="grid-head" role="row">
          <span role="columnheader">
            <span className="sr">Pick</span>
          </span>
          <span role="columnheader" aria-sort={sort === 'subject' ? 'ascending' : undefined}>
            {head('subject', 'Search or keyword')}
          </span>
          <span role="columnheader">{head('kind', 'Suggestion')}</span>
          <span role="columnheader">Change</span>
          <span role="columnheader">Account</span>
          <span role="columnheader" className="num">
            {head('clicks', 'Clicks')}
          </span>
          <span role="columnheader" className="num">
            {head('orders', 'Orders')}
          </span>
          <span role="columnheader" className="num">
            {efficiencyName(goal)}
          </span>
          <span role="columnheader" className="num">
            {head('weekly', 'A week')}
          </span>
          <span role="columnheader" className="num">
            {head('sure', 'Sure')}
          </span>
        </div>
      )}
      <div role="rowgroup" style={{ height: list.getTotalSize(), position: 'relative' }}>
        {list.getVirtualItems().map((item) => {
          const r = rows[item.index];
          if (!r) return null;
          const t = r.data.evidence.totals;
          const tick = (
            <span
              role="gridcell"
              className="box"
              onClick={(e) => (e.stopPropagation(), e.target === e.currentTarget && onToggle(r.id))}
            >
              <input
                type="checkbox"
                tabIndex={-1}
                aria-label={`Pick ${r.subject}`}
                checked={picked.has(r.id)}
                onChange={() => onToggle(r.id)}
              />
            </span>
          );
          const shared = {
            id: `row-${r.id}`,
            role: 'row',
            'aria-rowindex': item.index + 1,
            'aria-selected': item.index === index,
            style: { transform: `translateY(${item.start}px)` },
            onClick: () => onPick(r.id),
            onDoubleClick: () => onOpen(r.id),
          } as const;
          return table ? (
            <div key={r.id} {...shared} className="grid-row">
              {tick}
              <b role="gridcell" className="clip" title={r.subject}>
                {r.subject}
                {r.data.action.type === 'bid' && (
                  <span className="soft" style={{ fontWeight: 450 }}>
                    {' '}
                    in {r.data.action.campaign}
                  </span>
                )}
              </b>
              <span role="gridcell" className="clip" title={doing(r)}>
                {KIND_NAMES[r.data.kind]}
              </span>
              <span role="gridcell" className="clip num-left" title={doing(r)}>
                {brief(r)}
              </span>
              <span role="gridcell" className="clip soft">
                {labels.get(r.account_id)}
              </span>
              <span role="gridcell" className="num">
                {count(t.clicks)}
              </span>
              <span role="gridcell" className="num">
                {orderCount(t)}
              </span>
              <span role="gridcell" className="num">
                {efficiency(t, goal, r.data.currency)}
              </span>
              <span role="gridcell" className="num strong">
                {sign(r)}
                {cash(r.weekly_micros, r.data.currency)}
              </span>
              <span role="gridcell" className="num">
                {sure(r.confidence)}
              </span>
            </div>
          ) : (
            <div key={r.id} {...shared} className="pick">
              {tick}
              <span role="gridcell" style={{ minWidth: 0 }}>
                <b className="clip">{r.subject}</b>
                <small className="clip">
                  {KIND_NAMES[r.data.kind]},{' '}
                  {r.data.action.type === 'bid' ? r.data.action.campaign : labels.get(r.account_id)}
                  {r.status === 'recommended' ? ', recommended' : r.data.readyBy ? ', ready' : ''}
                </small>
              </span>
              <span role="gridcell" className="money">
                {sign(r)}
                {cash(r.weekly_micros, r.data.currency)}
                <small>{sure(r.confidence)} sure</small>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Nothing({
  client,
  filtered,
  approved,
  clear,
}: {
  client: Client;
  filtered: boolean;
  approved: number;
  clear: () => void;
}): ReactNode {
  if (filtered) {
    return (
      <div className="empty">
        <h2>Nothing matches</h2>
        <Button small onClick={clear}>
          Show everything
        </Button>
      </div>
    );
  }
  const judged = client.run?.accounts.some((a) => a.judgeable);
  if (!client.run || client.run.accounts.length === 0) {
    return (
      <div className="empty">
        <h2>No reports yet</h2>
        <p className="soft">Import a search term report and suggestions appear here.</p>
        <Link href={`/c/${client.id}/import`} className="btn main">
          Import a report
        </Link>
      </div>
    );
  }
  return (
    <div className="empty">
      <h2>{judged ? 'All reviewed' : 'Too few orders to judge'}</h2>
      <p className="soft">
        {judged
          ? approved > 0
            ? 'Next, make the upload files.'
            : 'Nothing here needs a decision until the next report.'
          : 'These accounts show fewer than five orders in eight weeks. Check that conversions are being tracked, or import a longer period.'}
      </p>
      {approved > 0 && (
        <Link href={`/c/${client.id}/uploads`} className="btn main">
          Make upload files
        </Link>
      )}
    </div>
  );
}

/** The most windows one building can hold and still be read. */
const WINDOWS = 98;

function Receipt({
  client,
  approver,
  approved,
  todo,
  here,
  onGo,
  onRemove,
}: {
  client: Client;
  approver: boolean;
  approved: readonly QueueRow[];
  todo: readonly QueueRow[];
  here: string | undefined;
  onGo: (id: string) => void;
  onRemove: (id: string) => void;
}): ReactNode {
  const total = (rows: readonly QueueRow[]): [string, number][] => {
    const sums = new Map<string, number>();
    for (const r of rows)
      if (WASTE.has(r.kind))
        sums.set(r.data.currency, (sums.get(r.data.currency) ?? 0) + r.weekly_micros);
    return [...sums];
  };
  const lights = useMemo(() => {
    const all = [...todo, ...approved]
      .sort((a, b) => Number(WASTE.has(b.kind)) - Number(WASTE.has(a.kind)) || byMoney(a, b))
      .slice(0, WINDOWS)
      // Every row keeps its window, so a light goes out where it was.
      .sort((a, b) => (a.data.key < b.data.key ? -1 : 1));
    const most = Math.max(...all.filter((r) => WASTE.has(r.kind)).map((r) => r.weekly_micros), 1);
    return all.map((r) => ({
      id: r.id,
      state: r.status === 'approved' ? ('off' as const) : ('on' as const),
      fill: glow(r.weekly_micros, most, WASTE.has(r.kind)),
      title: `${r.subject}, ${cash(r.weekly_micros, r.data.currency)} a week`,
    }));
  }, [todo, approved]);
  const on = total(todo);
  const off = total(approved);
  return (
    <aside
      className="pane receipt side"
      data-empty={approved.length === 0}
      aria-label="Approved, not sent yet"
    >
      {lights.length > 0 && (
        <Building
          lights={lights}
          chosen={here}
          onChoose={onGo}
          label={`${plural(todo.length, 'search', 'searches')} still on, ${approved.length} switched off`}
        />
      )}
      <div className="sheet sum">
        <h2>
          {approved.length === 0
            ? 'Nothing approved yet'
            : `${plural(approved.length, 'change')} approved`}
        </h2>
        {(on.length > 0 || off.length > 0) && (
          <div className="amounts" style={{ marginTop: '0.625rem' }}>
            <div>
              <b>
                {on.map(([c, m]) => (
                  <span key={c} style={{ all: 'unset', display: 'block' }}>
                    {cash(m, c)}
                  </span>
                ))}
                {on.length === 0 && 'None'}
              </b>
              <span>a week, still on</span>
            </div>
            {off.length > 0 && (
              <div>
                <b>
                  {off.map(([c, m]) => (
                    <span key={c} style={{ all: 'unset', display: 'block' }}>
                      {cash(m, c)}
                    </span>
                  ))}
                </b>
                <span>switched off</span>
              </div>
            )}
          </div>
        )}
        {approved.length > 0 && (
          <details>
            <summary>What was approved</summary>
            <ul>
              {approved.slice(0, 60).map((r) => (
                <li key={r.id}>
                  <span className="clip" title={`${r.subject}. ${doing(r)}`}>
                    {r.subject}
                  </span>
                  <span>{cash(r.weekly_micros, r.data.currency)}</span>
                  {approver && (
                    <button
                      type="button"
                      aria-label={`Put ${r.subject} back in the queue`}
                      title="Put back"
                      onClick={() => onRemove(r.id)}
                    >
                      <X size={15} aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {approved.length > 60 && <p className="soft">And {approved.length - 60} more.</p>}
            {off.length > 0 && (
              <p className="soft" style={{ marginTop: '0.5rem' }}>
                Weekly spend over the last eight weeks. Some of it may move to other searches.
              </p>
            )}
          </details>
        )}
      </div>
      {approved.length > 0 && (
        <Link href={`/c/${client.id}/uploads`} className="btn main">
          Make upload files
        </Link>
      )}
    </aside>
  );
}

function Snooze({
  onDone,
  onClose,
}: {
  onDone: (until: string) => void;
  onClose: () => void;
}): ReactNode {
  const choices = [
    ['One week', 7],
    ['Two weeks', 14],
    ['A month', 28],
  ] as const;
  return (
    <Dialog
      title="Bring it back in"
      onClose={onClose}
      onKey={(key) => {
        const pick = choices[Number(key) - 1];
        if (pick) onDone(addDays(today(), pick[1]));
      }}
    >
      <div className="stack" style={{ gap: '0.5rem' }}>
        {choices.map(([name, days], i) => (
          <Button
            key={name}
            onClick={() => onDone(addDays(today(), days))}
            style={{ justifyContent: 'space-between' }}
          >
            {name}
            <kbd>{i + 1}</kbd>
          </Button>
        ))}
      </div>
    </Dialog>
  );
}

function Keys({ approver, onClose }: { approver: boolean; onClose: () => void }): ReactNode {
  const keys = [
    ['J K', 'Next and previous'],
    ['A', approver ? 'Approve' : 'Recommend'],
    ['R', 'Reject, then 1 to 5 for a reason'],
    ['S', 'Later, then 1 to 3'],
    ['U', 'Undo'],
    ['E', 'Edit'],
    ['O', 'Open the lines behind it'],
    ['X', 'Pick for a bulk decision'],
    ['T', 'Switch between ticket and table'],
    ['/', 'Find'],
    ['Esc', 'Drop the picks'],
  ];
  return (
    <Dialog title="Keyboard" onClose={onClose}>
      <dl className="pairs">
        {keys.map(([key, does]) => (
          <div key={key} style={{ display: 'contents' }}>
            <dt style={{ color: 'inherit' }}>{does}</dt>
            <dd>
              {key?.split(' ').map((k) => (
                <kbd key={k} style={{ marginLeft: 4 }}>
                  {k}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
