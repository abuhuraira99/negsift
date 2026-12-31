import type { ApiMessage, ApiRequest } from '../workers/api.worker.ts';
import { forgetPrepared, hasPrepared, prepared } from './prepared.ts';

export class RequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: Record<string, unknown>;
  constructor(status: number, body: { code?: string; message?: string } & Record<string, unknown>) {
    super(body.message ?? 'Something went wrong.');
    this.name = 'RequestError';
    this.status = status;
    this.code = body.code ?? 'unknown';
    this.detail = body;
  }
}

interface Answer {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly body: ArrayBuffer;
}

type Send = (method: string, path: string, body?: unknown) => Promise<Answer>;

export interface SampleProgress {
  readonly done: number;
  readonly total: number;
  readonly label: string;
}
const listeners = new Set<(p: SampleProgress) => void>();
export const onSampleProgress = (listener: (p: SampleProgress) => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
/** Called when another tab already has the database open. */
export let onBusy: () => void = () => {};
export const whenBusy = (listener: () => void): void => void (onBusy = listener);

const SESSION = 'negsift-session';

/** Where the browser's own database is. 'loading' means the screens show prepared demo answers. */
export type Store = 'ready' | 'loading' | 'failed';
let store: Store = 'ready';
const watchers = new Set<() => void>();
export const storeNow = (): Store => store;
export const onStore = (watcher: () => void): (() => void) => {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
};
const setStore = (next: Store): void => {
  store = next;
  watchers.forEach((w) => w());
};

function startWorker(): Send {
  const worker = new Worker(new URL('../workers/api.worker.ts', import.meta.url), {
    type: 'module',
  });
  const waiting = new Map<number, (a: Answer) => void>();
  let next = 0;
  worker.onmessage = ({ data }: MessageEvent<ApiMessage>) => {
    if (data.type === 'progress') listeners.forEach((l) => l(data));
    else if (data.type === 'busy') onBusy();
    else {
      if (data.session === null) localStorage.removeItem(SESSION);
      else if (data.session) localStorage.setItem(SESSION, data.session);
      waiting.get(data.id)?.({
        status: data.status,
        headers: new Headers(data.headers),
        body: data.body,
      });
      waiting.delete(data.id);
    }
  };
  return (method, path, body) =>
    new Promise((resolve) => {
      const id = ++next;
      waiting.set(id, resolve);
      const request: ApiRequest = {
        id,
        method,
        path,
        session: localStorage.getItem(SESSION),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      };
      worker.postMessage(request);
    });
}

const answer = (value: unknown): Answer => ({
  status: 200,
  headers: new Headers(),
  body: new TextEncoder().encode(JSON.stringify(value)).buffer as ArrayBuffer,
});

/** Lets the first screens finish loading before the database takes the connection. */
const settled = (): Promise<void> =>
  new Promise((resolve) => {
    const soon = (): void => void setTimeout(resolve, 1200);
    if (document.readyState === 'complete') soon();
    else addEventListener('load', soon, { once: true });
  });

function browserApi(): Send {
  let live: Send | null = null;
  const database = (): Send => (live ??= startWorker());
  // Someone who was here before has a workspace of their own, and it opens quickly.
  if (localStorage.getItem(SESSION)) return (...request) => database()(...request);

  // Changes made before the database is ready are written down, so closing the page early loses nothing.
  const left = Pending.all();
  let changed = left.length > 0;
  let opening: Promise<void> | null = null;
  const open = async (): Promise<void> => {
    if (!(await hasPrepared())) return;
    setStore('loading');
    await settled();
    const made = await database()('POST', '/sample', {
      today: new Date().toISOString().slice(0, 10),
    });
    if (made.status < 300) {
      for (const { method, path, body } of left) await database()(method, path, body);
      Pending.drop(left);
      forgetPrepared();
    }
    setStore(made.status < 300 ? 'ready' : 'failed');
  };
  return async (method, path, body) => {
    opening ??= open();
    // After a change, prepared answers would show the state from before it.
    if (method !== 'GET') changed = true;
    else if (store !== 'ready' || !live) {
      const known = changed ? undefined : await prepared(path);
      if (known !== undefined && !changed) return answer(known);
    }
    if (method === 'GET' || store === 'ready') {
      await opening;
      return database()(method, path, body);
    }
    const note = Pending.add({ method, path, body });
    await opening;
    const done = await database()(method, path, body);
    Pending.drop([note]);
    return done;
  };
}

interface Change {
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
}
/** Changes that wait for the database, kept across a reload. */
const Pending = {
  KEY: 'negsift-pending',
  all(): Change[] {
    try {
      return JSON.parse(localStorage.getItem(this.KEY) ?? '[]') as Change[];
    } catch {
      return [];
    }
  },
  save(list: readonly Change[]): void {
    try {
      if (list.length === 0) localStorage.removeItem(this.KEY);
      else localStorage.setItem(this.KEY, JSON.stringify(list));
    } catch {
      // A change too large to write down still goes through if the page stays open.
    }
  },
  add(change: Change): Change {
    this.save([...this.all(), change]);
    return change;
  },
  drop(done: readonly Change[]): void {
    const gone = new Set(done.map((c) => JSON.stringify(c)));
    this.save(this.all().filter((c) => !gone.has(JSON.stringify(c))));
  },
};

const serverApi: Send = async (method, path, body) => {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new RequestError(0, {
      code: 'offline',
      message: "The server can't be reached. Check your connection and try again.",
    });
  }
  return { status: response.status, headers: response.headers, body: await response.arrayBuffer() };
};

const send: Send = __RUNS_IN__ === 'browser' ? browserApi() : serverApi;

async function request(method: string, path: string, body?: unknown): Promise<Answer> {
  const answer = await send(method, path, body);
  if (answer.status >= 200 && answer.status < 300) return answer;
  let detail: { error?: Record<string, unknown> } = {};
  try {
    detail = JSON.parse(new TextDecoder().decode(answer.body)) as typeof detail;
  } catch {
    // Not JSON, for instance a proxy's own error page.
  }
  throw new RequestError(answer.status, detail.error ?? {});
}

const json = async <T>(method: string, path: string, body?: unknown): Promise<T> =>
  JSON.parse(new TextDecoder().decode((await request(method, path, body)).body)) as T;

export const api = {
  get: <T>(path: string): Promise<T> => json<T>('GET', path),
  post: <T = unknown>(path: string, body: unknown = {}): Promise<T> => json<T>('POST', path, body),
  put: <T = unknown>(path: string, body: unknown): Promise<T> => json<T>('PUT', path, body),
  patch: <T = unknown>(path: string, body: unknown): Promise<T> => json<T>('PATCH', path, body),
  delete: <T = unknown>(path: string): Promise<T> => json<T>('DELETE', path),
  async file(path: string): Promise<File> {
    const { headers, body } = await request('GET', path);
    const name =
      /filename="(.+?)"/.exec(headers.get('content-disposition') ?? '')?.[1] ?? 'download';
    return new File([body], name, { type: headers.get('content-type') ?? '' });
  },
};

export function save(file: Blob & { name: string }): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
