import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Audit, Checks, Scorecard } from '../src/index.ts';
import { XlsxReader } from '../../formats/src/index.ts';
import { addClient, importLines, line, signUp, start } from './helpers.ts';
import type { Visitor } from './helpers.ts';

let close: () => Promise<void>;
let v: Visitor;
let demo: Visitor;
beforeAll(async () => {
  const s = await start();
  close = () => s.db.close();
  v = s.visitor();
  await signUp(v, 'Ida');
  demo = s.visitor();
  await demo.post('/sample', { today: '2026-12-31' });
}, 60_000);
afterAll(() => close());

const orders = (n: number, currency = 'USD') => ({
  kind: 'orders',
  from: '2026-12-01',
  to: '2026-12-07',
  currency,
  rows: Array.from({ length: n }, (_, i) => ({
    id: `#${i}`,
    day: `2026-12-0${(i % 7) + 1}`,
    totalMicros: 50_000_000,
    goodsMicros: 40_000_000,
    refundedMicros: 0,
    cancelled: false,
    offline: false,
  })),
});

it('keeps one file of a kind, and works the checks out from what is there', async () => {
  const { client, account } = await addClient(v, 'Tea shop');
  await importLines(v, { client, account }, [
    line({ day: '2026-12-02', costMicros: 28_000_000 }),
    line({
      day: '2026-12-03',
      campaign: 'PMax',
      adGroup: '',
      target: '',
      matchType: 'auto',
      adProduct: 'Performance Max',
      costMicros: 30_000_000,
    }),
  ]);
  const empty = await v.get<Checks>(`/clients/${client}/checks`);
  expect(empty).toMatchObject({ files: [], tracking: null, shop: null });
  expect(empty.pmax[0]?.campaigns).toMatchObject([
    { campaign: 'PMax', hiddenMicros: null, negatives: null },
  ]);

  const extras = `/clients/${client}/extras`;
  await v.post(extras, { accountId: null, fileName: 'old.csv', extra: orders(3) });
  await v.post(extras, { accountId: null, fileName: 'new.csv', extra: orders(21) });
  await v.post(extras, {
    accountId: account,
    fileName: 'campaigns.csv',
    extra: {
      kind: 'campaigns',
      from: '2026-12-01',
      to: '2026-12-07',
      currency: 'USD',
      rows: [1, 2].map(() => ({
        campaign: 'PMax',
        type: 'Performance Max',
        costMicros: 25_000_000,
        ordersMilli: 0,
      })),
    },
  });
  const checks = await v.get<Checks>(`/clients/${client}/checks`);
  expect(checks.files.map((f) => f.fileName)).toEqual(['new.csv', 'campaigns.csv']);
  expect(checks.tracking).toMatchObject({ orders: 21, ads: null });
  // 58 of ads against 21 orders of 40, in one week.
  expect(checks.shop?.weeks).toEqual([
    {
      week: '2026-11-30',
      orders: 18,
      salesMicros: 720_000_000,
      adMicros: 58_000_000,
      metaMicros: 0,
      newBuyers: null,
    },
  ]);
  // Two daily lines of 25 against 30 that can be seen.
  expect(checks.pmax[0]?.campaigns[0]?.hiddenMicros).toBe(20_000_000);

  const wrong = await v.call('POST', extras, {
    accountId: account,
    fileName: 'x',
    extra: { ...orders(1), kind: 'budget', rows: [] },
  });
  expect(wrong.status).toBe(422);
  const foreign = await v.call<{ error: { code: string } }>('POST', extras, {
    accountId: account,
    fileName: 'x.csv',
    extra: {
      kind: 'conversions',
      countedOn: 'sale',
      from: null,
      to: null,
      currency: 'EUR',
      rows: [{ day: '2026-12-01', action: 'Purchase', milli: 1000, valueMicros: 1 }],
    },
  });
  expect(foreign.body.error.code).toBe('currency');

  const [first] = checks.files;
  expect((await v.call('DELETE', `${extras}/${first?.id}`)).status).toBe(200);
  expect((await v.get<Checks>(`/clients/${client}/checks`)).tracking).toBeNull();
});

it('finds every problem that was put into the demo files, and writes the audit and the fix list', async () => {
  const { clients } = await demo.get<{ clients: { id: string; name: string }[] }>('/clients');
  const id = (name: string): string => clients.find((c) => c.name === name)?.id ?? '';
  const kettle = await demo.get<Checks>(`/clients/${id('Kettle & Wren')}/checks`);
  const faults = kettle.tracking?.findings.filter((f) => f.level === 'fault').map((f) => f.id);
  expect(faults).toEqual(expect.arrayContaining(['twice-0', 'repeats']));
  expect(faults?.some((f) => f.startsWith('silent-'))).toBe(true);
  expect(kettle.pmax[0]?.campaigns[0]?.hiddenMicros).toBeGreaterThan(0);
  const amazon = (await demo.get<Checks>(`/clients/${id('Harborline Pets')}/checks`)).amazon[0];
  for (const kind of ['place-', 'product-', 'halo-', 'share-', 'budget-'])
    expect(amazon?.findings.some((f) => f.id.startsWith(kind))).toBe(true);

  const base = `/clients/${id('Kettle & Wren')}/audit`;
  const audit = await demo.get<Audit>(base);
  expect(audit.items.length).toBeGreaterThan(20);
  expect(audit.items[0]).toMatchObject({ week: 1, what: 'Repair the tracking' });
  expect(audit.items.map((i) => i.week)).toEqual(audit.items.map((i) => i.week).sort());
  const file = await demo.download(`${base}/fix-list`);
  expect(file.filename).toMatch(/^kettle-wren-fix-list-.*\.xlsx$/);
  const book = await XlsxReader.open(file);
  let lines = 0;
  for (const sheet of book.sheets)
    for await (const batch of book.rows(sheet)) lines += batch.length;
  expect(lines).toBe(audit.items.length + 1);
});

it('scores each campaign, remembers what was done, and names what was missed', async () => {
  const { clients } = await demo.get<{ clients: { id: string; name: string; settings: object }[] }>(
    '/clients',
  );
  const kettle = clients.find((c) => c.name === 'Kettle & Wren');
  const path = `/clients/${kettle?.id}/scorecard`;
  const card = await demo.get<Scorecard>(path);
  const gift = card.rows.find((r) => r.campaign === 'Prospecting | Gift ideas');
  expect(gift).toMatchObject({ source: 'meta', step: 'stop', doneBy: null });
  expect(card.missed.map((m) => m.campaign)).toContain('Prospecting | Gift ideas');
  expect(card.rows.filter((r) => /brand/i.test(r.campaign)).every((r) => r.step === 'hold')).toBe(
    true,
  );
  expect(card.pacing.find((p) => p.label === 'Amazon US')?.pace?.state).toBe('over');
  expect(card.pacing.find((p) => p.source === 'meta')?.pace).toBeNull();

  const mark = { week: card.week, source: 'meta', campaign: gift?.campaign, step: 'stop' };
  await demo.post(path, { ...mark, done: true });
  await demo.post(path, { ...mark, done: true });
  const after = await demo.get<Scorecard>(path);
  expect(after.rows.find((r) => r.campaign === gift?.campaign)?.doneBy).toBe('Rowan Ellery');
  await demo.post(path, { ...mark, done: false });
  expect(
    (await demo.get<Scorecard>(path)).rows.find((r) => r.campaign === gift?.campaign)?.doneBy,
  ).toBeNull();
  expect(await demo.get(`/clients/${kettle?.id}/log/check`)).toMatchObject({ brokenAt: null });

  // A budget set by hand is used at once.
  const patched = await demo.call('PATCH', `/clients/${kettle?.id}`, {
    settings: { ...kettle?.settings, budgets: { meta: 1_000_000_000 } },
  });
  expect(patched.status).toBe(200);
  const now = await demo.get<Scorecard>(path);
  expect(now.pacing.find((p) => p.source === 'meta')?.pace).not.toBeNull();
  expect(now.pacing.find((p) => p.label === 'Amazon US')?.pace).toBeNull();
});

it('explains a change, reads Meta and works out what products leave', async () => {
  const { clients } = await demo.get<{ clients: { id: string; name: string }[] }>('/clients');
  const id = (name: string): string => clients.find((c) => c.name === name)?.id ?? '';
  const kettle = await demo.get<Checks>(`/clients/${id('Kettle & Wren')}/checks`);
  expect(kettle.changes.map((c) => c.label)).toEqual(['Amazon US', 'Google US']);
  expect(kettle.changes[0]?.change.causes).toHaveLength(3);
  expect(kettle.meta?.findings.some((f) => f.id.startsWith('tired-'))).toBe(true);
  expect(kettle.tracking?.meta).toBeGreaterThan(0);
  expect(kettle.shop?.weeks.every((w) => w.metaMicros > 0 && w.newBuyers !== null)).toBe(true);
  const profit = kettle.amazon[0]?.profit;
  expect(profit?.unknown).toEqual([]);
  expect(profit?.products.some((p) => p.hidden)).toBe(true);
  expect(profit?.products.some((p) => p.leftMicros > 0)).toBe(true);
});

it('has no audit before the first report', async () => {
  const { client } = await addClient(v, 'Empty shop');
  expect((await v.call('GET', `/clients/${client}/audit`)).status).toBe(422);
});
