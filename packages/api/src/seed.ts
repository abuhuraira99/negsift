import type { Db } from './db.ts';

/**
 * A finished demo workspace as plain rows. Working one out takes a computer several seconds,
 * so the browser version ships with it ready and only has to put the rows in.
 */
export interface Seed {
  readonly agencyId: string;
  readonly ownerId: string;
  readonly tables: Readonly<Record<string, readonly Record<string, unknown>[]>>;
}

/** Parents before children, so every reference points at a row that is already there. */
const TABLES = [
  'agencies',
  'users',
  'clients',
  'accounts',
  'imports',
  'facts',
  'entities',
  'runs',
  'suggestions',
  'events',
  'rules',
  'exports',
  'export_items',
  'reports',
  'extras',
  'scores',
  'memberships',
] as const;

const FILTER: Partial<Record<(typeof TABLES)[number], string>> = {
  agencies: 'where t.id = $1',
  users: 'where t.id in (select user_id from memberships where agency_id = $1)',
  // Only the newest run is ever read, and each one repeats most of the last.
  runs: 'where t.agency_id = $1 and t.seq = (select max(r.seq) from runs r where r.client_id = t.client_id)',
};

export async function takeSeed(db: Db, agencyId: string): Promise<Seed> {
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const name of TABLES) {
    const rows = await db.query<{ row: Record<string, unknown> }>(
      `select to_jsonb(t) as row from ${name} t ${FILTER[name] ?? 'where t.agency_id = $1'}`,
      [agencyId],
    );
    tables[name] = rows.map((r) => r.row);
  }
  const owner = tables.memberships?.find((m) => m.role === 'owner');
  if (!owner) throw new Error('This workspace has no owner.');
  return { agencyId, ownerId: String(owner.user_id), tables };
}

export interface Planted {
  readonly agencyId: string;
  readonly userId: string;
  /** The workspace was already here, with whatever the visitor had done in it. */
  readonly resumed: boolean;
}

/** Puts the demo workspace in the database. One that is already there is kept, unless a fresh start is asked for. */
export async function plantSeed(db: Db, seed: Seed, fresh = false): Promise<Planted> {
  const [there] = await db.query('select id from agencies where id = $1', [seed.agencyId]);
  const who = { agencyId: seed.agencyId, userId: seed.ownerId };
  if (there && !fresh) return { ...who, resumed: true };
  await db.transaction(async (tx) => {
    await tx.query('delete from agencies where id = $1', [seed.agencyId]);
    await tx.query('delete from users where id = any ($1::uuid[])', [
      (seed.tables.users ?? []).map((u) => String(u.id)),
    ]);
    for (const name of TABLES) {
      const rows = seed.tables[name] ?? [];
      for (let at = 0; at < rows.length; at += 5000) {
        await tx.query(
          `insert into ${name} overriding system value select * from jsonb_populate_recordset(null::${name}, $1::jsonb)`,
          [JSON.stringify(rows.slice(at, at + 5000))],
        );
      }
    }
    // Numbers handed out from here on have to come after the ones just put in.
    for (const [table, column] of [
      ['imports', 'seq'],
      ['runs', 'seq'],
      ['events', 'id'],
    ] as const) {
      await tx.query(
        `select setval(pg_get_serial_sequence($1, $2), (select coalesce(max(${column}), 1) from ${table}))`,
        [table, column],
      );
    }
    await tx.query(
      `select setval('import_finish', (select coalesce(max(finished_seq), 1) from imports))`,
    );
  });
  return { ...who, resumed: false };
}
