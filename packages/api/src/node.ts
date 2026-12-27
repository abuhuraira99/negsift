import { mkdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { getCookie, setCookie } from 'hono/cookie';
import type { SessionTransport } from './app.ts';
import { migrate, pgliteDb } from './db.ts';
import type { Db, Sql } from './db.ts';

/** Postgres when an address is given, otherwise a folder on this computer that needs nothing installed. */
export async function openDb(url: string | undefined, folder = '.data/db'): Promise<Db> {
  let db: Db;
  if (url) db = postgresDb(url);
  else {
    if (folder !== 'memory://') mkdirSync(folder, { recursive: true });
    db = pgliteDb((await PGlite.create(folder)) as unknown as Parameters<typeof pgliteDb>[0]);
  }
  await migrate(db);
  return db;
}

function postgresDb(url: string): Db {
  // Every bigint in the schema is checked to be a safe whole number before it goes in.
  pg.types.setTypeParser(pg.types.builtins.INT8, Number);
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    connectionTimeoutMillis: 15_000,
    idle_in_transaction_session_timeout: 120_000,
  });
  // The database may drop idle connections. Without a listener that would end the whole process.
  pool.on('error', (error) => console.error('A database connection was lost:', error.message));
  const wrap = (on: {
    query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;
  }): Sql => ({
    query: async <T>(text: string, values: readonly unknown[] = []) =>
      (await on.query(text, values.map(plain))).rows as T[],
  });
  return {
    ...wrap(pool),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await work(wrap(client));
        await client.query('commit');
        return result;
      } catch (error) {
        await client.query('rollback');
        throw error;
      } finally {
        client.release();
      }
    },
    script: async (text) => void (await pool.query(text)),
    close: () => pool.end(),
  };
}

const plain = (value: unknown): unknown => (value === undefined ? null : value);

export function cookieSession(secure: boolean): SessionTransport {
  const name = secure ? '__Host-negsift' : 'negsift';
  return {
    read: (c) => getCookie(c, name) ?? null,
    write: (c, token, maxAge) =>
      setCookie(c, name, token ?? '', {
        httpOnly: true,
        sameSite: 'Lax',
        path: '/',
        secure,
        maxAge: token ? maxAge : 0,
      }),
  };
}
