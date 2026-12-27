import type { Scope, Sql } from './db.ts';
import { sha256 } from './security.ts';

export interface LogEntry {
  readonly clientId: string;
  readonly type: string;
  readonly suggestionId?: string;
  readonly summary: string;
  readonly detail?: Record<string, unknown>;
}

interface StoredEvent {
  readonly id: number;
  readonly at: string | Date;
  readonly user_name: string;
  readonly type: string;
  readonly suggestion_id: string | null;
  readonly summary: string;
  readonly detail: Record<string, unknown>;
  readonly previous_hash: string;
  readonly hash: string;
}

/** Text with a fixed key order, so the same entry always gives the same hash. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const hashOf = (
  previous: string,
  e: {
    at: string;
    type: string;
    suggestion: string | null;
    user: string;
    summary: string;
    detail: unknown;
  },
): Promise<string> =>
  sha256(
    `${previous}\n${e.at}\n${e.type}\n${e.suggestion ?? ''}\n${e.user}\n${e.summary}\n${canonical(e.detail)}`,
  );

/**
 * Adds entries to a client's permanent log. Each one carries the hash of the one before it,
 * so an entry that is altered or taken out later breaks the chain.
 */
export async function record(tx: Sql, scope: Scope, entries: readonly LogEntry[]): Promise<void> {
  const byClient = Map.groupBy(entries, (e) => e.clientId);
  for (const [clientId, list] of byClient) {
    // One writer at a time per client, or two entries could claim the same predecessor.
    await tx.query('select pg_advisory_xact_lock(hashtext($1))', [`log:${clientId}`]);
    const [last] = await tx.query<{ hash: string }>(
      'select hash from events where client_id = $1 order by id desc limit 1',
      [clientId],
    );
    let previous = last?.hash ?? 'start';
    const at = new Date(scope.at ?? Date.now()).toISOString();
    const rows = [];
    for (const e of list) {
      const detail = e.detail ?? {};
      const hash = await hashOf(previous, {
        at,
        type: e.type,
        suggestion: e.suggestionId ?? null,
        user: scope.userName,
        summary: e.summary,
        detail,
      });
      rows.push({
        n: rows.length,
        type: e.type,
        suggestion_id: e.suggestionId ?? null,
        summary: e.summary,
        detail,
        previous_hash: previous,
        hash,
      });
      previous = hash;
    }
    await tx.query(
      `insert into events (agency_id, client_id, user_id, user_name, at, type, suggestion_id, summary, detail, previous_hash, hash)
       select $1, $2, $3, $4, $6::timestamptz, r.type, r.suggestion_id, r.summary, r.detail, r.previous_hash, r.hash
       from jsonb_to_recordset($5::jsonb) as r(type text, suggestion_id uuid, summary text, detail jsonb, previous_hash text, hash text, n int)
       order by r.n`,
      [scope.agencyId, clientId, scope.userId, scope.userName, JSON.stringify(rows), at],
    );
  }
}

export async function readLog(
  tx: Sql,
  clientId: string,
  options: { before?: number; limit?: number; suggestionId?: string } = {},
): Promise<StoredEvent[]> {
  return tx.query<StoredEvent>(
    `select id::int, at, user_name, type, suggestion_id, summary, detail, previous_hash, hash from events
     where client_id = $1 and ($2::bigint is null or id < $2) and ($3::uuid is null or suggestion_id = $3)
     order by id desc limit $4`,
    [clientId, options.before ?? null, options.suggestionId ?? null, options.limit ?? 100],
  );
}

/** Walks the whole chain. Returns the first entry that doesn't fit, or null when all of them do. */
export async function checkLog(
  tx: Sql,
  clientId: string,
): Promise<{ entries: number; brokenAt: number | null }> {
  const events = await tx.query<StoredEvent>(
    'select id::int, at, user_name, type, suggestion_id, summary, detail, previous_hash, hash from events where client_id = $1 order by id',
    [clientId],
  );
  let previous = 'start';
  for (const e of events) {
    const expected = await hashOf(previous, {
      at: new Date(e.at).toISOString(),
      type: e.type,
      suggestion: e.suggestion_id,
      user: e.user_name,
      summary: e.summary,
      detail: e.detail,
    });
    if (e.previous_hash !== previous || e.hash !== expected)
      return { entries: events.length, brokenAt: e.id };
    previous = e.hash;
  }
  return { entries: events.length, brokenAt: null };
}
