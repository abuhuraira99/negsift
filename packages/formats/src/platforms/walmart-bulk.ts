import { money, toDecimal } from '@negsift/engine';
import { missingBidNote } from '../export.ts';
import type {
  ExportInput,
  ExportResult,
  UndoInput,
  Exporter,
  ManualList,
  UploadRow,
  Withheld,
} from '../export.ts';
import { writeXlsx } from '../xlsx-write.ts';

/** Walmart bulk operations file. Rules and sources are in docs/formats/walmart.md, section B. */

const HEADER = [
  'Record Type',
  'Operation',
  'Campaign Id',
  'Ad Group Id',
  'Campaign Name',
  'Ad Group Name',
  'Start Date',
  'End Date',
  'Campaign Targeting Type',
  'Total Budget',
  'Daily Budget',
  'Bid',
  'Suggested Bid',
  'Item Id',
  'Item Name',
  'Keyword',
  'Keyword Id',
  'Match Type',
  'Status',
  'Placement Inclusion Type',
  'Placement Bid Multiplier Type',
  'Placement Bid Multiplier',
  'Platform Bid Multiplier Type',
  'Platform Bid Multiplier',
] as const;
type Line = Partial<Record<(typeof HEADER)[number], string>>;

const NEEDS_FILE =
  "Import this account's bulk operations file first. Walmart only accepts its own IDs, and reports don't always include them.";
/** Walmart takes 100 negatives at a time and 500 per ad group. */
const PASTE_LIMIT = 100;

export function walmartKeywordProblem(text: string): string | null {
  if (text.length > 80)
    return `Walmart allows 80 characters in a keyword. This has ${text.length}.`;
  if (!/[\p{L}\p{N}]/u.test(text)) return 'Walmart refuses keywords made only of symbols.';
  if (text.includes('*')) return 'Walmart advises against asterisks in keywords.';
  return null;
}

export const walmartExporter: Exporter = {
  platform: 'walmart',
  target: 'Walmart Ad Center, Bulk operations',
  needsStructure: true,
  build(input: ExportInput): ExportResult {
    const { structure, currency } = input;
    const lines: Line[] = [];
    const undo: Line[] = [];
    const rows: UploadRow[] = [];
    const withheld: Withheld[] = [];
    const lists = new Map<string, ManualList>();
    const written = new Set<string>();
    let noOldBid = 0;
    const amount = (micros: number): string => toDecimal(money(micros, currency));
    const bidProblem = (micros: number): string | null =>
      micros >= 300_000 && micros <= 99_990_000
        ? null
        : `Walmart accepts keyword bids from 0.30 to 99.99. This one is ${amount(micros)}.`;

    for (const { id, action } of input.changes) {
      const hold = (reason: string): void => void withheld.push({ id, reason });
      const negative = (
        text: string,
        match: 'exact' | 'phrase',
        campaign: string,
        adGroup: string,
      ): void => {
        const problem =
          adGroup === ''
            ? 'Walmart only has negatives inside ad groups. Choose the ad groups to block this in.'
            : walmartKeywordProblem(text);
        if (problem) {
          hold(problem);
          return;
        }
        let page = 1;
        let key = `${campaign}|${adGroup}|${match}|${page}`;
        while ((lists.get(key)?.lines.length ?? 0) >= PASTE_LIMIT)
          key = `${campaign}|${adGroup}|${match}|${++page}`;
        const list = lists.get(key) ?? {
          title: `${adGroup}: negative ${match} keywords${page > 1 ? `, part ${page}` : ''}`,
          how: `Walmart has no upload file for negatives. In Ad Center, open "${campaign}", then "${adGroup}", then Negative keywords, choose ${match} and paste these lines.`,
          lines: [],
          ids: [],
        };
        if (list.lines.includes(text)) return;
        lists.set(key, { ...list, lines: [...list.lines, text], ids: [...list.ids, id] });
      };

      if (action.type === 'negative') {
        for (const p of action.places) negative(action.text, action.match, p.campaign, p.adGroup);
        continue;
      }
      if (!structure) {
        hold(NEEDS_FILE);
        continue;
      }
      if (action.type === 'keyword') {
        if (action.campaign === '' || action.adGroup === '') {
          hold('Choose the campaign and ad group for the new keyword.');
          continue;
        }
        const group = structure.adGroup(action.campaign, action.adGroup);
        const campaign = structure.campaign(action.campaign);
        if (!group || group === 'ambiguous') {
          hold(
            group === 'ambiguous'
              ? `Two live ad groups share the name "${action.adGroup}".`
              : `"${action.adGroup}" is not in the imported bulk file. Import a newer one.`,
          );
          continue;
        }
        const problem =
          walmartKeywordProblem(action.text) ??
          bidProblem(action.bidMicros) ??
          (campaign && campaign !== 'ambiguous' && campaign.automatic
            ? `"${action.campaign}" is an automatic campaign, and Walmart doesn't allow keywords in those.`
            : null) ??
          (structure.target(action.campaign, action.adGroup, action.text, 'exact')
            ? `"${action.text}" is already an exact keyword in "${action.adGroup}".`
            : null);
        if (problem) {
          hold(problem);
          continue;
        }
        lines.push({
          'Record Type': 'Keyword',
          Operation: 'Create',
          'Campaign Id': group.campaignId,
          'Ad Group Id': group.adGroupId,
          'Campaign Name': action.campaign,
          'Ad Group Name': action.adGroup,
          Bid: amount(action.bidMicros),
          Keyword: action.text,
          'Match Type': 'Exact',
          Status: 'Enabled',
        });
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
            negative(action.text, 'exact', s.campaign, s.adGroup);
          }
        }
        continue;
      }
      const entity = structure.target(
        action.campaign,
        action.adGroup,
        action.target,
        action.matchType,
      );
      if (!entity || entity.id === '') {
        hold(`"${action.target}" is not in the imported bulk file. Import a newer one.`);
        continue;
      }
      const problem = bidProblem(action.toMicros);
      if (problem || written.has(entity.id)) {
        hold(problem ?? `Another change in this file already sets the bid for "${action.target}".`);
        continue;
      }
      written.add(entity.id);
      const line = (micros: number): Line => ({
        'Record Type': 'Keyword',
        Operation: 'Update',
        'Campaign Id': entity.campaignId,
        'Ad Group Id': entity.adGroupId,
        'Campaign Name': entity.campaign,
        'Ad Group Name': entity.adGroup,
        Bid: amount(micros),
        Keyword: entity.text,
        'Keyword Id': entity.id,
        'Match Type':
          { exact: 'Exact', phrase: 'Phrase', broad: 'Broad' }[entity.matchType as 'exact'] ?? '',
        // The upload sets the status too, so the current one is repeated.
        Status: entity.state === 'enabled' ? 'Enabled' : 'Disabled',
      });
      lines.push(line(action.toMicros));
      if (entity.bidMicros !== null) undo.push(line(entity.bidMicros));
      else noOldBid++;
      rows.push({
        id,
        what: `Change bid for "${entity.text}"`,
        where: `${entity.campaign} / ${entity.adGroup}`,
        from: entity.bidMicros,
        to: action.toMicros,
      });
    }
    const notes: string[] = [];
    if (noOldBid > 0) notes.push(missingBidNote(noOldBid));
    if (lines.some((l) => l.Operation === 'Create')) {
      notes.push(
        "Walmart can't delete a keyword from a file. To undo a new one, download a fresh bulk file, import it here, and this tool will write a file that disables it.",
      );
      notes.push(
        'Walmart treats close spellings as the same keyword. If one already exists, its bid may change instead.',
      );
    }
    if (lists.size > 0)
      notes.push(
        'Negatives stop ads on the search page only. Item pages and browse pages can still spend.',
      );
    return {
      files: workbook(lines, `${input.baseName}.xlsx`),
      undo: workbook(undo, `${input.baseName}-undo.xlsx`),
      rows,
      withheld,
      notes,
      manual: [...lists.values()],
    };
  },
};

function workbook(lines: readonly Line[], name: string): ExportResult['files'] {
  if (lines.length === 0) return [];
  const rows = [
    HEADER,
    ...lines.map((l) =>
      HEADER.map((h) => (l[h] === undefined ? null : h === 'Bid' ? { number: l[h] } : l[h])),
    ),
  ];
  return [
    {
      name,
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      bytes: writeXlsx([{ name: 'Bulk operations', rows }]),
    },
  ];
}

/** Disables keywords an earlier export added, once a fresh bulk file shows their IDs. */
export function undoWalmartCreates(input: UndoInput): ExportResult {
  const lines: Line[] = [];
  const rows: UploadRow[] = [];
  const withheld: Withheld[] = [];
  for (const { id, kind, campaign, adGroup, text } of input.created) {
    if (kind === 'keyword') {
      const entity = input.structure?.target(campaign, adGroup, text, 'exact');
      if (!entity || entity.id === '') {
        withheld.push({
          id,
          reason: `"${text}" is not in the newest bulk file, so there is nothing to undo.`,
        });
        continue;
      }
      lines.push({
        'Record Type': 'Keyword',
        Operation: 'Update',
        'Campaign Id': entity.campaignId,
        'Ad Group Id': entity.adGroupId,
        'Campaign Name': entity.campaign,
        'Ad Group Name': entity.adGroup,
        Keyword: entity.text,
        'Keyword Id': entity.id,
        'Match Type': 'Exact',
        Status: 'Disabled',
      });
      rows.push({
        id,
        what: `Disable "${entity.text}"`,
        where: `${entity.campaign} / ${entity.adGroup}`,
        from: null,
        to: null,
      });
    }
  }
  return {
    files: workbook(lines, `${input.baseName}.xlsx`),
    undo: [],
    rows,
    withheld,
    notes: [],
    manual: [],
  };
}
