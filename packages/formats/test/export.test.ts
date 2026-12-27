import type { Action, Platform } from '@negsift/engine';
import { describe, expect, it } from 'vitest';
import {
  AccountStructure,
  amazonKeywordProblem,
  EXPORTERS,
  googleKeywordProblem,
  microsoftKeywordProblem,
  readStructure,
  safeCell,
  UNDO_CREATES,
  walmartKeywordProblem,
  writeCsv,
} from '../src/index.ts';
import type { Entity, ExportResult } from '../src/index.ts';
import { asText, blobOf } from './helpers.ts';

const base = {
  adProduct: 'Sponsored Products',
  source: 'Sponsored Products Campaigns',
  campaign: 'Beds | Broad',
  campaignId: '1111222233334444',
  adGroup: 'Beds',
  adGroupId: '555',
  id: '',
  text: '',
  matchType: 'unknown',
  bidMicros: null,
  state: 'enabled',
} as const;
const entities = (source: string, adProduct = 'Sponsored Products'): Entity[] =>
  (
    [
      { ...base, kind: 'campaign', adGroup: '', adGroupId: '' },
      { ...base, kind: 'adGroup' },
      {
        ...base,
        kind: 'campaign',
        campaign: 'Beds | Auto',
        campaignId: '2222',
        adGroup: '',
        adGroupId: '',
        automatic: true,
      },
      {
        ...base,
        kind: 'adGroup',
        campaign: 'Beds | Auto',
        campaignId: '2222',
        adGroup: 'Auto',
        adGroupId: '666',
        automatic: true,
      },
      {
        ...base,
        kind: 'keyword',
        id: '777',
        text: 'dog bed',
        matchType: 'broad',
        bidMicros: 1_100_000,
        state: 'paused',
      },
      {
        ...base,
        kind: 'keyword',
        id: '778',
        text: 'pet bed',
        matchType: 'phrase',
        bidMicros: null,
      },
    ] satisfies Entity[]
  ).map((e) => ({ ...e, source, adProduct }));

const place = { campaign: 'Beds | Broad', adGroup: 'Beds', adProduct: 'Sponsored Products' };
const auto = { campaign: 'Beds | Auto', adGroup: 'Auto', adProduct: 'Sponsored Products' };
const CHANGES: { id: string; action: Action }[] = [
  {
    id: 'c1',
    action: { type: 'negative', match: 'exact', text: 'free dog bed', places: [place, auto] },
  },
  {
    id: 'c2',
    action: { type: 'negative', match: 'phrase', text: 'diy', places: [{ ...place, adGroup: '' }] },
  },
  {
    id: 'c3',
    action: {
      type: 'keyword',
      text: 'washable dog bed',
      ...place,
      bidMicros: 1_250_000,
      blockSource: true,
      sources: [auto],
    },
  },
  {
    id: 'c4',
    action: {
      type: 'bid',
      ...place,
      target: 'dog bed',
      matchType: 'broad',
      fromMicros: 1_100_000,
      toMicros: 770_000,
    },
  },
  {
    id: 'c5',
    action: {
      type: 'bid',
      ...place,
      target: 'pet bed',
      matchType: 'phrase',
      fromMicros: null,
      toMicros: 900_000,
    },
  },
];

const build = (
  platform: Platform,
  changes = CHANGES,
  structure: AccountStructure | null = new AccountStructure(
    platform,
    entities(platform === 'microsoft' ? '180041' : 'Sponsored Products Campaigns'),
  ),
): ExportResult =>
  EXPORTERS[platform].build({
    changes,
    currency: 'USD',
    structure,
    baseName: `${platform}-changes`,
  });

describe('upload files', () => {
  it.each(['amazon', 'walmart', 'google', 'microsoft'] as const)(
    'match the golden file for %s',
    async (platform) => {
      const result = build(platform);
      let text = '';
      for (const f of result.files) text += `# ${f.name}\n${await asText(f)}\n`;
      for (const f of result.undo) text += `# ${f.name}\n${await asText(f)}\n`;
      for (const m of result.manual)
        text += `# By hand: ${m.title}\n${m.how}\n${m.lines.join('\n')}\n\n`;
      for (const w of result.withheld) text += `# Held back ${w.id}: ${w.reason}\n`;
      for (const n of result.notes) text += `# Note: ${n}\n`;
      await expect(text).toMatchFileSnapshot(`golden/${platform}-changes.txt`);
    },
  );

  it('account for every approved change, once in a file, a list or a reason', () => {
    for (const platform of ['amazon', 'walmart', 'google', 'microsoft'] as const) {
      const r = build(platform);
      const covered = new Set([
        ...r.rows.map((x) => x.id),
        ...r.withheld.map((x) => x.id),
        ...r.manual.flatMap((x) => x.ids),
      ]);
      expect([...covered].sort()).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
    }
  });

  it('hold everything back on Amazon until its IDs are known', () => {
    const r = build('amazon', CHANGES, null);
    expect(r.files).toEqual([]);
    expect(r.withheld).toHaveLength(5);
    expect(r.withheld[0]?.reason).toMatch(/bulk file first/);
  });

  it('turn an ASIN into a negative product target', async () => {
    const r = build('amazon', [
      {
        id: 'a',
        action: { type: 'negative', match: 'exact', text: 'b00ipgvvz4', places: [place] },
      },
    ]);
    const text = await asText(r.files[0] as ExportResult['files'][number]);
    expect(text).toContain('Negative product targeting');
    expect(text).toContain('asin="B00IPGVVZ4"');
  });

  it('never offer a campaign negative for Sponsored Brands, and use its own sheet', async () => {
    const sb = new AccountStructure(
      'amazon',
      entities('SB Multi Ad Group Campaigns', 'Sponsored Brands'),
    );
    const r = build('amazon', CHANGES.slice(0, 2), sb);
    expect(await asText(r.files[0] as ExportResult['files'][number])).toContain(
      '## SB Multi Ad Group Campaigns',
    );
    expect(r.withheld).toEqual([
      {
        id: 'c2',
        reason:
          'Sponsored Brands has no campaign-level negatives. Block this in the ad group instead.',
      },
    ]);
  });

  it('refuse keywords in automatic campaigns and bids outside the limits', () => {
    const r = build('amazon', [
      {
        id: 'k',
        action: {
          type: 'keyword',
          text: 'x bed',
          ...auto,
          bidMicros: 1_000_000,
          blockSource: false,
          sources: [],
        },
      },
      {
        id: 'b',
        action: {
          type: 'bid',
          ...place,
          target: 'dog bed',
          matchType: 'broad',
          fromMicros: null,
          toMicros: 10_000,
        },
      },
    ]);
    expect(r.withheld.map((w) => w.reason)).toEqual([
      '"Beds | Auto" is an automatic campaign, and Amazon doesn\'t allow keywords in those.',
      'Amazon accepts bids from 0.02 to 1000 USD here. This one is 0.01.',
    ]);
  });

  it("don't guess between two live campaigns with the same name", () => {
    const twice = new AccountStructure('amazon', [
      ...entities('Sponsored Products Campaigns'),
      { ...base, kind: 'campaign', campaignId: '9', adGroup: '', adGroupId: '' },
    ]);
    expect(build('amazon', CHANGES.slice(1, 2), twice).withheld[0]?.reason).toMatch(
      /share the name/,
    );
  });

  it('need the keyword list before changing a Google bid', () => {
    expect(build('google', CHANGES.slice(3, 4), null).withheld[0]?.reason).toMatch(
      /own match type/,
    );
  });

  it('write nothing that Excel would run', async () => {
    const evil: { id: string; action: Action }[] = [
      '=HYPERLINK("http://x")',
      '+1',
      '-2',
      '@SUM(A1)',
    ].map((text, i) => ({
      id: String(i),
      action: { type: 'negative', match: 'exact', text, places: [place] },
    }));
    for (const platform of ['google', 'microsoft'] as const) {
      const r = build(platform, evil);
      expect(r.files).toEqual([]);
      expect(r.withheld).toHaveLength(4);
    }
    expect(safeCell('=1+1')).toBe("'=1+1");
    expect(safeCell('dog bed')).toBe('dog bed');
  });
});

describe('undoing what a platform created', () => {
  /** What the upload file really added, which is all an undo may touch. */
  const createdBy = (platform: Platform) =>
    build(platform, CHANGES.slice(0, 3)).rows.flatMap((r) =>
      r.created ? [{ ...r.created, id: r.id }] : [],
    );

  const fresh = (platform: Platform): AccountStructure =>
    new AccountStructure(platform, [
      ...entities(platform === 'microsoft' ? '180041' : 'Sponsored Products Campaigns'),
      { ...base, kind: 'negative', id: '901', text: 'free dog bed', matchType: 'exact' },
      {
        ...base,
        kind: 'negative',
        campaign: 'Beds | Auto',
        campaignId: '2222',
        adGroup: 'Auto',
        adGroupId: '666',
        id: '902',
        text: 'free dog bed',
        matchType: 'exact',
      },
      {
        ...base,
        kind: 'negative',
        adGroup: '',
        adGroupId: '',
        id: '903',
        text: 'diy',
        matchType: 'phrase',
      },
      {
        ...base,
        kind: 'keyword',
        id: '904',
        text: 'washable dog bed',
        matchType: 'exact',
        bidMicros: 1_250_000,
      },
    ]);

  it.each(['amazon', 'walmart', 'microsoft'] as const)(
    'matches the golden file for %s',
    async (platform) => {
      const r = UNDO_CREATES[platform]?.({
        created: createdBy(platform),
        currency: 'USD',
        structure: fresh(platform),
        baseName: `${platform}-undo`,
      });
      if (!r) throw new Error('no undo');
      let text = '';
      for (const f of r.files) text += `# ${f.name}\n${await asText(f)}\n`;
      for (const w of r.withheld) text += `# Held back ${w.id}: ${w.reason}\n`;
      await expect(text).toMatchFileSnapshot(`golden/${platform}-undo-created.txt`);
    },
  );

  it('never writes a Microsoft delete row without an ID', async () => {
    const r = UNDO_CREATES.microsoft?.({
      created: createdBy('microsoft'),
      currency: 'USD',
      structure: fresh('microsoft'),
      baseName: 'x',
    });
    const text = await asText(r?.files[0] as ExportResult['files'][number]);
    const deleted = text.split('\n').filter((l) => l.includes(',Deleted,'));
    expect(deleted.length).toBeGreaterThan(0);
    for (const line of deleted) expect(line.split(',')[2]).toMatch(/^\d+$/);
    const none = UNDO_CREATES.microsoft?.({
      created: createdBy('microsoft'),
      currency: 'USD',
      structure: null,
      baseName: 'x',
    });
    expect(none?.files).toEqual([]);
  });
});

describe('keyword rules', () => {
  it('follow each platform', () => {
    expect(amazonKeywordProblem('100% cotton', 'keyword')).toMatch(/%/);
    expect(amazonKeywordProblem('one two three four five', 'negativePhrase')).toMatch(/4 words/);
    expect(amazonKeywordProblem('40" screen', 'keyword')).toMatch(/pairs/);
    expect(amazonKeywordProblem('t-shirt & socks', 'negativeExact')).toBeNull();
    expect(googleKeywordProblem('what is tea?')).toMatch(/\?/);
    expect(microsoftKeywordProblem("women's shoes", true)).toBeNull();
    expect(microsoftKeywordProblem('w-omens shoes', true)).toMatch(/-/);
    expect(microsoftKeywordProblem('t-shirt', false)).toBeNull();
    expect(walmartKeywordProblem('***')).toMatch(/symbols/);
  });
});

describe("reading an account's setup", () => {
  it('reads a Google keyword list and a Google Ads Editor export', async () => {
    const list = await readStructure(
      blobOf(
        writeCsv([
          ['Keyword report'],
          ['December 1, 2026 - December 7, 2026'],
          ['Keyword status', 'Keyword', 'Match type', 'Campaign', 'Ad group', 'Status', 'Max. CPC'],
          ['Enabled', '[green tea]', 'Exact match', 'Tea', 'Green', 'Eligible', '0.75'],
          ['Enabled', 'tea', 'Broad match', 'Tea', 'Green', 'Eligible', ' --'],
        ]),
      ),
    );
    expect(list?.platform).toBe('google');
    expect(list?.target('Tea', 'Green', 'green tea', 'exact')?.bidMicros).toBe(750_000);
    expect(list?.target('Tea', 'Green', 'tea', 'broad')?.bidMicros).toBeNull();
    const editor = await readStructure(
      blobOf(
        writeCsv([
          ['Campaign', 'Ad Group', 'Keyword', 'Criterion Type', 'Max CPC', 'Status'],
          ['Tea', 'Green', 'free', 'Negative Exact', '', 'Enabled'],
          ['Tea', '', 'jobs', 'Campaign Negative Phrase', '', 'Enabled'],
        ]),
      ),
    );
    expect(editor?.known().negatives).toEqual([
      { campaign: 'Tea', adGroup: 'Green', text: 'free', match: 'exact' },
      { campaign: 'Tea', adGroup: '', text: 'jobs', match: 'phrase' },
    ]);
  });

  it('is not fooled by a search term report', async () => {
    expect(
      await readStructure(
        blobOf(
          writeCsv([
            ['Search term', 'Keyword', 'Match type', 'Campaign', 'Ad group', 'Clicks'],
            ['a', 'b', 'Exact match', 'c', 'd', '1'],
          ]),
        ),
      ),
    ).toBeNull();
  });
});
