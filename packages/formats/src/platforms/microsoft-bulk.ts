import { money, toDecimal } from '@negsift/engine';
import { writeCsv } from '../csv.ts';
import type { ExportInput, ExportResult, Exporter, UploadRow, Withheld } from '../export.ts';
import { formulaProblem } from '../safe.ts';

/** Microsoft Advertising bulk file, schema 6.0. Rules and sources are in docs/formats/microsoft.md, section B. */

const HEADER = [
  'Type',
  'Status',
  'Id',
  'Parent Id',
  'Account ID',
  'Campaign',
  'Ad Group',
  'Client Id',
  'Keyword',
  'Match Type',
  'Bid',
  'Name',
] as const;
type Line = Partial<Record<(typeof HEADER)[number], string>>;

const VERSION: Line = { Type: 'Format Version', Name: '6.0' };

/** Highest and lowest bids Microsoft documents. Other currencies are left for Microsoft to check. */
const LOWEST: Record<string, number> = { USD: 0.05, EUR: 0.05, GBP: 0.05, CAD: 0.05, AUD: 0.01 };

export function microsoftKeywordProblem(text: string, negative: boolean): string | null {
  if (text.length > 100)
    return `Microsoft allows 100 characters in a keyword. This has ${text.length}.`;
  if (negative) {
    // Microsoft swaps these for spaces without saying so, which would block something else.
    const odd = /[,./;[\]=\-\\<>?:"|+_~!@#$%^&*(){}`]|'(?![st]\b)/i.exec(text)?.[0];
    if (odd)
      return `Microsoft doesn't accept "${odd}" in negative keywords and would change the text.`;
  }
  return formulaProblem(text);
}

export const microsoftExporter: Exporter = {
  platform: 'microsoft',
  target: 'Microsoft Advertising, Tools, Bulk actions, Bulk uploads',
  needsStructure: false,
  build(input: ExportInput): ExportResult {
    const { structure, currency } = input;
    const lines: Line[] = [];
    const undo: Line[] = [];
    const rows: UploadRow[] = [];
    const withheld: Withheld[] = [];
    const written = new Set<string>();
    const amount = (micros: number): string => toDecimal(money(micros, currency));
    const accountId = structure?.entities.find((e) => e.source !== '')?.source ?? '';
    let created = 0;

    for (const { id, action } of input.changes) {
      const hold = (reason: string): void => void withheld.push({ id, reason });
      const ids = (campaign: string, adGroup: string): { parent: string } | string => {
        const found =
          adGroup === '' ? structure?.campaign(campaign) : structure?.adGroup(campaign, adGroup);
        if (found === 'ambiguous')
          return `Two live campaigns or ad groups share the name "${adGroup || campaign}".`;
        // Without a bulk download the names are enough: Microsoft matches on them.
        return { parent: (adGroup === '' ? found?.campaignId : found?.adGroupId) ?? '' };
      };
      const negative = (
        text: string,
        match: 'exact' | 'phrase',
        campaign: string,
        adGroup: string,
        what: string,
      ): void => {
        const problem =
          microsoftKeywordProblem(text, true) ??
          formulaProblem(campaign) ??
          formulaProblem(adGroup);
        const place = ids(campaign, adGroup);
        if (problem || typeof place === 'string') {
          hold(problem ?? (place as string));
          return;
        }
        if (structure?.negative(campaign, adGroup, text, match)) {
          hold(`Already blocked in "${adGroup || campaign}".`);
          return;
        }
        const key = [campaign, adGroup, text, match].join('\n');
        if (!written.has(key)) {
          written.add(key);
          created++;
          lines.push({
            Type: adGroup === '' ? 'Campaign Negative Keyword' : 'Ad Group Negative Keyword',
            Status: 'Active',
            'Parent Id': place.parent,
            Campaign: campaign,
            'Ad Group': adGroup,
            'Client Id': id.slice(0, 100),
            Keyword: text,
            'Match Type': match === 'exact' ? 'Exact' : 'Phrase',
          });
        }
        rows.push({
          id,
          what,
          where: adGroup === '' ? campaign : `${campaign} / ${adGroup}`,
          from: null,
          to: null,
        });
      };
      const bidProblem = (micros: number): string | null => {
        const low = LOWEST[currency];
        if (low === undefined || (micros >= low * 1e6 && micros <= 1_000_000_000)) return null;
        return `Microsoft accepts bids from ${low} to 1000 ${currency}. This one is ${amount(micros)}.`;
      };

      if (action.type === 'negative') {
        for (const p of action.places)
          negative(
            action.text,
            action.match,
            p.campaign,
            p.adGroup,
            `Block "${action.text}" as negative ${action.match}`,
          );
      } else if (action.type === 'keyword') {
        if (action.campaign === '' || action.adGroup === '') {
          hold('Choose the campaign and ad group for the new keyword.');
          continue;
        }
        const place = ids(action.campaign, action.adGroup);
        const problem =
          microsoftKeywordProblem(action.text, false) ??
          bidProblem(action.bidMicros) ??
          formulaProblem(action.campaign) ??
          formulaProblem(action.adGroup) ??
          (typeof place === 'string' ? place : null) ??
          (structure?.target(action.campaign, action.adGroup, action.text, 'exact')
            ? `"${action.text}" is already an exact keyword in "${action.adGroup}".`
            : null);
        if (problem || typeof place === 'string') {
          hold(problem ?? '');
          continue;
        }
        created++;
        lines.push({
          Type: 'Keyword',
          Status: 'Active',
          'Parent Id': place.parent,
          Campaign: action.campaign,
          'Ad Group': action.adGroup,
          'Client Id': id.slice(0, 100),
          Keyword: action.text,
          'Match Type': 'Exact',
          Bid: amount(action.bidMicros),
        });
        rows.push({
          id,
          what: `Add "${action.text}" as an exact keyword`,
          where: `${action.campaign} / ${action.adGroup}`,
          from: null,
          to: action.bidMicros,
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
        const entity =
          structure?.target(action.campaign, action.adGroup, action.target, action.matchType) ??
          null;
        if (!entity || entity.id === '') {
          hold(
            "Import a bulk download from Microsoft first. A bid can only be changed with the keyword's ID.",
          );
          continue;
        }
        const problem = bidProblem(action.toMicros);
        if (problem || written.has(entity.id)) {
          hold(
            problem ?? `Another change in this file already sets the bid for "${action.target}".`,
          );
          continue;
        }
        written.add(entity.id);
        const line = (bid: string): Line => ({
          Type: 'Keyword',
          Id: entity.id,
          'Parent Id': entity.adGroupId,
          'Client Id': id.slice(0, 100),
          Bid: bid,
        });
        lines.push(line(amount(action.toMicros)));
        undo.push(line(entity.bidMicros === null ? 'delete_value' : amount(entity.bidMicros)));
        rows.push({
          id,
          what: `Change bid for "${entity.text}"`,
          where: `${entity.campaign} / ${entity.adGroup}`,
          from: entity.bidMicros,
          to: action.toMicros,
        });
      }
    }
    const notes = [
      "Bulk uploads in Microsoft's web page are only open to customers who have a Microsoft account manager. Other accounts can use Import from file, which asks you to match the columns.",
    ];
    if (created > 0) {
      notes.push(
        'Microsoft gives new negatives and keywords their IDs after the upload. To undo those, download a new bulk file afterwards and import it here.',
      );
    }
    if (accountId === '')
      notes.push(
        'The Account ID column is empty because no bulk download was imported. Fill it in before a web upload.',
      );
    return {
      files: bulkFile(lines, `${input.baseName}.csv`, accountId),
      undo: bulkFile(undo, `${input.baseName}-undo.csv`, accountId),
      rows,
      withheld,
      notes,
      manual: [],
    };
  },
};

function bulkFile(lines: readonly Line[], name: string, accountId: string): ExportResult['files'] {
  if (lines.length === 0) return [];
  for (const line of lines) {
    // A delete row with no ID removes every negative in the campaign. It must never leave this function.
    if (line.Status === 'Deleted' && !line.Id)
      throw new Error('Refusing to write a delete row without an ID');
  }
  const body = [VERSION, ...lines.map((l) => ({ ...l, 'Account ID': accountId }))].map((l: Line) =>
    HEADER.map((h) => l[h] ?? ''),
  );
  return [
    {
      name,
      type: 'text/csv',
      bytes: new TextEncoder().encode(writeCsv([[...HEADER], ...body], { bom: true })),
    },
  ];
}

/** Deletes what an earlier export created, once a fresh bulk download shows the new IDs. */
export function undoMicrosoftCreates(input: ExportInput): ExportResult {
  const lines: Line[] = [];
  const rows: UploadRow[] = [];
  const withheld: Withheld[] = [];
  const { structure } = input;
  const remove = (
    id: string,
    campaign: string,
    adGroup: string,
    text: string,
    kind: 'negative' | 'keyword',
    match: 'exact' | 'phrase',
  ): void => {
    const entity =
      kind === 'negative'
        ? structure?.negative(campaign, adGroup, text, match)
        : structure?.target(campaign, adGroup, text, 'exact');
    if (!entity || entity.id === '' || entity.state === 'archived') {
      withheld.push({
        id,
        reason: `"${text}" is not in the newest bulk download, so there is nothing to undo.`,
      });
      return;
    }
    lines.push({
      Type:
        kind === 'keyword'
          ? 'Keyword'
          : adGroup === ''
            ? 'Campaign Negative Keyword'
            : 'Ad Group Negative Keyword',
      Status: 'Deleted',
      Id: entity.id,
      'Parent Id': adGroup === '' ? entity.campaignId : entity.adGroupId,
      'Client Id': id.slice(0, 100),
    });
    rows.push({
      id,
      what: `Remove "${text}"`,
      where: adGroup === '' ? campaign : `${campaign} / ${adGroup}`,
      from: null,
      to: null,
    });
  };
  for (const { id, action } of input.changes) {
    if (action.type === 'negative')
      for (const p of action.places)
        remove(id, p.campaign, p.adGroup, action.text, 'negative', action.match);
    if (action.type === 'keyword') {
      remove(id, action.campaign, action.adGroup, action.text, 'keyword', 'exact');
      if (action.blockSource)
        for (const s of action.sources)
          remove(id, s.campaign, s.adGroup, action.text, 'negative', 'exact');
    }
  }
  const accountId = structure?.entities.find((e) => e.source !== '')?.source ?? '';
  return {
    files: bulkFile(lines, `${input.baseName}.csv`, accountId),
    undo: [],
    rows,
    withheld,
    notes: [
      "A deleted keyword or negative can't be restored in Microsoft. It has to be added again.",
    ],
    manual: [],
  };
}
