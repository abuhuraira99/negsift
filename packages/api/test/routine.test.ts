import type { Fact } from '@negsift/engine';
import { inspect, readReport, readStructure } from '@negsift/formats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db, QueueRow } from '../src/index.ts';
import { start } from './helpers.ts';
import type { Visitor } from './helpers.ts';

/** The whole weekly routine, through the same requests the screens make. */

interface ClientRow {
  id: string;
  name: string;
  accounts: { id: string; platform: string; label: string; currency: string; lastDay: string }[];
  counts: Record<string, number>;
}

let db: Db;
let v: Visitor;
let client: ClientRow;
const TODAY = '2026-12-27';

beforeAll(async () => {
  const s = await start();
  db = s.db;
  v = s.visitor();
  const t = performance.now();
  await v.post('/sample', { today: TODAY });
  console.log(`sample built in ${Math.round(performance.now() - t)} ms`);
  const { clients } = await v.get<{ clients: ClientRow[] }>('/clients');
  client = clients.find((c) => c.name === 'Harborline Pets') as ClientRow;
}, 120_000);
afterAll(() => db.close());

const path = (p: string): string => `/clients/${client.id}${p}`;
const queue = async (status = 'open,recommended'): Promise<QueueRow[]> =>
  (await v.get<{ rows: QueueRow[] }>(path(`/queue?status=${status}`))).rows;

async function importFile(
  file: Blob & { filename: string },
  account: ClientRow['accounts'][number],
): Promise<Record<string, unknown>> {
  const found = await inspect(file, file.filename);
  const format = found.candidates[0]?.format;
  if (!format) throw new Error('not recognised');
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const { id } = await v.post<{ id: string }>(path('/imports'), {
    accountId: account.id,
    formatId: format.id,
    fileName: file.filename,
    fileHash: hash,
    bytes: file.size,
  });
  const reader = readReport(file, {
    format,
    mapping: found.mapping,
    headerRow: found.headerRow,
    sheet: found.sheet,
    currency: account.currency,
    account: account.id,
    decimalMark: found.decimalMark ?? '.',
    dateOrder: found.dateOrder ?? 'mdy',
    range: found.range,
  });
  for (;;) {
    const step = await reader.next();
    if (step.done)
      return v.post(path(`/imports/${id}/finish`), {
        grain: step.value.grain,
        statedCostMicros: step.value.statedCostMicros,
        warnings: step.value.warnings,
        rows: step.value.rows,
      });
    const { facts, rows, rejects } = step.value;
    const strip = ({
      platform: _p,
      account: _a,
      currency: _c,
      ...fact
    }: Fact): Omit<Fact, 'platform' | 'account' | 'currency'> => fact;
    await v.post(path(`/imports/${id}/rows`), {
      rows: facts.map((f, i) => ({ row: rows[i], fact: strip(f) })),
      rejects,
    });
  }
}

describe('the weekly routine', () => {
  it('starts with a labelled sample workspace that has a queue and a past', async () => {
    const me = await v.get<{ person: { sample: boolean; role: string } }>('/me');
    expect(me.person).toMatchObject({ sample: true, role: 'owner' });
    expect(client.accounts).toHaveLength(2);
    expect((await queue()).length).toBeGreaterThan(20);
    const { results } = await v.get<{ results: { outcome: string; kind: string }[] }>(
      path('/results'),
    );
    expect(results.length).toBeGreaterThan(4);
    expect(results.filter((r) => r.kind === 'block').every((r) => r.outcome === 'stopped')).toBe(
      true,
    );
  });

  it('lets an analyst recommend but not approve or export', async () => {
    const [first] = await queue();
    await v.post('/sample/as', { role: 'analyst' });
    const ids = [first?.id];
    expect(
      (await v.call('POST', path('/decide'), { ids, decision: { type: 'approve' } })).status,
    ).toBe(403);
    expect(
      (await v.call('POST', path(`/exports/create/${client.accounts[0]?.id}`), {})).status,
    ).toBe(403);
    expect(
      (await v.call('POST', path('/decide'), { ids, decision: { type: 'recommend' } })).status,
    ).toBe(200);
    await v.post('/sample/as', { role: 'approver' });
    expect((await queue('recommended')).map((r) => r.id)).toContain(first?.id);
    expect((await v.call('GET', '/team')).status).toBe(403);
    await v.post(path('/decide'), { ids, decision: { type: 'reopen' } });
  });

  it('goes from queue to upload to result to report', async () => {
    const account = client.accounts.find(
      (a) => a.platform === 'amazon',
    ) as ClientRow['accounts'][number];
    const rows = (await queue()).filter((r) => r.account_id === account.id);
    const blocks = rows.filter((r) => r.kind === 'block' || r.kind === 'block_phrase').slice(0, 4);
    const bid = rows.find((r) => r.kind === 'bid') as QueueRow;
    const refused = rows.find((r) => r.kind === 'promote') as QueueRow;
    expect(blocks.length).toBeGreaterThan(1);

    // The numbers behind a suggestion open to the lines they came from, and add up.
    const source = await v.get<{ total: number; rows: { costMicros: number; file: string }[] }>(
      path(`/suggestions/${blocks[0]?.id}/rows`),
    );
    expect(source.rows.reduce((n, r) => n + r.costMicros, 0)).toBe(blocks[0]?.cost_micros);

    if (bid.data.action.type === 'bid') {
      const toMicros = bid.data.action.toMicros + 10_000;
      expect(
        (await v.call('PATCH', path(`/suggestions/${bid.id}`), { ...bid.data.action, toMicros }))
          .status,
      ).toBe(200);
      expect(
        (
          await v.call('PATCH', path(`/suggestions/${bid.id}`), {
            ...bid.data.action,
            target: 'something else',
          })
        ).status,
      ).toBe(422);
    }
    await v.post(path('/decide'), {
      ids: [...blocks.map((b) => b.id), bid.id],
      decision: { type: 'approve' },
    });
    await v.post(path('/decide'), {
      ids: [refused.id],
      decision: { type: 'reject', reason: 'Seasonal' },
    });

    const preview = await v.get<{ rows: unknown[]; withheld: unknown[]; approved: number }>(
      path(`/exports/preview/${account.id}`),
    );
    expect(preview).toMatchObject({ approved: blocks.length + 1, withheld: [] });
    const made = await v.post<{ id: string }>(path(`/exports/create/${account.id}`));
    const file = await v.download(path(`/exports/${made.id}/files/0`));
    expect(file.filename).toMatch(/^harborline-pets-amazon-us-.*\.xlsx$/);
    expect(
      (await v.call('POST', path('/decide'), { ids: [bid.id], decision: { type: 'reopen' } }))
        .status,
    ).toBe(409);
    await v.post(path(`/exports/${made.id}/uploaded`), { on: account.lastDay });

    const next = await v.download(path(`/sample/next/${account.id}`));
    const done = await importFile(next, account);
    expect(done).toMatchObject({ gapDays: 0, replaced: [] });

    const { results } = await v.get<{
      results: { id: string; outcome: string; after: { days: number } }[];
    }>(path('/results'));
    for (const b of blocks)
      expect(results.find((r) => r.id === b.id)).toMatchObject({
        outcome: 'stopped',
        after: { days: 7 },
      });
    const again = await queue();
    expect(again.map((r) => r.id)).not.toContain(refused.id);
    // The other ad account may still have the same search open. That is its own decision.
    const here = again.filter((r) => r.account_id === account.id).map((r) => r.subject);
    for (const b of blocks) expect(here).not.toContain(b.subject);
    expect(
      again.some(
        (r) =>
          r.kind === 'bid' &&
          r.account_id === bid.account_id &&
          r.subject === bid.subject &&
          r.data.places[0]?.campaign === bid.data.places[0]?.campaign,
      ),
    ).toBe(false);

    const range = { from: '2026-12-21', to: '2026-12-27' };
    const report = await v.post<{ id: string }>(path('/reports'), range);
    const saved = await v.get<{
      data: { sample: boolean; changes: unknown[]; accounts: { now: { costMicros: number } }[] };
    }>(path(`/reports/${report.id}`));
    expect(saved.data.sample).toBe(true);
    expect(saved.data.changes.length).toBeGreaterThanOrEqual(blocks.length + 1);
    expect(saved.data.accounts[0]?.now.costMicros).toBeGreaterThan(0);

    // Undoing needs the new IDs, which arrive with the next setup file.
    const setup = await v.download(path(`/sample/setup/${account.id}`));
    const structure = await readStructure(setup);
    await v.post(path('/setup'), {
      accountId: account.id,
      fileName: setup.filename,
      fileHash: 'b'.repeat(64),
      bytes: setup.size,
      entities: structure?.entities,
    });
    const undo = await v.post<{ id: string }>(path(`/exports/${made.id}/undo`));
    const { exports } = await v.get<{
      exports: { id: string; files: string[]; summary: { withheld: unknown[]; rows: unknown[] } }[];
    }>(path('/exports'));
    const undoRow = exports.find((e) => e.id === undo.id);
    expect(undoRow?.files).toHaveLength(2);
    expect(undoRow?.summary.withheld).toEqual([]);
  }, 60_000);

  it('keeps a log nobody can change, and notices when someone does', async () => {
    const check = await v.get<{ entries: number; brokenAt: number | null }>(path('/log/check'));
    expect(check.entries).toBeGreaterThan(20);
    expect(check.brokenAt).toBeNull();
    const { events } = await v.get<{
      events: { id: number; type: string; detail: { evidence?: { confidence: number } } }[];
    }>(path('/log'));
    const approve = events.find((e) => e.type === 'approve');
    expect(approve?.detail.evidence?.confidence).toBeGreaterThan(0.5);
    await expect(db.query('update events set summary = $1', ['nothing happened'])).rejects.toThrow(
      /cannot be changed/,
    );
    await db.script(
      `alter table events disable trigger events_are_permanent; update events set summary = 'nothing happened' where id = ${approve?.id}; alter table events enable trigger events_are_permanent;`,
    );
    expect((await v.get<{ brokenAt: number }>(path('/log/check'))).brokenAt).toBe(approve?.id);
  });
});
