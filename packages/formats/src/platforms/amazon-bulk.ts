import { isAsin, money, toDecimal, words } from '@negsift/engine';
import type { MatchType } from '@negsift/engine';
import { missingBidNote } from '../export.ts';
import type {
  ExportFile,
  ExportInput,
  ExportResult,
  UndoInput,
  Exporter,
  UploadRow,
  Withheld,
} from '../export.ts';
import { headerKey } from '../spec.ts';
import type { Entity } from '../structure.ts';
import { AccountStructure } from '../structure.ts';
import { parseScaled } from '../values.ts';
import { XlsxReader } from '../xlsx-read.ts';
import { writeXlsx } from '../xlsx-write.ts';
import { amazonMatchType } from './amazon.ts';

/** Amazon bulksheets. Rules and sources are in docs/formats/amazon.md, section 6. */

const SP_SHEET = 'Sponsored Products Campaigns';
const SB_SHEET = 'SB Multi Ad Group Campaigns';
const SB_LEGACY_SHEET = 'Sponsored Brands Campaigns';

const ENTITY_KINDS: Record<string, Entity['kind']> = {
  campaign: 'campaign',
  'ad group': 'adGroup',
  keyword: 'keyword',
  'product targeting': 'target',
  'negative keyword': 'negative',
  'campaign negative keyword': 'negative',
  'negative product targeting': 'negativeTarget',
  'campaign negative product targeting': 'negativeTarget',
};

const asinIn = (expression: string): string =>
  /asin\s*=\s*"?([A-Za-z0-9]{10})"?/i.exec(expression)?.[1] ?? expression;

/** Reads campaigns, ad groups, keywords, targets and negatives, with their IDs and bids. */
export async function readAmazonBulk(file: Blob): Promise<AccountStructure | null> {
  const book = await XlsxReader.open(file);
  const entities: Entity[] = [];
  const seen = new Set<string>();
  let found = false;
  for (const sheet of book.sheets) {
    let columns: Map<string, number> | null = null;
    const campaigns = new Map<string, { name: string; automatic: boolean }>();
    const groups = new Map<string, string>();
    for await (const batch of book.rows(sheet)) {
      for (const { cells } of batch) {
        if (!columns) {
          const map = new Map(cells.map((c, i) => [headerKey(c), i] as const));
          if (!map.has('entity') || !map.has('operation') || !map.has('campaign id')) break;
          columns = map;
          found = true;
          continue;
        }
        const at = columns;
        const get = (...names: string[]): string => {
          for (const n of names) {
            const value = cells[at.get(n) ?? -1]?.trim();
            if (value) return value;
          }
          return '';
        };
        const entity = get('entity').toLowerCase();
        const kind = ENTITY_KINDS[entity];
        if (!kind) continue;
        const campaignId = get('campaign id');
        const adGroupId = get('ad group id');
        if (kind === 'campaign') {
          campaigns.set(campaignId, {
            name: get('campaign name', 'campaign name (informational only)'),
            automatic: get('targeting type').toLowerCase() === 'auto',
          });
        }
        if (kind === 'adGroup')
          groups.set(adGroupId, get('ad group name', 'ad group name (informational only)'));
        const campaign = campaigns.get(campaignId);
        const id = get('keyword id') || get('product targeting id');
        const dedupe = `${kind}|${campaignId}|${adGroupId}|${id}`;
        // A Sponsored Brands campaign can be listed on both of its sheets.
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        const expression = get('product targeting expression');
        const rawMatch = get('match type')
          .toLowerCase()
          .replace(/^negative\s*/, '');
        const text =
          kind === 'negativeTarget' ? asinIn(expression) : get('keyword text') || expression;
        const matchType: MatchType =
          kind === 'negativeTarget'
            ? 'exact'
            : kind === 'target'
              ? amazonMatchType('', text)
              : amazonMatchType(rawMatch, text);
        const bid = get('bid');
        entities.push({
          kind,
          adProduct:
            get('product') ||
            (sheet.name.startsWith('S') && /brands/i.test(sheet.name)
              ? 'Sponsored Brands'
              : 'Sponsored Products'),
          source: sheet.name,
          campaign:
            get('campaign name (informational only)', 'campaign name') || (campaign?.name ?? ''),
          campaignId,
          adGroup:
            get('ad group name (informational only)', 'ad group name') ||
            (groups.get(adGroupId) ?? ''),
          adGroupId,
          id,
          text,
          matchType,
          bidMicros: bid === '' ? null : parseScaled(bid, '.', 6),
          state: get('state').toLowerCase(),
          ...(campaign?.automatic ? { automatic: true } : {}),
        });
      }
      if (!columns) break;
    }
  }
  return found ? new AccountStructure('amazon', entities) : null;
}

/** Amazon adds these to its own bulk files and skips them on upload. They let a person check a file by name. */
const NAMES = ['Campaign Name (Informational only)', 'Ad Group Name (Informational only)'] as const;

const SP_HEADER = [
  'Product',
  'Entity',
  'Operation',
  'Campaign ID',
  'Ad Group ID',
  'Portfolio ID',
  'Ad ID',
  'Keyword ID',
  'Product Targeting ID',
  'Campaign Name',
  'Ad Group Name',
  'Start Date',
  'End Date',
  'Targeting Type',
  'State',
  'Daily Budget',
  'SKU',
  'ASIN',
  'Ad Group Default Bid',
  'Bid',
  'Keyword Text',
  'Match Type',
  'Bidding Strategy',
  'Placement',
  'Percentage',
  'Product Targeting Expression',
  'Audience ID',
  'Shopper Cohort Percentage',
  'Shopper Cohort Type',
  'Sites',
  'Off-Amazon ad serving',
  ...NAMES,
] as const;

const SB_HEADER = [
  'Product',
  'Entity',
  'Operation',
  'Campaign ID',
  'Portfolio ID',
  'Ad Group ID',
  'Ad ID',
  'Keyword ID',
  'Product Targeting ID',
  'Campaign Name',
  'Ad Group Name',
  'Ad Name',
  'Start Date',
  'End Date',
  'State',
  'Brand Entity ID',
  'Budget Type',
  'Budget',
  'Bid Optimization',
  'Product Location',
  'Bid',
  'Placement',
  'Percentage',
  'Keyword Text',
  'Match Type',
  'Native Language Keyword',
  'Native Language Locale',
  'Product Targeting Expression',
  ...NAMES,
] as const;

const SB_LEGACY_HEADER = [
  'Product',
  'Entity',
  'Operation',
  'Campaign ID',
  'Draft Campaign ID',
  'Portfolio ID',
  'Ad Group ID',
  'Keyword ID',
  'Product Targeting ID',
  'Campaign Name',
  'Start Date',
  'End Date',
  'State',
  'Budget Type',
  'Budget',
  'Bid Optimization',
  'Bid Multiplier',
  'Bid',
  'Keyword Text',
  'Match Type',
  'Product Targeting Expression',
  ...NAMES,
] as const;

const HEADERS: Record<string, readonly string[]> = {
  [SP_SHEET]: SP_HEADER,
  [SB_SHEET]: SB_HEADER,
  [SB_LEGACY_SHEET]: SB_LEGACY_HEADER,
};

const NUMERIC = new Set(['Bid']);

/** Lowest and highest bid Amazon accepts, in each account currency, for Sponsored Products then Sponsored Brands. */
const BIDS: Record<string, readonly [number, number, number, number]> = {
  USD: [0.02, 1000, 0.1, 49],
  CAD: [0.02, 1000, 0.1, 49],
  MXN: [0.1, 20000, 0.1, 20000],
  BRL: [0.07, 3700, 0.53, 200],
  GBP: [0.02, 1000, 0.1, 31],
  EUR: [0.02, 1000, 0.1, 39],
  SEK: [0.18, 9300, 0.9, 500],
  PLN: [0.04, 2000, 0.2, 200],
  TRY: [0.05, 2500, 0.2, 200],
  AED: [0.24, 184, 0.4, 184],
  SAR: [0.1, 3670, 0.4, 184],
  EGP: [0.15, 5.5, 0.7, 400],
  INR: [1, 5000, 1, 500],
  JPY: [2, 100000, 10, 7760],
  AUD: [0.02, 1410, 0.1, 70],
  SGD: [0.02, 1100, 0.14, 100],
  ZAR: [1, 7000, 0.7, 350],
};

/** Why Amazon would refuse this text as a keyword, or null when it is fine. */
export function amazonKeywordProblem(
  text: string,
  use: 'keyword' | 'negativeExact' | 'negativePhrase',
): string | null {
  if (text.length > 80) return `Amazon allows 80 characters in a keyword. This has ${text.length}.`;
  const count = words(text).length;
  const limit = use === 'negativePhrase' ? 4 : 10;
  if (count > limit)
    return `Amazon allows ${limit} words in ${use === 'negativePhrase' ? 'a negative phrase' : 'a keyword'}. This has ${count}.`;
  const odd = /[^\p{L}\p{M}\p{N}\s\-&+[\]'".]/u.exec(text)?.[0];
  if (odd) return `Amazon doesn't accept "${odd}" in keywords.`;
  if ((text.match(/"/g)?.length ?? 0) % 2 === 1) return 'Amazon needs quote marks in pairs.';
  if (/(?:^|\s)[-+.]|[-+.](?:\s|$)/.test(text))
    return 'Amazon needs hyphens, plus signs and full stops inside a word.';
  return null;
}

type Cells = Partial<Record<(typeof SP_HEADER)[number], string>>;

const NEEDS_FILE =
  "Import this account's bulk file first. Amazon only accepts its own IDs, and search term reports don't include them.";

export const amazonExporter: Exporter = {
  platform: 'amazon',
  target: 'Amazon Ads bulk operations',
  needsStructure: true,
  build(input: ExportInput): ExportResult {
    const { structure, currency } = input;
    const sheets = new Map<string, Cells[]>();
    const undoSheets = new Map<string, Cells[]>();
    const rows: UploadRow[] = [];
    const withheld: Withheld[] = [];
    const written = new Set<string>();
    let needsFreshFile = 0;
    let noOldBid = 0;
    const put = (map: Map<string, Cells[]>, sheet: string, cells: Cells): void => {
      const list = map.get(sheet);
      if (list) list.push(cells);
      else map.set(sheet, [cells]);
    };

    for (const { id, action } of input.changes) {
      const hold = (reason: string): void => void withheld.push({ id, reason });
      if (!structure) {
        hold(NEEDS_FILE);
        continue;
      }
      const locate = (campaign: string, adGroup: string): Entity | string => {
        const found =
          adGroup === '' ? structure.campaign(campaign) : structure.adGroup(campaign, adGroup);
        if (found === 'ambiguous')
          return `Two live campaigns or ad groups share the name "${adGroup || campaign}", so the right one can't be picked.`;
        if (!found)
          return `"${adGroup || campaign}" is not in the imported bulk file. Import a newer one.`;
        if (found.state === 'archived') return `"${adGroup || campaign}" is archived.`;
        return found;
      };
      const sheetFor = (e: Entity): string =>
        /brand/i.test(e.adProduct)
          ? /multi|^sb /i.test(e.source)
            ? SB_SHEET
            : SB_LEGACY_SHEET
          : SP_SHEET;
      const negative = (
        text: string,
        match: 'exact' | 'phrase',
        campaign: string,
        adGroup: string,
        why: string,
      ): boolean => {
        const place = locate(campaign, adGroup);
        if (typeof place === 'string') {
          hold(place);
          return false;
        }
        const brands = /brand/i.test(place.adProduct);
        if (brands && adGroup === '') {
          hold(
            'Sponsored Brands has no campaign-level negatives. Block this in the ad group instead.',
          );
          return false;
        }
        const asin = isAsin(text);
        if (!asin) {
          const problem = amazonKeywordProblem(
            text,
            match === 'exact' ? 'negativeExact' : 'negativePhrase',
          );
          if (problem) {
            hold(problem);
            return false;
          }
        }
        if (structure.negative(campaign, adGroup, text, match)) {
          hold(`Already blocked in "${adGroup || campaign}".`);
          return false;
        }
        const key = `${place.campaignId}|${adGroup === '' ? '' : place.adGroupId}|${text}|${match}`;
        if (written.has(key)) return true;
        written.add(key);
        const base = asin ? 'egative product targeting' : 'egative keyword';
        put(sheets, sheetFor(place), {
          Product: brands ? 'Sponsored Brands' : 'Sponsored Products',
          Entity: adGroup === '' ? `Campaign n${base}` : `N${base}`,
          Operation: 'Create',
          'Campaign ID': place.campaignId,
          ...(adGroup === '' ? {} : { 'Ad Group ID': place.adGroupId }),
          State: 'enabled',
          'Campaign Name (Informational only)': campaign,
          'Ad Group Name (Informational only)': adGroup,
          ...(asin
            ? { 'Product Targeting Expression': `asin="${text.toUpperCase()}"` }
            : {
                'Keyword Text': text,
                'Match Type': match === 'exact' ? 'negativeExact' : 'negativePhrase',
              }),
        });
        needsFreshFile++;
        rows.push({
          id,
          what: why,
          where: adGroup === '' ? campaign : `${campaign} / ${adGroup}`,
          from: null,
          to: null,
          created: { kind: 'negative', campaign, adGroup, text, match },
        });
        return true;
      };

      if (action.type === 'negative') {
        for (const p of action.places) {
          negative(
            action.text,
            action.match,
            p.campaign,
            p.adGroup,
            `Block "${action.text}" as negative ${action.match}`,
          );
        }
      } else if (action.type === 'keyword') {
        if (action.campaign === '' || action.adGroup === '') {
          hold('Choose the campaign and ad group for the new keyword.');
          continue;
        }
        const place = locate(action.campaign, action.adGroup);
        if (typeof place === 'string') {
          hold(place);
          continue;
        }
        const campaign = structure.campaign(action.campaign);
        if (campaign && campaign !== 'ambiguous' && campaign.automatic) {
          hold(
            `"${action.campaign}" is an automatic campaign, and Amazon doesn't allow keywords in those.`,
          );
          continue;
        }
        const problem =
          amazonKeywordProblem(action.text, 'keyword') ??
          bidProblem(action.bidMicros, currency, place.adProduct);
        if (problem) {
          hold(problem);
          continue;
        }
        if (structure.target(action.campaign, action.adGroup, action.text, 'exact')) {
          hold(`"${action.text}" is already an exact keyword in "${action.adGroup}".`);
          continue;
        }
        const brands = /brand/i.test(place.adProduct);
        put(sheets, sheetFor(place), {
          Product: brands ? 'Sponsored Brands' : 'Sponsored Products',
          Entity: 'Keyword',
          Operation: 'Create',
          'Campaign ID': place.campaignId,
          'Ad Group ID': place.adGroupId,
          State: 'enabled',
          'Campaign Name (Informational only)': action.campaign,
          'Ad Group Name (Informational only)': action.adGroup,
          Bid: toDecimal(money(action.bidMicros, currency)),
          'Keyword Text': action.text,
          'Match Type': 'exact',
        });
        needsFreshFile++;
        rows.push({
          id,
          what: `Add "${action.text}" as an exact keyword`,
          where: `${action.campaign} / ${action.adGroup}`,
          from: null,
          to: action.bidMicros,
          created: {
            kind: 'keyword',
            campaign: action.campaign,
            adGroup: action.adGroup,
            text: action.text,
            match: 'exact',
          },
        });
        if (action.blockSource) {
          for (const s of action.sources) {
            if (s.campaign === action.campaign && s.adGroup === action.adGroup) continue;
            negative(
              action.text,
              'exact',
              s.campaign,
              s.adGroup,
              `Block "${action.text}" where it was found`,
            );
          }
        }
      } else {
        const entity = structure.target(
          action.campaign,
          action.adGroup,
          action.target,
          action.matchType,
        );
        if (!entity) {
          hold(`"${action.target}" is not in the imported bulk file. Import a newer one.`);
          continue;
        }
        const problem = bidProblem(action.toMicros, currency, entity.adProduct);
        if (problem) {
          hold(problem);
          continue;
        }
        if (written.has(entity.id)) {
          hold(`Another change in this file already sets the bid for "${action.target}".`);
          continue;
        }
        written.add(entity.id);
        const cells = (bid: number): Cells => ({
          Product: /brand/i.test(entity.adProduct) ? 'Sponsored Brands' : 'Sponsored Products',
          Entity: entity.kind === 'keyword' ? 'Keyword' : 'Product targeting',
          Operation: 'Update',
          'Campaign ID': entity.campaignId,
          'Ad Group ID': entity.adGroupId,
          [entity.kind === 'keyword' ? 'Keyword ID' : 'Product Targeting ID']: entity.id,
          State: entity.state || 'enabled',
          'Campaign Name (Informational only)': action.campaign,
          'Ad Group Name (Informational only)': action.adGroup,
          Bid: toDecimal(money(bid, currency)),
        });
        put(sheets, sheetFor(entity), cells(action.toMicros));
        if (entity.bidMicros !== null) put(undoSheets, sheetFor(entity), cells(entity.bidMicros));
        else noOldBid++;
        rows.push({
          id,
          what: `Change bid for "${action.target}"`,
          where: `${action.campaign} / ${action.adGroup}`,
          from: entity.bidMicros,
          to: action.toMicros,
        });
      }
    }

    const notes: string[] = [];
    if (noOldBid > 0) notes.push(missingBidNote(noOldBid));
    if (needsFreshFile > 0) {
      notes.push(
        'Amazon gives new negatives and keywords their IDs after the upload. To undo those, download a new bulk file afterwards and import it here.',
      );
    }
    return {
      files: file(sheets, `${input.baseName}.xlsx`),
      undo: file(undoSheets, `${input.baseName}-undo.xlsx`),
      rows,
      withheld,
      manual: [],
      notes,
    };
  },
};

function bidProblem(micros: number, currency: string, adProduct: string): string | null {
  const limits = BIDS[currency];
  if (!limits) return null;
  const [low, high] = /brand/i.test(adProduct) ? [limits[2], limits[3]] : [limits[0], limits[1]];
  const bid = micros / 1e6;
  if (bid < low || bid > high)
    return `Amazon accepts bids from ${low} to ${high} ${currency} here. This one is ${bid.toFixed(2)}.`;
  return null;
}

function file(sheets: ReadonlyMap<string, Cells[]>, name: string): ExportFile[] {
  if (sheets.size === 0) return [];
  const data = [...sheets].map(([sheet, rows]) => {
    const header = HEADERS[sheet] ?? SP_HEADER;
    return {
      name: sheet,
      rows: [
        header,
        ...rows.map((r) =>
          header.map((h) => {
            const value = r[h as keyof Cells];
            if (value === undefined) return null;
            return NUMERIC.has(h) ? { number: value } : value;
          }),
        ),
      ],
    };
  });
  return [
    {
      name,
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      bytes: writeXlsx(data),
    },
  ];
}

/** Builds rows that archive what an earlier export created, once a fresh bulk file shows the new IDs. */
export function undoAmazonCreates(input: UndoInput): ExportResult {
  const sheets = new Map<string, Cells[]>();
  const rows: UploadRow[] = [];
  const withheld: Withheld[] = [];
  const archive = (id: string, entity: Entity | null, label: string): void => {
    if (!entity || entity.state === 'archived') {
      withheld.push({
        id,
        reason: `${label} is not in the newest bulk file, so there is nothing to undo.`,
      });
      return;
    }
    const target = entity.kind === 'negativeTarget';
    const base = target ? 'egative product targeting' : 'egative keyword';
    const sheet = /brand/i.test(entity.adProduct)
      ? /multi|^sb /i.test(entity.source)
        ? SB_SHEET
        : SB_LEGACY_SHEET
      : SP_SHEET;
    const list = sheets.get(sheet) ?? [];
    list.push({
      Product: /brand/i.test(entity.adProduct) ? 'Sponsored Brands' : 'Sponsored Products',
      Entity:
        entity.kind === 'keyword'
          ? 'Keyword'
          : entity.adGroupId === ''
            ? `Campaign n${base}`
            : `N${base}`,
      Operation: 'Archive',
      'Campaign ID': entity.campaignId,
      ...(entity.adGroupId === '' ? {} : { 'Ad Group ID': entity.adGroupId }),
      [target ? 'Product Targeting ID' : 'Keyword ID']: entity.id,
    });
    sheets.set(sheet, list);
    rows.push({
      id,
      what: `Remove ${label}`,
      where: entity.adGroup === '' ? entity.campaign : `${entity.campaign} / ${entity.adGroup}`,
      from: null,
      to: null,
    });
  };
  for (const c of input.created) {
    if (!input.structure) withheld.push({ id: c.id, reason: NEEDS_FILE });
    else if (c.kind === 'negative')
      archive(
        c.id,
        input.structure.negative(c.campaign, c.adGroup, c.text, c.match),
        `negative "${c.text}"`,
      );
    else
      archive(
        c.id,
        input.structure.target(c.campaign, c.adGroup, c.text, 'exact'),
        `keyword "${c.text}"`,
      );
  }
  return {
    files: file(sheets, `${input.baseName}.xlsx`),
    undo: [],
    rows,
    withheld,
    manual: [],
    notes: [
      'Archiving is permanent in Amazon. To bring something back, it has to be created again.',
    ],
  };
}
