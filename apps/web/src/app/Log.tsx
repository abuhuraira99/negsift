import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Evidence } from '@negsift/engine';
import { api } from '../lib/api.ts';
import { cash, count, formatDay, plural, sure, when } from '../lib/format.ts';
import type { Client } from '../lib/types.ts';
import { Button, Loaded, Note } from '../ui/ui.tsx';

interface LogEvent {
  readonly id: number;
  readonly at: string;
  readonly user_name: string;
  readonly type: string;
  readonly summary: string;
  readonly detail: { readonly reason?: string; readonly evidence?: Evidence };
}

export default function Log({ client }: { client: Client }): ReactNode {
  const pages = useInfiniteQuery({
    queryKey: ['log', client.id],
    queryFn: async ({ pageParam }) =>
      (
        await api.get<{ events: LogEvent[] }>(
          `/clients/${client.id}/log${pageParam ? `?before=${pageParam}` : ''}`,
        )
      ).events,
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length === 100 ? last.at(-1)?.id : undefined),
  });
  const check = useQuery({
    queryKey: ['log-check', client.id],
    queryFn: () =>
      api.get<{ entries: number; brokenAt: number | null }>(`/clients/${client.id}/log/check`),
  });
  return (
    <div className="page narrow">
      <div className="page-head">
        <div>
          <h1>Who decided what</h1>
          <p>
            Every decision with the evidence as it stood that day. Entries can be added, never
            changed.
          </p>
        </div>
      </div>
      {check.data &&
        (check.data.brokenAt === null ? (
          <p className="row" style={{ gap: '0.5rem' }}>
            <ShieldCheck size={19} aria-hidden />
            All {count(check.data.entries)} entries are intact.
          </p>
        ) : (
          <Note tone="bad">
            Entry {check.data.brokenAt} doesn't match the ones around it. Someone changed the
            database directly.
          </Note>
        ))}
      <Loaded
        query={{
          data: pages.data?.pages.flat(),
          error: pages.error,
          refetch: pages.refetch,
          isFetching: pages.isFetching,
        }}
      >
        {(events) => (
          <>
            <ol className="sheet log">
              {events.map((e) => (
                <Entry key={e.id} e={e} currency={client.accounts[0]?.currency ?? 'USD'} />
              ))}
            </ol>
            {pages.hasNextPage && (
              <Button busy={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>
                Older entries
              </Button>
            )}
          </>
        )}
      </Loaded>
    </div>
  );
}

function Entry({ e, currency }: { e: LogEvent; currency: string }): ReactNode {
  const [open, setOpen] = useState(false);
  const v = e.detail.evidence;
  return (
    <li>
      <div>
        <p>{e.summary}</p>
        <p className="soft">
          {e.user_name}, {when(e.at)}
        </p>
        {open && v && (
          <p style={{ marginTop: '0.35rem' }}>
            {e.detail.reason} It went by {plural(v.totals.clicks, 'click')} and{' '}
            {cash(v.totals.costMicros, currency)} from {formatDay(v.from, false)} to{' '}
            {formatDay(v.to)}, and was {sure(v.confidence)} sure.
          </p>
        )}
      </div>
      {v && (
        <Button small kind="plain" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Evidence'}
        </Button>
      )}
    </li>
  );
}
