import type { MatchType, Platform } from '@negsift/engine';
import { openTable } from '../import.ts';
import { headerKey } from '../spec.ts';
import { AccountStructure } from '../structure.ts';
import type { Entity } from '../structure.ts';
import { inferDecimalMark, isEmptyCell, parseScaled } from '../values.ts';
import { readAmazonBulk } from './amazon-bulk.ts';
import { googleTarget } from './google.ts';

type Row = (...names: string[]) => string;

interface Layout {
  readonly platform: Platform;
  /** Columns that must all be there. */
  readonly needs: readonly string[];
  readonly never?: readonly string[];
  read(row: Row, bid: (text: string) => number | null): Entity | null;
}

const plainMatch = (text: string): MatchType => {
  const value = text.toLowerCase();
  if (value.includes('exact')) return 'exact';
  if (value.includes('phrase')) return 'phrase';
  if (value.includes('broad')) return 'broad';
  return 'unknown';
};

/** Microsoft puts IDs in square brackets so Excel keeps every digit. */
const id = (text: string): string => text.replace(/^\[(.*)\]$/, '$1').replace(/^="(.*)"$/, '$1');

const LAYOUTS: readonly Layout[] = [
  {
    // Google Ads Editor export: keywords and negatives together, matched by name.
    platform: 'google',
    needs: ['campaign', 'ad group', 'keyword', 'criterion type'],
    read(row, bid) {
      const type = row('criterion type').toLowerCase();
      const campaign = row('campaign');
      const adGroup = row('ad group');
      const text = googleTarget(row('keyword'));
      const base = {
        adProduct: 'Search',
        source: 'editor',
        campaign,
        campaignId: '',
        adGroup,
        adGroupId: '',
        id: '',
        state: row('status').toLowerCase() || 'enabled',
      };
      if (text === '') {
        if (campaign === '') return null;
        return {
          ...base,
          kind: adGroup === '' ? 'campaign' : 'adGroup',
          text: '',
          matchType: 'unknown',
          bidMicros: bid(row('max cpc')),
        };
      }
      const negative = type.includes('negative');
      return {
        ...base,
        kind: negative ? 'negative' : 'keyword',
        text,
        matchType: plainMatch(type),
        bidMicros: negative ? null : bid(row('max cpc')),
      };
    },
  },
  {
    // Google Ads keyword table downloaded from the web page.
    platform: 'google',
    needs: ['campaign', 'ad group', 'keyword', 'match type'],
    never: ['search term', 'search query', 'type', 'record type', 'parent id'],
    read(row, bid) {
      const text = row('keyword');
      const campaign = row('campaign');
      if (text === '' || campaign === '') return null;
      return {
        kind: 'keyword',
        adProduct: 'Search',
        source: 'keywords',
        campaign,
        campaignId: row('campaign id'),
        adGroup: row('ad group'),
        adGroupId: row('ad group id'),
        id: row('keyword id'),
        text: googleTarget(text),
        matchType: plainMatch(row('match type')),
        bidMicros: bid(row('max. cpc', 'max cpc', 'default max. cpc')),
        state: row('keyword status', 'status').toLowerCase() || 'enabled',
      };
    },
  },
  {
    // Microsoft bulk download.
    platform: 'microsoft',
    needs: ['type', 'status', 'id', 'parent id', 'campaign'],
    read(row, bid) {
      const type = row('type').toLowerCase();
      const kinds: Record<string, Entity['kind']> = {
        campaign: 'campaign',
        'ad group': 'adGroup',
        keyword: 'keyword',
        'campaign negative keyword': 'negative',
        'ad group negative keyword': 'negative',
      };
      const kind = kinds[type];
      if (!kind) return null;
      const own = id(row('id'));
      const parent = id(row('parent id'));
      const inGroup = kind === 'keyword' || type === 'ad group negative keyword';
      return {
        kind,
        adProduct: 'Search',
        source: id(row('account id')),
        campaign: row('campaign'),
        campaignId: kind === 'campaign' ? own : inGroup ? '' : parent,
        adGroup: type === 'campaign negative keyword' ? '' : row('ad group'),
        adGroupId: kind === 'adGroup' ? own : inGroup ? parent : '',
        id: own,
        text: row('keyword'),
        matchType: plainMatch(row('match type')),
        bidMicros: kind === 'keyword' ? bid(row('bid')) : null,
        state: row('status').toLowerCase() === 'deleted' ? 'archived' : row('status').toLowerCase(),
      };
    },
  },
  {
    // Walmart bulk operations download.
    platform: 'walmart',
    needs: ['record type', 'operation', 'campaign id', 'keyword id'],
    read(row, bid) {
      const kinds: Record<string, Entity['kind']> = {
        campaign: 'campaign',
        'ad group': 'adGroup',
        keyword: 'keyword',
      };
      const kind = kinds[row('record type').toLowerCase()];
      if (!kind) return null;
      return {
        kind,
        adProduct: 'Sponsored Products',
        source: 'bulk',
        campaign: row('campaign name'),
        campaignId: id(row('campaign id')),
        adGroup: kind === 'campaign' ? '' : row('ad group name'),
        adGroupId: kind === 'campaign' ? '' : id(row('ad group id')),
        id: id(row('keyword id')),
        text: row('keyword'),
        matchType: plainMatch(row('match type')),
        bidMicros: kind === 'keyword' ? bid(row('bid')) : null,
        state: row('status').toLowerCase(),
        ...(row('campaign targeting type').toLowerCase() === 'auto' ? { automatic: true } : {}),
      };
    },
  },
];

/** Adds campaigns and ad groups that a file only mentions on its keyword rows. */
function withParents(entities: readonly Entity[]): Entity[] {
  const out = [...entities];
  const campaigns = new Map<string, Entity>();
  const groups = new Set<string>();
  for (const e of entities) {
    if (e.kind === 'campaign') campaigns.set(e.campaign, e);
    if (e.kind === 'adGroup') groups.add(`${e.campaign}\n${e.adGroup}`);
  }
  for (const e of entities) {
    if (e.kind === 'campaign' || e.state === 'archived') continue;
    const blank = {
      adProduct: e.adProduct,
      source: e.source,
      id: '',
      text: '',
      matchType: 'unknown',
      bidMicros: null,
      state: 'enabled',
    } as const;
    if (!campaigns.has(e.campaign)) {
      const parent: Entity = {
        ...blank,
        kind: 'campaign',
        campaign: e.campaign,
        campaignId: e.campaignId,
        adGroup: '',
        adGroupId: '',
      };
      campaigns.set(e.campaign, parent);
      out.push(parent);
    }
    if (e.adGroup !== '' && e.kind !== 'adGroup' && !groups.has(`${e.campaign}\n${e.adGroup}`)) {
      groups.add(`${e.campaign}\n${e.adGroup}`);
      out.push({
        ...blank,
        kind: 'adGroup',
        campaign: e.campaign,
        campaignId: e.campaignId,
        adGroup: e.adGroup,
        adGroupId: e.adGroupId,
      });
    }
  }
  return out.map((e) =>
    e.campaignId === '' ? { ...e, campaignId: campaigns.get(e.campaign)?.campaignId ?? '' } : e,
  );
}

/** Reads an account's campaigns, keywords, negatives and bids from any platform's download. Null when it isn't one. */
export async function readStructure(file: Blob): Promise<AccountStructure | null> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const { sheets, open } = await openTable(file);
  if (head[0] === 0x50 && sheets.length > 0) {
    const amazon = await readAmazonBulk(file);
    if (amazon) return amazon;
  }
  for (const sheet of sheets.length > 0 ? sheets : [null]) {
    const rows: string[][] = [];
    let columns: Map<string, number> | null = null;
    let layout: Layout | undefined;
    let looked = 0;
    for await (const batch of open(sheet)) {
      for (const { cells } of batch) {
        if (columns) {
          rows.push([...cells]);
          continue;
        }
        if (++looked > 15) break;
        const map = new Map(cells.map((c, i) => [headerKey(c), i] as const));
        layout = LAYOUTS.find(
          (l) => l.needs.every((n) => map.has(n)) && !l.never?.some((n) => map.has(n)),
        );
        if (layout) columns = map;
      }
      if (!columns && looked > 15) break;
    }
    if (!columns || !layout) continue;
    const at = columns;
    const chosen = layout;
    const bidColumn = ['max cpc', 'max. cpc', 'default max. cpc', 'bid']
      .map((n) => at.get(headerKey(n)))
      .find((i) => i !== undefined);
    const mark = inferDecimalMark(rows.slice(0, 2000).map((r) => r[bidColumn ?? -1] ?? '')) ?? '.';
    const entities: Entity[] = [];
    for (const cells of rows) {
      const entity = chosen.read(
        (...names) => {
          for (const n of names) {
            const value = cells[at.get(headerKey(n)) ?? -1]?.trim();
            if (value) return value;
          }
          return '';
        },
        (text) => (isEmptyCell(text) ? null : parseScaled(text, mark, 6)),
      );
      if (entity) entities.push(entity);
    }
    if (entities.length > 0) return new AccountStructure(chosen.platform, withParents(entities));
  }
  return null;
}
