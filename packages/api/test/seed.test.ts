import { afterAll, beforeAll, expect, test } from 'vitest';
import { takeSeed } from '../src/index.ts';
import type { Seed } from '../src/index.ts';
import { start } from './helpers.ts';

/** The prepared demo has to behave like one that was worked out on the spot. */
let made: Awaited<ReturnType<typeof start>>;
let seed: Seed;
beforeAll(async () => {
  made = await start({ accounts: false });
  await made.visitor().post('/sample', { today: '2026-12-31' });
  const [agency] = await made.db.query<{ id: string }>('select id from agencies');
  seed = await takeSeed(made.db, agency?.id ?? '');
}, 60_000);
afterAll(() => made.db.close());

interface Clients {
  clients: { id: string; name: string; accounts: { id: string }[] }[];
}

test('a prepared demo gives the same answers, and keeps what a visitor did in it', async () => {
  const { visitor, db } = await start({ accounts: false, seed: () => Promise.resolve(seed) });
  const v = visitor();
  await v.post('/sample', { today: '2026-12-31' });
  const { clients } = await v.get<Clients>('/clients');
  expect(clients).toHaveLength(6);
  const client = clients.find((c) => c.name === 'Harborline Pets');
  const queue = `/clients/${client?.id}/queue`;
  const before = await v.get<{ rows: { id: string; version: string }[] }>(queue);
  expect(before.rows.length).toBeGreaterThan(20);
  expect(await v.get(`/clients/${client?.id}/log/check`)).toMatchObject({ brokenAt: null });

  // New rows are numbered after the prepared ones.
  await v.post(`/clients/${client?.id}/decide`, {
    ids: [before.rows[0]?.id],
    decision: { type: 'approve' },
  });
  expect(await v.get(`/clients/${client?.id}/log/check`)).toMatchObject({ brokenAt: null });
  const added = await v.post<{ id: string }>('/clients', { name: 'My own shop' });

  // Coming back without a session finds the same workspace.
  const again = visitor();
  await again.post('/sample', { today: '2026-12-31' });
  const back = await again.get<Clients>('/clients');
  expect(back.clients.map((c) => c.id)).toContain(added.id);

  // Asking for a fresh start clears it.
  await again.post('/sample', { today: '2026-12-31', fresh: true });
  expect((await again.get<Clients>('/clients')).clients).toHaveLength(6);
  expect((await again.get<{ rows: unknown[] }>(queue)).rows).toHaveLength(before.rows.length);
  await db.close();
}, 60_000);
