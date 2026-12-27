import type { Fact } from '@negsift/engine';
import pg from 'pg';
import { createApp } from '../src/index.ts';
import type { Db } from '../src/index.ts';
import { cookieSession, openDb } from '../src/node.ts';

export interface Visitor {
  call<T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<{ status: number; body: T }>;
  get<T = Record<string, unknown>>(path: string): Promise<T>;
  post<T = Record<string, unknown>>(path: string, body?: unknown): Promise<T>;
  download(path: string): Promise<Blob & { filename: string }>;
}

/** A database of its own for each test file: in memory, or on the Postgres named in TEST_DATABASE_URL. */
async function cleanDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return openDb(undefined, 'memory://');
  const name = `negsift_test_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const own = new URL(url);
  own.pathname = `/${name}`;
  return openDb(own.href);
}

export async function start(
  over: Partial<Parameters<typeof createApp>[0]> = {},
): Promise<{ db: Db; visitor: () => Visitor; errors: unknown[] }> {
  const db = await cleanDb();
  const errors: unknown[] = [];
  const app = createApp({
    db,
    session: cookieSession(false),
    passwordIterations: 1000,
    limits: false,
    onError: (e) => errors.push(e),
    ...over,
  });
  const visitor = (): Visitor => {
    let cookie = '';
    const send = async (
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ): Promise<Response> => {
      const response = await app.request(`http://localhost/api${path}`, {
        method,
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const set = response.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0] ?? '';
      return response;
    };
    const call: Visitor['call'] = async (method, path, body, headers) => {
      const response = await send(method, path, body, headers);
      return { status: response.status, body: await response.json() };
    };
    const ok = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
      const r = await call<T>(method, path, body);
      if (r.status >= 300)
        throw new Error(
          `${method} ${path}: ${r.status} ${JSON.stringify(r.body)} ${String((errors.at(-1) as Error | undefined)?.message ?? '')}`,
        );
      return r.body;
    };
    return {
      call,
      get: (path) => ok('GET', path),
      post: (path, body = {}) => ok('POST', path, body),
      async download(path) {
        const response = await send('GET', path);
        if (!response.ok) throw new Error(`${path}: ${response.status}`);
        const filename =
          /filename="(.+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? '';
        return Object.assign(await response.blob(), { filename });
      },
    };
  };
  return { db, visitor, errors };
}

export const signUp = async (v: Visitor, name: string): Promise<void> => {
  await v.post('/auth/signup', {
    agency: `${name} Agency`,
    name,
    email: `${name.toLowerCase()}@example.com`,
    password: 'correct horse battery',
  });
};

export async function addClient(
  v: Visitor,
  name = 'Shop',
  currency = 'USD',
): Promise<{ client: string; account: string }> {
  const client = (await v.post<{ id: string }>('/clients', { name, settings: { margin: 0.4 } })).id;
  const account = (
    await v.post<{ id: string }>(`/clients/${client}/accounts`, {
      platform: 'google',
      label: 'Google',
      currency,
      timeZone: 'America/New_York',
    })
  ).id;
  return { client, account };
}

export const line = (
  over: Partial<Fact> = {},
): Omit<Fact, 'platform' | 'account' | 'currency'> => ({
  adProduct: 'Search',
  day: '2026-12-01',
  days: 1,
  campaign: 'Tea',
  adGroup: 'Green',
  target: 'tea',
  matchType: 'broad',
  term: 'green tea',
  impressions: 100,
  clicks: 10,
  costMicros: 5_000_000,
  ordersMilli: 1000,
  salesMicros: 20_000_000,
  ...over,
});

let files = 0;
export async function importLines(
  v: Visitor,
  ids: { client: string; account: string },
  lines: ReturnType<typeof line>[],
  options: { grain?: 'day' | 'period'; overlap?: 'replace'; hash?: string; name?: string } = {},
): Promise<{ status: number; body: Record<string, unknown>; id: string }> {
  const hash = options.hash ?? String(++files).padStart(64, '0');
  const begun = await v.call<{ id: string }>('POST', `/clients/${ids.client}/imports`, {
    accountId: ids.account,
    formatId: 'google-search-terms',
    fileName: options.name ?? `file-${files}.csv`,
    fileHash: hash,
    bytes: 100,
  });
  if (begun.status !== 201) return { ...begun, id: '' };
  const { id } = begun.body;
  await v.post(`/clients/${ids.client}/imports/${id}/rows`, {
    rows: lines.map((fact, i) => ({ row: i + 2, fact })),
    rejects: [],
  });
  const done = await v.call('POST', `/clients/${ids.client}/imports/${id}/finish`, {
    grain: options.grain ?? 'day',
    statedCostMicros: null,
    warnings: [],
    rows: lines.length,
    ...(options.overlap ? { overlap: options.overlap } : {}),
  });
  return { ...done, id };
}
