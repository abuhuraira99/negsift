import { analyse, DEFAULT_SETTINGS } from '@negsift/engine';
import type { Action, Fact } from '@negsift/engine';
import { EXPORTERS, inspect, readAll, readStructure } from '@negsift/formats';
import { describe, expect, it } from 'vitest';
import {
  buildWorld,
  CLIENTS,
  measure,
  reportFile,
  settingsFor,
  setupFile,
  simulate,
} from '../src/index.ts';

const accounts = CLIENTS.flatMap((client) =>
  client.accounts.map((account) => ({ name: `${client.name}, ${account.label}`, client, account })),
);
const options = { from: '2026-11-02', days: 7, seed: 'test' };

const read = async (bytes: Uint8Array, name: string, currency: string): Promise<Fact[]> => {
  const file = new Blob([bytes as BlobPart]);
  const found = await inspect(file, name);
  const format = found.candidates[0]?.format;
  if (!format) throw new Error('not recognised');
  const { facts, rejects, summary } = await readAll(file, {
    format,
    mapping: found.mapping,
    headerRow: found.headerRow,
    sheet: found.sheet,
    currency: found.currency ?? currency,
    account: 'x',
    decimalMark: found.decimalMark ?? '.',
    dateOrder: found.dateOrder ?? format.dateOrder,
    range: found.range,
  });
  expect(rejects).toEqual([]);
  expect(summary.warnings).toEqual([]);
  return facts;
};

describe('sample files', () => {
  it.each(accounts)(
    'come back unchanged through the importer: $name',
    async ({ client, account }) => {
      const world = buildWorld(client, account, 'test');
      const facts = simulate(world, options);
      const file = reportFile(world, facts);
      const got = await read(file.bytes, file.name, account.currency);
      const key = (f: Fact): string =>
        [
          f.day,
          f.campaign,
          f.adGroup,
          f.target,
          f.matchType,
          f.term,
          f.impressions,
          f.clicks,
          f.costMicros,
          f.ordersMilli,
          f.salesMicros,
        ].join('|');
      expect(got.map(key).sort()).toEqual(facts.map(key).sort());
    },
  );

  it.each(accounts)(
    'describe a setup every suggestion can be uploaded to: $name',
    async ({ client, account }) => {
      const world = buildWorld(client, account, 'test');
      const facts = simulate(world, { ...options, days: 56 });
      const structure = await readStructure(new Blob([setupFile(world).bytes as BlobPart]));
      if (!structure) throw new Error('no structure');
      expect(structure.platform).toBe(account.platform);
      const known = new Map([
        [`${account.platform}\u001f${account.label}\u001f${account.currency}`, structure.known()],
      ]);
      const { suggestions } = analyse(facts, settingsFor(client, DEFAULT_SETTINGS), { known });
      expect(suggestions.length).toBeGreaterThan(3);
      // A search found inside Performance Max may have no campaign to go to yet. The reviewer picks one first.
      const homeless = (a: Action): boolean => a.type === 'keyword' && a.campaign === '';
      expect(suggestions.some((s) => homeless(s.action))).toBe(!!account.pmax);
      const changes = suggestions
        .filter((s) => !homeless(s.action))
        .map((s) => ({ id: s.key, action: s.action }));
      const result = EXPORTERS[account.platform].build({
        changes,
        currency: account.currency,
        structure,
        baseName: 'x',
      });
      expect(result.withheld).toEqual([]);

      // What was uploaded shows up in the next bulk download, and isn't suggested again.
      const after = await readStructure(
        new Blob([
          setupFile(
            world,
            changes.map((c) => c.action),
          ).bytes as BlobPart,
        ]),
      );
      if (!after) throw new Error('no structure');
      const again = EXPORTERS[account.platform].build({
        changes: changes.filter((c) => c.action.type === 'negative'),
        currency: account.currency,
        structure: after,
        baseName: 'x',
      });
      expect(again.files).toEqual([]);
    },
  );

  it('are the same every time for the same seed', () => {
    const { client, account } = accounts[0] as (typeof accounts)[number];
    const make = (seed: string): string =>
      JSON.stringify(simulate(buildWorld(client, account, seed), options));
    expect(make('a')).toBe(make('a'));
    expect(make('a')).not.toBe(make('b'));
  });

  it('react to uploaded changes', () => {
    const { client, account } = accounts[0] as (typeof accounts)[number];
    const world = buildWorld(client, account, 'test');
    const stream = world.streams.find((s) => s.clicksPerDay > 1) as (typeof world.streams)[number];
    const { campaign, adGroup } = stream.keyword;
    const action = {
      type: 'negative',
      match: 'exact',
      text: stream.term,
      places: [{ campaign, adGroup, adProduct: '' }],
    } as const;
    const after = simulate(world, {
      from: '2026-12-28',
      days: 7,
      changes: [{ action, on: '2026-12-27' }],
    });
    expect(
      after.some((f) => f.term === stream.term && f.campaign === campaign && f.adGroup === adGroup),
    ).toBe(false);
  });
});

describe('accuracy', () => {
  it('stays above the floor it was released with', () => {
    const { engine } = measure({ seeds: [501, 502, 503], weeks: 8 });
    const found = (k: keyof typeof engine): number => engine[k].found / engine[k].planted;
    const wrong = (k: keyof typeof engine): number =>
      engine[k].wrong / Math.max(engine[k].suggested, 1);
    expect(found('waste_term')).toBeGreaterThan(0.6);
    expect(wrong('waste_term')).toBeLessThan(0.1);
    expect(wrong('waste_words')).toBeLessThan(0.1);
    expect(wrong('hidden_winner')).toBeLessThan(0.15);
    expect(wrong('competing')).toBeLessThan(0.2);
  });
});
