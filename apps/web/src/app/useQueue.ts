import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import type { Decision, QueueRow, Status } from '@negsift/api';
import type { Action } from '@negsift/engine';
import { api } from '../lib/api.ts';
import { plural } from '../lib/format.ts';
import { messageOf, useToast } from '../ui/ui.tsx';

const NEXT: Record<Decision['type'], Status> = {
  approve: 'approved',
  recommend: 'recommended',
  reject: 'rejected',
  snooze: 'snoozed',
  reopen: 'open',
};
const DONE: Record<Decision['type'], string> = {
  approve: 'Approved',
  recommend: 'Recommended',
  reject: 'Rejected',
  snooze: 'Put off',
  reopen: 'Put back',
};
const BACK: Partial<Record<Status, Decision>> = {
  open: { type: 'reopen' },
  recommended: { type: 'recommend' },
  approved: { type: 'approve' },
};
const wayBack = (row: QueueRow): Decision | undefined =>
  row.status === 'snoozed' && row.snooze_until
    ? { type: 'snooze', until: row.snooze_until }
    : BACK[row.status];

export interface Queue {
  readonly query: ReturnType<typeof useQuery<QueueRow[]>>;
  decide(ids: readonly string[], decision: Decision): void;
  undo(): void;
  /** The first item the last undo brought back. A new object each time, so the same item can return twice. */
  readonly returned: { readonly id: string } | null;
  edit(id: string, action: Action): Promise<void>;
}

/** The queue with decisions that show at once. The server is told in the background, and a refusal puts things back. */
export function useQueue(clientId: string): Queue {
  const queries = useQueryClient();
  const toast = useToast();
  const key = ['queue', clientId];
  const query = useQuery<QueueRow[]>({
    queryKey: key,
    queryFn: async () =>
      (
        await api.get<{ rows: QueueRow[] }>(
          `/clients/${clientId}/queue?status=open,recommended,approved,snoozed`,
        )
      ).rows,
  });
  const [returned, setReturned] = useState<{ id: string } | null>(null);
  const history = useRef<{ ids: readonly string[]; was: ReadonlyMap<string, QueueRow> }[]>([]);
  // Requests go out one after another, so an undo can never overtake the decision it undoes.
  const line = useRef<Promise<unknown>>(Promise.resolve());

  const apply = useCallback(
    (ids: readonly string[], change: (row: QueueRow) => QueueRow | null) => {
      const wanted = new Set(ids);
      queries.setQueryData<QueueRow[]>(['queue', clientId], (rows) =>
        rows?.flatMap((r) => (wanted.has(r.id) ? (change(r) ?? []) : r)),
      );
    },
    [queries, clientId],
  );
  const send = useCallback(
    (work: () => Promise<unknown>, onFail: () => void) => {
      line.current = line.current.then(work).then(
        () =>
          Promise.all([
            queries.invalidateQueries({ queryKey: ['clients'] }),
            // Someone may already be on the upload page, which counted before this decision arrived.
            queries.invalidateQueries({ queryKey: ['export-preview', clientId] }),
          ]),
        (error: unknown) => {
          onFail();
          toast(messageOf(error));
          return queries.invalidateQueries({ queryKey: ['queue', clientId] });
        },
      );
    },
    [queries, clientId, toast],
  );

  const undo = useCallback(() => {
    const last = history.current.pop();
    if (!last) return;
    const rows = [...last.was.values()];
    setReturned(rows[0] ? { id: rows[0].id } : null);
    queries.setQueryData<QueueRow[]>(['queue', clientId], (now) => {
      const kept = (now ?? []).filter((r) => !last.was.has(r.id));
      return [...kept, ...rows].sort((a, b) => b.weekly_micros - a.weekly_micros);
    });
    send(
      async () => {
        for (const [key, group] of Map.groupBy(rows, (r) => JSON.stringify(wayBack(r)))) {
          const decision = key ? (JSON.parse(key) as Decision) : undefined;
          if (decision)
            await api.post(`/clients/${clientId}/decide`, {
              ids: group.map((r) => r.id),
              decision,
            });
        }
        if (rows.some((r) => r.kind === 'block_phrase'))
          await queries.invalidateQueries({ queryKey: ['queue', clientId] });
      },
      () => {},
    );
    toast(`Undone: ${rows.length === 1 ? rows[0]?.subject : plural(rows.length, 'decision')}`);
  }, [queries, clientId, send, toast]);

  const decide = useCallback(
    (ids: readonly string[], decision: Decision) => {
      const rows = (queries.getQueryData<QueueRow[]>(['queue', clientId]) ?? []).filter((r) =>
        ids.includes(r.id),
      );
      if (rows.length === 0) return;
      const was = new Map(rows.map((r) => [r.id, r]));
      history.current.push({ ids, was });
      if (history.current.length > 50) history.current.shift();
      const status = NEXT[decision.type];
      // The server refuses if one of these changed since it was shown.
      const versions = Object.fromEntries(rows.map((r) => [r.id, r.version]));
      apply(ids, (r) =>
        status === 'rejected'
          ? null
          : { ...r, status, snooze_until: decision.type === 'snooze' ? decision.until : null },
      );
      send(
        async () => {
          await api.post(`/clients/${clientId}/decide`, { ids, decision, versions });
          // Rejecting a word block brings back the single searches it covered.
          if (rows.some((r) => r.kind === 'block_phrase'))
            await queries.invalidateQueries({ queryKey: ['queue', clientId] });
        },
        () => history.current.pop(),
      );
      toast(
        `${DONE[decision.type]}: ${rows.length === 1 ? rows[0]?.subject : plural(rows.length, 'suggestion')}`,
        undo,
      );
    },
    [queries, clientId, apply, send, toast, undo],
  );

  const edit = useCallback(
    async (id: string, action: Action) => {
      const saved = await api.patch<QueueRow>(`/clients/${clientId}/suggestions/${id}`, action);
      apply([id], () => saved);
    },
    [clientId, apply],
  );
  return { query, decide, undo, edit, returned };
}
