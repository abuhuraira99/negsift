import { MIGRATIONS } from './schema.ts';

/** The small part of a Postgres client the app uses. PGlite and node-postgres both fit behind it. */
export interface Sql {
  query<T = Record<string, unknown>>(text: string, values?: readonly unknown[]): Promise<T[]>;
}

export interface Db extends Sql {
  transaction<T>(work: (tx: Sql) => Promise<T>): Promise<T>;
  /** Runs several statements at once. Only for the schema. */
  script(text: string): Promise<void>;
  close(): Promise<void>;
}

export async function migrate(db: Db): Promise<void> {
  await db.script(
    'create table if not exists migrations (name text primary key, at timestamptz not null default now())',
  );
  const done = new Set(
    (await db.query<{ name: string }>('select name from migrations')).map((r) => r.name),
  );
  for (const step of MIGRATIONS) {
    if (done.has(step.name)) continue;
    await db.script(
      `begin; ${step.sql}; insert into migrations (name) values ('${step.name}'); commit;`,
    );
  }
}

/** Who is asking, and which clients they may touch. */
export interface Scope {
  readonly agencyId: string;
  readonly userId: string;
  readonly userName: string;
  readonly role: Role;
  /** Empty means every client of the agency. */
  readonly clientIds: readonly string[];
  /** Only for sample data, which has a past to fill in. */
  readonly at?: string;
}

export type Role = 'owner' | 'approver' | 'analyst' | 'client';

/**
 * Runs work as one agency. The role and settings last for this transaction only,
 * so a pooled connection can never carry one agency's access into another's request.
 */
export function asAgency<T>(db: Db, scope: Scope, work: (tx: Sql) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query('set local role negsift_app');
    await tx.query(
      "select set_config('app.agency_id', $1, true), set_config('app.clients', $2, true)",
      [scope.agencyId, scope.clientIds.length === 0 ? '*' : scope.clientIds.join(',')],
    );
    return work(tx);
  });
}

interface PgliteLike {
  query<T>(text: string, values?: unknown[]): Promise<{ rows: T[] }>;
  exec(text: string): Promise<unknown>;
  transaction<T>(work: (tx: Pick<PgliteLike, 'query'>) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function pgliteDb(lite: PgliteLike): Db {
  const wrap = (on: Pick<PgliteLike, 'query'>): Sql => ({
    query: async <T>(text: string, values: readonly unknown[] = []) =>
      (await on.query<T>(text, [...values])).rows,
  });
  return {
    ...wrap(lite),
    transaction: (work) => lite.transaction((tx) => work(wrap(tx))),
    script: async (text) => void (await lite.exec(text)),
    close: () => lite.close(),
  };
}
