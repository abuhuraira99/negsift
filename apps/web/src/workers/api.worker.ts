import { PGlite } from '@electric-sql/pglite';
import { createApp, migrate, pgliteDb } from '@negsift/api';
import type { Db } from '@negsift/api';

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

const STORE = 'idb://negsift-1';
const HEADER = 'x-session';

async function open(): Promise<ReturnType<typeof createApp>> {
  await claim();
  const lite = await PGlite.create(STORE, { relaxedDurability: true });
  const db: Db = pgliteDb(lite as unknown as Parameters<typeof pgliteDb>[0]);
  await migrate(db);
  return createApp({
    db,
    limits: false,
    accounts: false,
    session: {
      read: (c) => c.req.header(HEADER) ?? null,
      write: (c, token) => c.header(HEADER, token ?? 'none'),
    },
    onSampleProgress: (done, total, label) => post({ type: 'progress', done, total, label }),
    onError: (error) => console.error(error),
  });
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
