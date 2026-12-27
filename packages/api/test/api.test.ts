import { LIVE } from '../src/imports.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/index.ts';
import { addClient, importLines, line, signUp, start } from './helpers.ts';
import type { Visitor } from './helpers.ts';

describe('signing in', () => {
  let db: Db;
  let visitor: () => Visitor;
  beforeAll(async () => void ({ db, visitor } = await start({ limits: true })));
  afterAll(() => db.close());

  it('signs up, out and in again', async () => {
    const v = visitor();
    await signUp(v, 'Cara');
    expect((await v.get<{ person: unknown }>('/me')).person).toMatchObject({
      name: 'Cara',
      role: 'owner',
      sample: false,
    });
    await v.post('/auth/logout');
    expect((await v.get<{ person: unknown }>('/me')).person).toBeNull();
    expect((await v.call('GET', '/clients')).status).toBe(401);
    await v.post('/auth/login', { email: ' CARA@example.com ', password: 'correct horse battery' });
    expect((await v.call('GET', '/clients')).status).toBe(200);
    const [user] = await db.query<{ password_hash: string }>('select password_hash from users');
    expect(user?.password_hash).toMatch(/^pbkdf2\$/);
    const [session] = await db.query<{ token_hash: string }>('select token_hash from sessions');
    expect(session?.token_hash).toHaveLength(64);
  });

  it('gives the same answer for a wrong password and an unknown address, and slows guessing down', async () => {
    const v = visitor();
    const a = await v.call('POST', '/auth/login', { email: 'cara@example.com', password: 'wrong' });
    const b = await v.call('POST', '/auth/login', {
      email: 'nobody@example.com',
      password: 'wrong',
    });
    expect(a).toEqual(b);
    let last = 0;
    for (let i = 0; i < 12; i++)
      last = (await v.call('POST', '/auth/login', { email: 'cara@example.com', password: 'wrong' }))
        .status;
    expect(last).toBe(429);
  });

  it('refuses weak passwords, other websites and broken requests', async () => {
    const v = visitor();
    expect(
      (
        await v.call<{ error: { message: string } }>('POST', '/auth/signup', {
          agency: 'a',
          name: 'b',
          email: 'c@example.com',
          password: 'short',
        })
      ).body.error.message,
    ).toBe('Use at least 12 characters');
    expect(
      (await v.call('POST', '/auth/logout', {}, { 'sec-fetch-site': 'cross-site' })).status,
    ).toBe(403);
    expect(
      (await v.call('POST', '/auth/logout', {}, { origin: 'https://evil.example' })).status,
    ).toBe(403);
    expect(
      (await v.call('POST', '/auth/logout', {}, { origin: 'http://localhost', host: 'localhost' }))
        .status,
    ).toBe(200);
    expect((await v.call('GET', '/nowhere')).status).toBe(401);
  });

  it('refuses a logo that could carry a script', async () => {
    const v = visitor();
    await signUp(v, 'Dora');
    expect(
      (await v.call('PATCH', '/agency', { logo: 'data:image/svg+xml;base64,AAAA' })).status,
    ).toBe(422);
    expect((await v.call('PATCH', '/agency', { logo: 'data:image/png;base64,AAAA' })).status).toBe(
      200,
    );
  });
});

describe('imports', () => {
  let db: Db;
  let v: Visitor;
  let ids: { client: string; account: string };
  beforeAll(async () => {
    const s = await start();
    db = s.db;
    v = s.visitor();
    await signUp(v, 'Eve');
  });
  afterAll(() => db.close());

  let n = 0;
  const fresh = async (): Promise<void> => void (ids = await addClient(v, `Shop ${++n}`));
  const live = async (): Promise<{ day: string; cost: number }[]> =>
    db.query(
      `select day::text, sum(cost_micros)::bigint as cost from facts where client_id = $1 and ${LIVE} group by day order by day`,
      [ids.client],
    );
  const days = (from: number, to: number, cost: number): ReturnType<typeof line>[] =>
    Array.from({ length: to - from + 1 }, (_, i) =>
      line({ day: `2026-12-${String(from + i).padStart(2, '0')}`, costMicros: cost }),
    );

  it('refuses the same file twice unless asked', async () => {
    await fresh();
    const hash = 'c'.repeat(64);
    expect((await importLines(v, ids, days(1, 2, 1), { hash })).status).toBe(200);
    const again = await importLines(v, ids, days(1, 2, 1), { hash });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: { code: 'duplicate' } });
  });

  it('uses the newest file for days that two daily files share, and restores the old ones when it is removed', async () => {
    await fresh();
    await importLines(v, ids, days(1, 7, 100));
    const second = await importLines(v, ids, days(5, 11, 200));
    expect(second.body).toMatchObject({ replaced: [{ from: '2026-12-01', to: '2026-12-07' }] });
    expect((await live()).map((r) => r.cost)).toEqual([
      100, 100, 100, 100, 200, 200, 200, 200, 200, 200, 200,
    ]);
    const third = await importLines(v, ids, days(6, 6, 300));
    expect((await live())[5]?.cost).toBe(300);
    await v.call('DELETE', `/clients/${ids.client}/imports/${second.id}`);
    expect((await live()).map((r) => r.cost)).toEqual([100, 100, 100, 100, 100, 300, 100]);
    await v.call('DELETE', `/clients/${ids.client}/imports/${third.id}`);
    expect((await live()).map((r) => r.cost)).toEqual([100, 100, 100, 100, 100, 100, 100]);
  });

  it('stops when two summaries overlap in part, and replaces only when told to', async () => {
    await fresh();
    await importLines(v, ids, days(1, 7, 100), { grain: 'period' });
    const clash = await importLines(v, ids, days(5, 11, 200), { grain: 'period' });
    expect(clash.status).toBe(409);
    expect(clash.body).toMatchObject({ error: { code: 'partial_overlap' } });
    expect((await live()).reduce((t, r) => t + r.cost, 0)).toBe(700);
    const forced = await importLines(v, ids, days(5, 11, 200), {
      grain: 'period',
      overlap: 'replace',
    });
    expect(forced.status).toBe(200);
    expect((await live()).reduce((t, r) => t + r.cost, 0)).toBe(1400);
  });

  it('points out missing days', async () => {
    await fresh();
    await importLines(v, ids, days(1, 7, 100));
    expect((await importLines(v, ids, days(10, 12, 100))).body).toMatchObject({ gapDays: 2 });
  });

  it('keeps an unfinished import out of every number', async () => {
    await fresh();
    const { id } = await v.post<{ id: string }>(`/clients/${ids.client}/imports`, {
      accountId: ids.account,
      formatId: 'x',
      fileName: 'x',
      fileHash: 'd'.repeat(64),
      bytes: 1,
    });
    await v.post(`/clients/${ids.client}/imports/${id}/rows`, {
      rows: [{ row: 2, fact: line() }],
      rejects: [],
    });
    expect(await live()).toEqual([]);
    expect((await v.get<{ imports: unknown[] }>(`/clients/${ids.client}/imports`)).imports).toEqual(
      [],
    );
  });

  it('refuses lines that a proper reader would never send', async () => {
    await fresh();
    const { id } = await v.post<{ id: string }>(`/clients/${ids.client}/imports`, {
      accountId: ids.account,
      formatId: 'x',
      fileName: 'x',
      fileHash: 'e'.repeat(64),
      bytes: 1,
    });
    for (const bad of [
      { costMicros: -1 },
      { costMicros: 1.5 },
      { day: '2026-02-31' },
      { clicks: 1e12 },
      { term: '' },
      { matchType: 'fuzzy' },
    ]) {
      const r = await v.call('POST', `/clients/${ids.client}/imports/${id}/rows`, {
        rows: [{ row: 2, fact: { ...line(), ...bad } }],
        rejects: [],
      });
      expect([bad, r.status]).toEqual([bad, 422]);
    }
  });
});

describe('decisions that come back', () => {
  it('brings a rejected search back only after it has spent twice as much', async () => {
    const { db, visitor } = await start();
    const v = visitor();
    await signUp(v, 'Fay');
    const ids = await addClient(v);
    const history = (day: string): ReturnType<typeof line>[] =>
      Array.from({ length: 30 }, (_, i) =>
        line({
          day,
          term: `tea style ${i}`,
          impressions: 900,
          clicks: 40,
          costMicros: 20_000_000,
          ordersMilli: ((i % 5) + 1) * 1000,
          salesMicros: ((i % 5) + 1) * 30_000_000,
        }),
      );
    const waste = (day: string, clicks: number): ReturnType<typeof line> =>
      line({
        day,
        term: 'tea length dress',
        impressions: 9000,
        clicks,
        costMicros: clicks * 500_000,
        ordersMilli: 0,
        salesMicros: 0,
      });
    const find = async (status: string): Promise<{ id: string; note: string } | undefined> =>
      (
        await v.get<{ rows: { id: string; subject: string; note: string }[] }>(
          `/clients/${ids.client}/queue?status=${status}`,
        )
      ).rows.find((r) => r.subject === 'tea length dress');
    await importLines(v, ids, [
      ...history('2026-12-01'),
      waste('2026-12-01', 200),
      line({ day: '2026-12-07', term: 'x' }),
    ]);
    const row = await find('open');
    expect(row).toBeDefined();
    await v.post(`/clients/${ids.client}/decide`, {
      ids: [row?.id],
      decision: { type: 'reject', reason: 'Testing' },
    });
    await importLines(v, ids, [waste('2026-12-08', 50), line({ day: '2026-12-14', term: 'x' })]);
    expect(await find('open')).toBeUndefined();
    await importLines(v, ids, [waste('2026-12-15', 160), line({ day: '2026-12-21', term: 'x' })]);
    expect((await find('open'))?.note).toMatch(/twice as much/);
    await db.close();
  });
});
