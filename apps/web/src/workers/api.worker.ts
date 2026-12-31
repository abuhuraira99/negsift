import { PGlite } from '@electric-sql/pglite';
import type { PGliteOptions } from '@electric-sql/pglite';
import { Memfs2OpfsFS } from '@electric-sql/pglite/memfs2opfs';
import { createApp, migrate, pgliteDb } from '@negsift/api';
import type { Db, Seed } from '@negsift/api';

/**
 * The whole server, inside the visitor's browser. Same routes, same permissions, same database engine.
 * Nothing a visitor imports leaves their computer.
 */

export interface ApiRequest {
  readonly id: number;
  readonly method: string;
  readonly path: string;
  readonly session: string | null;
  readonly body?: string;
}
export type ApiMessage =
  | {
      readonly type: 'response';
      readonly id: number;
      readonly status: number;
      readonly session: string | null | undefined;
      readonly headers: Record<string, string>;
      readonly body: ArrayBuffer;
    }
  | {
      readonly type: 'progress';
      readonly done: number;
      readonly total: number;
      readonly label: string;
    }
  | { readonly type: 'busy' };

const post = (message: ApiMessage, transfer: Transferable[] = []): void =>
  self.postMessage(message, { transfer });

const NAME = 'negsift-1';
/** IndexedDB keeps each table as one record, and Chrome refuses records over 133 MB. That is near 480,000 lines. */
const INDEXED_DB_ROWS = 400_000;
const HEADER = 'x-session';

async function open(): Promise<ReturnType<typeof createApp>> {
  await claim();
  const { db, rowLimit } = await openStore();
  return createApp({
    db,
    ...(rowLimit ? { rowLimit } : {}),
    limits: false,
    accounts: false,
    session: {
      read: (c) => c.req.header(HEADER) ?? null,
      write: (c, token) => c.header(HEADER, token ?? 'none'),
    },
    onSampleProgress: (done, total, label) => post({ type: 'progress', done, total, label }),
    seed: demoSeed,
    onError: (error) => console.error(error),
  });
}

/** Made when the site was built. It is missing during development, and then the demo is worked out here. */
async function demoSeed(): Promise<Seed | null> {
  try {
    const response = await fetch(new URL('../demo/seed.json', self.location.href));
    const isData = response.ok && response.headers.get('content-type')?.includes('json');
    return isData ? ((await response.json()) as Seed) : null;
  } catch {
    return null;
  }
}

/** The database keeps its write log in memory here. The usual gigabyte of it would run a page out of memory. */
const SMALL_LOG = ['max_wal_size = 96MB', 'min_wal_size = 32MB'];

async function openAt(where: PGliteOptions): Promise<Db> {
  const db: Db = pgliteDb(
    (await PGlite.create({ ...where, postgresqlconf: SMALL_LOG })) as unknown as Parameters<
      typeof pgliteDb
    >[0],
  );
  await migrate(db);
  return db;
}

/**
 * Private files are the better store: only the parts that changed are written, so size hardly matters.
 * Private windows can lack them. Those get IndexedDB.
 * A workspace always stays in the store it started in.
 */
async function openStore(): Promise<{ db: Db; rowLimit?: number }> {
  const indexed = async (): Promise<{ db: Db; rowLimit: number }> => ({
    db: await openAt({ dataDir: `idb://${NAME}` }),
    rowLimit: INDEXED_DB_ROWS,
  });
  const known = await indexedDB.databases().catch(() => []);
  if (known.some((d) => d.name?.endsWith(`/${NAME}`))) return indexed();
  const root = await navigator.storage.getDirectory().catch(() => null);
  if (!root) return indexed();
  const mark = `${NAME}.ready`;
  const started = await root.getFileHandle(mark).then(
    () => true,
    () => false,
  );
  try {
    const db = await openAt({ fs: new Memfs2OpfsFS(NAME) });
    if (!started) await root.getFileHandle(mark, { create: true });
    return { db };
  } catch (error) {
    // Falling back now would show an empty workspace and hide the real one.
    if (started) throw error;
    await root.removeEntry(NAME, { recursive: true }).catch(() => {});
    return indexed();
  }
}

/** Two tabs writing to one database would damage it, so the second one waits its turn. */
function claim(): Promise<void> {
  return new Promise((resolve) => {
    const hold = (): Promise<void> => {
      resolve();
      return new Promise(() => {});
    };
    void navigator.locks.request('negsift-database', { ifAvailable: true }, async (lock) => {
      if (lock) return hold();
      post({ type: 'busy' });
      void navigator.locks.request('negsift-database', hold);
      return undefined;
    });
  });
}

const app = open();

self.onmessage = async ({ data }: MessageEvent<ApiRequest>) => {
  const { id, method, path, body, session } = data;
  try {
    const response = await (
      await app
    ).request(`http://local/api${path}`, {
      method,
      headers: {
        ...(session ? { [HEADER]: session } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body }),
    });
    const bytes = await response.arrayBuffer();
    const token = response.headers.get(HEADER);
    post(
      {
        type: 'response',
        id,
        status: response.status,
        session: token === null ? undefined : token === 'none' ? null : token,
        headers: Object.fromEntries(response.headers),
        body: bytes,
      },
      [bytes],
    );
  } catch (error) {
    console.error(error);
    const text = JSON.stringify({
      error: {
        code: 'storage',
        message:
          'This browser would not open its storage. Private windows sometimes block it. Try a normal window.',
      },
    });
    post({
      type: 'response',
      id,
      status: 500,
      session: undefined,
      headers: {},
      body: new TextEncoder().encode(text).buffer as ArrayBuffer,
    });
  }
};
