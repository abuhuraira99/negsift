import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asAgency } from '../src/index.ts';
import type { Db, Scope } from '../src/index.ts';
import { addClient, importLines, line, signUp, start } from './helpers.ts';
import type { Visitor } from './helpers.ts';

/** These tests try to reach another agency's data by every door there is. */

let db: Db;
let visitor: () => Visitor;
let ann: Visitor;
let bob: Visitor;
let anns: { client: string; account: string; import: string; suggestion: string; report: string };
let bobs: { client: string; account: string };
let scopes: { ann: Scope; bob: Scope };

const facts = [
  ...Array.from({ length: 30 }, (_, i) =>
    line({
      term: `tea style ${i}`,
      clicks: 40,
      costMicros: 20_000_000,
      impressions: 900,
      ordersMilli: ((i % 5) + 1) * 1000,
      salesMicros: ((i % 5) + 1) * 30_000_000,
    }),
  ),
  line({
    term: 'free tea recipe',
    clicks: 200,
    costMicros: 100_000_000,
    impressions: 900,
    ordersMilli: 0,
    salesMicros: 0,
  }),
];

beforeAll(async () => {
  const s = await start();
  ({ db, visitor } = s);
  ann = s.visitor();
  bob = s.visitor();
  await signUp(ann, 'Ann');
  await signUp(bob, 'Bob');
  const a = await addClient(ann);
  bobs = await addClient(bob);
  const done = await importLines(ann, a, facts);
  expect(done.status).toBe(200);
  const queue = await ann.get<{ rows: { id: string }[] }>(`/clients/${a.client}/queue`);
  const report = await ann.post<{ id: string }>(`/clients/${a.client}/reports`, {
    from: '2026-12-01',
    to: '2026-12-01',
  });
  anns = { ...a, import: done.id, suggestion: queue.rows[0]?.id ?? '', report: report.id };
  const rows = await db.query<{ agency_id: string; user_id: string; name: string }>(
    'select m.agency_id, m.user_id, u.name from memberships m join users u on u.id = m.user_id',
  );
  const scope = (name: string): Scope => {
    const r = rows.find((x) => x.name === name);
    return {
      agencyId: r?.agency_id ?? '',
      userId: r?.user_id ?? '',
      userName: name,
      role: 'owner',
      clientIds: [],
    };
  };
  scopes = { ann: scope('Ann'), bob: scope('Bob') };
});
afterAll(() => db.close());

describe('another agency', () => {
  it('gets "not found" on every address that names a client', async () => {
    const c = `/clients/${anns.client}`;
    const doors: [string, string, unknown?][] = [
      ['PATCH', c, { name: 'Taken over' }],
      [
        'POST',
        `${c}/accounts`,
        { platform: 'google', label: 'x', currency: 'USD', timeZone: 'UTC' },
      ],
      ['GET', `${c}/imports`],
      ['GET', `${c}/mappings`],
      ['PUT', `${c}/mappings`, { signature: 'x', formatId: 'x', mapping: {} }],
      [
        'POST',
        `${c}/imports`,
        {
          accountId: anns.account,
          formatId: 'x',
          fileName: 'x',
          fileHash: 'a'.repeat(64),
          bytes: 1,
        },
      ],
      ['GET', `${c}/imports/${anns.import}/rejects`],
      ['DELETE', `${c}/imports/${anns.import}`],
      [
        'POST',
        `${c}/setup`,
        {
          accountId: anns.account,
          fileName: 'x',
          fileHash: 'a'.repeat(64),
          bytes: 1,
          entities: [],
        },
      ],
      ['GET', `${c}/queue`],
      ['POST', `${c}/decide`, { ids: [anns.suggestion], decision: { type: 'approve' } }],
      ['GET', `${c}/suggestions/${anns.suggestion}/rows`],
      ['GET', `${c}/suggestions/${anns.suggestion}/log`],
      ['GET', `${c}/findings`],
      ['GET', `${c}/rules`],
      ['POST', `${c}/rules`, { name: 'x', effect: 'block', when: { contains: ['a'] } }],
      ['POST', `${c}/rules/preview`, { name: 'x', effect: 'block', when: { contains: ['a'] } }],
      ['GET', `${c}/exports`],
      ['GET', `${c}/exports/preview/${anns.account}`],
      ['POST', `${c}/exports/create/${anns.account}`, {}],
      ['GET', `${c}/results`],
      ['GET', `${c}/reports`],
      ['GET', `${c}/reports/${anns.report}`],
      ['PATCH', `${c}/reports/${anns.report}`, { publish: true }],
      ['GET', `${c}/checks`],
      ['GET', `${c}/scorecard`],
      [
        'POST',
        `${c}/scorecard`,
        { week: '2026-12-07', source: 'meta', campaign: 'x', step: 'stop', done: true },
      ],
      ['GET', `${c}/audit`],
      ['GET', `${c}/audit/fix-list`],
      ['DELETE', `${c}/extras/${anns.import}`],
      [
        'POST',
        `${c}/extras`,
        {
          accountId: anns.account,
          fileName: 'x',
          extra: {
            kind: 'campaigns',
            from: null,
            to: null,
            currency: null,
            rows: [{ campaign: 'a', type: 'b', costMicros: 1, ordersMilli: 0 }],
          },
        },
      ],
      ['GET', `${c}/log`],
      ['GET', `${c}/log/check`],
    ];
    for (const [method, path, body] of doors) {
      const r = await bob.call(method, path, body);
      expect([method, path, r.status]).toEqual([method, path, 404]);
    }
    expect(
      (await ann.get<{ clients: { name: string }[] }>('/clients')).clients.map((x) => x.name),
    ).toEqual(['Shop']);
  });

  it("can't reach things through its own client either", async () => {
    const c = `/clients/${bobs.client}`;
    expect(
      (
        await bob.call('POST', `${c}/decide`, {
          ids: [anns.suggestion],
          decision: { type: 'approve' },
        })
      ).status,
    ).toBe(404);
    expect((await bob.call('GET', `${c}/suggestions/${anns.suggestion}/rows`)).status).toBe(404);
    expect((await bob.call('GET', `${c}/reports/${anns.report}`)).status).toBe(404);
    expect((await bob.call('GET', `${c}/exports/preview/${anns.account}`)).status).toBe(404);
    expect((await bob.call('DELETE', `${c}/imports/${anns.import}`)).status).toBe(404);
    expect(
      (await importLines(bob, { client: bobs.client, account: anns.account }, [line()])).status,
    ).toBe(404);
    expect(
      (
        await bob.call('POST', '/team/invites', {
          email: 'x@example.com',
          role: 'client',
          clientIds: [anns.client],
        })
      ).status,
    ).toBe(404);
  });

  it('sees nothing even when a query forgets to filter', async () => {
    const tables = [
      'clients',
      'accounts',
      'imports',
      'facts',
      'runs',
      'suggestions',
      'events',
      'reports',
    ];
    for (const table of tables) {
      const own = await asAgency(db, scopes.ann, (tx) => tx.query(`select * from ${table}`));
      const other = await asAgency(db, scopes.bob, (tx) =>
        tx.query(`select * from ${table} where agency_id <> $1`, [scopes.bob.agencyId]),
      );
      expect([table, own.length > 0, other.length]).toEqual([table, true, 0]);
    }
  });

  it("can't write into, change or delete someone else's rows from inside the database", async () => {
    const { bob: scope } = scopes;
    await expect(
      asAgency(db, scope, (tx) =>
        tx.query(`insert into clients (agency_id, name, settings) values ($1, 'planted', '{}')`, [
          scopes.ann.agencyId,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
    expect(
      await asAgency(db, scope, (tx) => tx.query(`update facts set cost_micros = 0 returning 1`)),
    ).toEqual([]);
    expect(
      await asAgency(db, scope, (tx) => tx.query(`delete from suggestions returning 1`)),
    ).toEqual([]);
    for (const table of ['users', 'sessions', 'agencies', 'memberships', 'invites']) {
      await expect(asAgency(db, scope, (tx) => tx.query(`select * from ${table}`))).rejects.toThrow(
        /permission denied/,
      );
    }
  });

  it('leaves no access behind on the connection', async () => {
    await asAgency(db, scopes.ann, (tx) => tx.query('select 1'));
    const [row] = await db.query<{ role: string; agency: string | null }>(
      `select current_user as role, nullif(current_setting('app.agency_id', true), '') as agency`,
    );
    expect(row?.role).not.toBe('negsift_app');
    expect(row?.agency).toBeNull();
    await expect(
      asAgency(db, { ...scopes.ann, agencyId: '' }, (tx) => tx.query('select * from facts')),
    ).resolves.toEqual([]);
  });
});

describe('people limited to one client', () => {
  it('see that client only, and a client login sees published reports only', async () => {
    const second = await addClient(ann, 'Second shop');
    const s = scopes.ann;
    const limited: Scope = { ...s, role: 'analyst', clientIds: [second.client] };
    expect(await asAgency(db, limited, (tx) => tx.query('select id from clients'))).toEqual([
      { id: second.client },
    ]);
    expect(await asAgency(db, limited, (tx) => tx.query('select 1 from facts'))).toEqual([]);

    const { token } = await ann.post<{ token: string }>('/team/invites', {
      email: 'reader@example.com',
      role: 'client',
      clientIds: [anns.client],
    });
    const reader = await startReader(token);
    const { clients } = await reader.get<{
      clients: { name: string; settings: unknown; accounts: unknown[] }[];
    }>('/clients');
    expect(clients).toEqual([
      expect.objectContaining({ name: 'Shop', settings: null, accounts: [] }),
    ]);
    for (const path of ['queue', 'imports', 'findings', 'rules', 'exports', 'results', 'log']) {
      expect([path, (await reader.call('GET', `/clients/${anns.client}/${path}`)).status]).toEqual([
        path,
        403,
      ]);
    }
    expect(await reader.get(`/clients/${anns.client}/reports`)).toEqual({ reports: [] });
    expect(
      (await reader.call('GET', `/clients/${anns.client}/reports/${anns.report}`)).status,
    ).toBe(404);
    await ann.call('PATCH', `/clients/${anns.client}/reports/${anns.report}`, { publish: true });
    expect(
      (await reader.get<{ reports: unknown[] }>(`/clients/${anns.client}/reports`)).reports,
    ).toHaveLength(1);
    expect((await reader.call('GET', `/clients/${second.client}/reports`)).status).toBe(404);
  });

  const startReader = async (token: string): Promise<Visitor> => {
    const v = visitor();
    await v.post('/auth/join', { token, name: 'Reader', password: 'correct horse battery' });
    expect(
      (
        await v.call('POST', '/auth/join', {
          token,
          name: 'Again',
          password: 'correct horse battery',
        })
      ).status,
    ).toBe(404);
    return v;
  };
});
