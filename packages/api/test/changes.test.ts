import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db, QueueRow } from '../src/index.ts';
import { addClient, importLines, line, signUp, start } from './helpers.ts';
import type { Visitor } from './helpers.ts';

/** What happens to a change between the queue, the file, the upload and the undo. */

const DAY = '2026-12-01';
const history = Array.from({ length: 30 }, (_, i) =>
  line({
    day: DAY,
    term: `tea style ${i}`,
    impressions: 900,
    clicks: 40,
    costMicros: 20_000_000,
    ordersMilli: ((i % 5) + 1) * 1000,
    salesMicros: ((i % 5) + 1) * 30_000_000,
  }),
);
const waste = (term: string, clicks: number, day = DAY): ReturnType<typeof line> =>
  line({
    day,
    term,
    impressions: clicks * 50,
    clicks,
    costMicros: clicks * 500_000,
    ordersMilli: 0,
    salesMicros: 0,
  });
const last = (day: string): ReturnType<typeof line> => line({ day, term: 'x' });

let db: Db;
let count = 0;
beforeAll(async () => ({ db } = await start()));
afterAll(() => db.close());

interface Desk {
  readonly v: Visitor;
  readonly ids: { client: string; account: string };
  readonly at: (path: string) => string;
  readonly find: (subject: string, status?: string) => Promise<QueueRow | undefined>;
  readonly decide: (rows: (QueueRow | undefined)[], decision: object) => Promise<number>;
  readonly makeFile: () => Promise<string>;
}

async function desk(lines: ReturnType<typeof line>[]): Promise<Desk> {
  const s = await start();
  await db.close();
  db = s.db;
  const v = s.visitor();
  await signUp(v, `Person${++count}`);
  const ids = await addClient(v);
  await importLines(v, ids, [...history, ...lines, last('2026-12-07')]);
  const at = (path: string): string => `/clients/${ids.client}${path}`;
  return {
    v,
    ids,
    at,
    find: async (subject, status = 'open,recommended') =>
      (await v.get<{ rows: QueueRow[] }>(at(`/queue?status=${status}`))).rows.find(
        (r) => r.subject === subject,
      ),
    decide: async (rows, decision) =>
      (
        await v.call('POST', at('/decide'), {
          ids: rows.map((r) => r?.id),
          decision,
          versions: Object.fromEntries(rows.map((r) => [r?.id, r?.version])),
        })
      ).status,
    makeFile: async () => (await v.post<{ id: string }>(at(`/exports/create/${ids.account}`))).id,
  };
}

describe('deciding', () => {
  it('refuses an approval of something that changed since it was shown', async () => {
    const d = await desk([waste('tea length dress', 200)]);
    const seen = await d.find('tea length dress');
    await importLines(d.v, d.ids, [
      waste('tea length dress', 50, '2026-12-08'),
      last('2026-12-14'),
    ]);
    expect(await d.decide([seen], { type: 'approve' })).toBe(409);
    expect(await d.decide([await d.find('tea length dress')], { type: 'approve' })).toBe(200);
  });

  it('opens a suggestion that was put off once its day has come, without a new import', async () => {
    const d = await desk([waste('tea length dress', 200)]);
    await d.decide([await d.find('tea length dress')], { type: 'snooze', until: '2027-01-10' });
    expect(await d.find('tea length dress')).toBeUndefined();
    await db.query("update suggestions set snooze_until = current_date where status = 'snoozed'");
    expect(await d.find('tea length dress')).toBeDefined();
    const { clients } = await d.v.get<{ clients: { counts: Record<string, number> }[] }>(
      '/clients',
    );
    expect(clients[0]?.counts.snoozed).toBeUndefined();
  });

  it('keeps an edit to what a person may change', async () => {
    const d = await desk([waste('tea length dress', 200)]);
    const row = (await d.find('tea length dress')) as QueueRow;
    const action = row.data.action;
    if (action.type !== 'negative') throw new Error('expected a negative');
    const place = { campaign: 'Other', adGroup: 'Other', adProduct: 'Search' };
    const send = async (body: object): Promise<number> =>
      (await d.v.call('PATCH', d.at(`/suggestions/${row.id}`), body)).status;
    expect(await send({ ...action, places: [place] })).toBe(422);
    expect(await send({ ...action, places: [] })).toBe(422);
    await send({ ...action, text: 'green tea', match: 'phrase' });
    const after = await d.find('tea length dress');
    expect(after?.edited ?? action).toMatchObject({ text: action.text, match: action.match });
  });

  it('never blocks a search that was protected after its approval', async () => {
    const d = await desk([waste('tea length dress', 200), waste('tea towel rack', 200)]);
    await d.decide([await d.find('tea length dress'), await d.find('tea towel rack')], {
      type: 'approve',
    });
    const { clients } = await d.v.get<{ clients: { settings: object }[] }>('/clients');
    await d.v.call('PATCH', d.at(''), {
      settings: { ...clients[0]?.settings, protectedTerms: ['dress'] },
    });
    const preview = await d.v.get<{ withheld: { reason: string }[]; rows: unknown[] }>(
      d.at(`/exports/preview/${d.ids.account}`),
    );
    expect(preview.withheld).toHaveLength(1);
    expect(preview.withheld[0]?.reason).toMatch(/"dress", which has been protected since/);
    expect(preview.rows).toHaveLength(1);
  });

  it('brings single searches back when the word block over them is rejected', async () => {
    const d = await desk(
      ['blue', 'red', 'long', 'short', 'silk', 'lace'].map((w) =>
        waste(`${w} tea length dress`, 60),
      ),
    );
    const { rows } = await d.v.get<{ rows: QueueRow[] }>(d.at('/queue'));
    const word = rows.find((r) => r.kind === 'block_phrase') as QueueRow;
    expect(word).toBeDefined();
    const single = (list: QueueRow[]): QueueRow[] => list.filter((r) => r.kind === 'block');
    expect(single(rows)).toHaveLength(0);
    await d.decide([word], { type: 'reject', reason: 'Too wide' });
    const after = (await d.v.get<{ rows: QueueRow[] }>(d.at('/queue'))).rows;
    expect(single(after).length).toBeGreaterThan(3);
    await importLines(d.v, d.ids, [last('2026-12-08')]);
    expect(single((await d.v.get<{ rows: QueueRow[] }>(d.at('/queue'))).rows).length).toBe(
      single(after).length,
    );
    await d.v.post(d.at('/decide'), { ids: [word.id], decision: { type: 'reopen' } });
    expect(single((await d.v.get<{ rows: QueueRow[] }>(d.at('/queue'))).rows)).toHaveLength(0);
  });
});

describe('bids', () => {
  const good = (over: Partial<ReturnType<typeof line>> = {}): ReturnType<typeof line> =>
    line({
      day: DAY,
      target: 'loose leaf',
      matchType: 'phrase',
      term: 'oolong tea',
      clicks: 400,
      costMicros: 200_000_000,
      ordersMilli: 60_000,
      salesMicros: 1_800_000_000,
      ...over,
    });

  it('refuses a slipped decimal point and works out the weekly figure for an edited bid', async () => {
    const d = await desk([good()]);
    const row = (await d.find('loose leaf')) as QueueRow;
    const action = row.data.action;
    if (action.type !== 'bid') throw new Error('expected a bid');
    const send = async (
      toMicros: number,
    ): Promise<{ status: number; body: { weekly_micros?: number } }> =>
      d.v.call('PATCH', d.at(`/suggestions/${row.id}`), { ...action, toMicros });
    expect((await send(57_000_000)).status).toBe(422);
    const half = await send(500_000 + Math.round((action.toMicros - 500_000) / 2));
    expect(half.body.weekly_micros).toBeCloseTo(row.weekly_micros / 2, -4);
    expect((await d.find('loose leaf'))?.weekly_micros).toBe(half.body.weekly_micros);
  });

  it('sends approvals back to the queue when a new goal no longer supports them', async () => {
    const d = await desk([good(), waste('tea length dress', 200)]);
    await d.decide([await d.find('loose leaf'), await d.find('tea length dress')], {
      type: 'approve',
    });
    const { clients } = await d.v.get<{ clients: { settings: object }[] }>('/clients');
    await d.v.call('PATCH', d.at(''), {
      settings: { ...clients[0]?.settings, goal: { kind: 'acos', target: 0.05 } },
    });
    expect(await d.find('tea length dress', 'approved')).toBeDefined();
    expect(await d.find('loose leaf', 'approved')).toBeUndefined();
  });
});

describe('files', () => {
  it('puts each change in one file only when two people press the button together', async () => {
    const d = await desk([waste('tea length dress', 200)]);
    await d.decide([await d.find('tea length dress')], { type: 'approve' });
    const both = await Promise.all(
      [1, 2].map(() => d.v.call('POST', d.at(`/exports/create/${d.ids.account}`), {})),
    );
    expect(both.map((r) => r.status).sort()).toEqual([201, 422]);
  });

  it('undoes each change once, and says what is left', async () => {
    const d = await desk([waste('tea length dress', 200), waste('tea towel rack', 200)]);
    await d.decide([await d.find('tea length dress'), await d.find('tea towel rack')], {
      type: 'approve',
    });
    const made = await d.makeFile();
    const today = new Date().toISOString().slice(0, 10);
    expect(
      (await d.v.call('POST', d.at(`/exports/${made}/uploaded`), { on: '2026-01-08' })).status,
    ).toBe(422);
    await d.v.post(d.at(`/exports/${made}/uploaded`), { on: today });
    const undo = await d.v.post<{ id: string }>(d.at(`/exports/${made}/undo`));
    const list = async (): Promise<{ id: string; notUndone: number }[]> =>
      (await d.v.get<{ exports: { id: string; notUndone: number }[] }>(d.at('/exports'))).exports;
    expect((await list()).find((e) => e.id === made)?.notUndone).toBe(2);
    await d.v.post(d.at(`/exports/${undo.id}/uploaded`), { on: today });
    expect((await list()).find((e) => e.id === made)?.notUndone).toBe(0);
    const { results } = await d.v.get<{ results: { undone: boolean }[] }>(d.at('/results'));
    expect(results.map((r) => r.undone)).toEqual([true, true]);
    expect((await d.v.call('POST', d.at(`/exports/${made}/undo`), {})).status).toBe(422);
    expect((await d.find('tea length dress', 'rejected'))?.note).toBe('Uploaded, then undone.');
  });
});

describe('reports', () => {
  it('leave a week that crosses the edge out of both periods and say so', async () => {
    const d = await desk([]);
    await importLines(
      d.v,
      d.ids,
      ['2026-12-08', '2026-12-15', '2026-12-22'].map((day) =>
        line({ day, days: 7, term: 'green tea', costMicros: 7_000_000 }),
      ),
    );
    const { id } = await d.v.post<{ id: string }>(d.at('/reports'), {
      from: '2026-12-17',
      to: '2026-12-28',
    });
    const { data } = await d.v.get<{
      data: { accounts: { now: { costMicros: number }; cutMicros: number }[] };
    }>(d.at(`/reports/${id}`));
    expect(data.accounts[0]).toMatchObject({
      now: { costMicros: 7_000_000 },
      cutMicros: 7_000_000,
    });
  });
});

describe('people', () => {
  it('lets someone who was removed join another agency', async () => {
    const s = await start();
    const [a, b, gone] = [s.visitor(), s.visitor(), s.visitor()];
    await signUp(a, 'Ada');
    await signUp(b, 'Bea');
    const invite = async (v: Visitor): Promise<string> =>
      (
        await v.post<{ token: string }>('/team/invites', {
          email: 'gil@example.com',
          role: 'analyst',
        })
      ).token;
    const join = async (token: string): Promise<number> =>
      (
        await gone.call('POST', '/auth/join', {
          token,
          name: 'Gil',
          password: 'correct horse battery',
        })
      ).status;
    expect(await join(await invite(a))).toBe(201);
    const second = await invite(b);
    expect(await join(second)).toBe(409);
    const { people } = await a.get<{ people: { id: string; name: string }[] }>('/team');
    await a.call('DELETE', `/team/${people.find((p) => p.name === 'Gil')?.id}`);
    expect(await join(second)).toBe(201);
    expect((await gone.get<{ person: { agency: string } }>('/me')).person.agency).toBe(
      'Bea Agency',
    );
    await s.db.close();
  });
});
