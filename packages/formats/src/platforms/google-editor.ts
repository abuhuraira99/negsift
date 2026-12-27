import { money, toDecimal, words } from '@negsift/engine';
import { writeCsv } from '../csv.ts';
import type {
  ExportInput,
  ExportResult,
  Exporter,
  ManualList,
  UploadRow,
  Withheld,
} from '../export.ts';
import { formulaProblem } from '../safe.ts';

/** Google Ads Editor import. Rules and sources are in docs/formats/google.md, section B2. */

const HEADER = ['Campaign', 'Ad Group', 'Keyword', 'Criterion Type', 'Max CPC', 'Status'] as const;

export function googleKeywordProblem(text: string): string | null {
  if (text.length > 80) return `Google allows 80 characters in a keyword. This has ${text.length}.`;
  if (words(text).length > 10)
    return `Google allows 10 words in a keyword. This has ${words(text).length}.`;
  const odd = /[,!@%^()={};~`<>?\\|]/.exec(text)?.[0];
  if (odd) return `Google doesn't accept "${odd}" in keywords.`;
  return formulaProblem(text);
}

export const googleExporter: Exporter = {
  platform: 'google',
  target: 'Google Ads Editor, Account, Import, From file',
  needsStructure: false,
  build(input: ExportInput): ExportResult {
    const { structure, currency } = input;
    const lines: string[][] = [];
    const undo: string[][] = [];
    const rows: UploadRow[] = [];
    const withheld: Withheld[] = [];
    const manual = new Map<string, ManualList>();
    const written = new Set<string>();
    const amount = (micros: number): string => toDecimal(money(micros, currency));

    for (const { id, action } of input.changes) {
      const hold = (reason: string): void => void withheld.push({ id, reason });
      const negative = (
        text: string,
        match: 'exact' | 'phrase',
        campaign: string,
        adGroup: string,
        what: string,
      ): void => {
        const problem =
          googleKeywordProblem(text) ?? formulaProblem(campaign) ?? formulaProblem(adGroup);
        if (problem) {
          hold(problem);
          return;
        }
        if (adGroup === '') {
          // Google documents no file value for a campaign negative with a match type.
          const key = `${campaign}|${match}`;
          const list = manual.get(key) ?? {
            title: `${campaign}: negative ${match} keywords`,
            how: 'In Google Ads, open the campaign, go to Keywords, then Negative keywords, and paste these lines.',
            lines: [],
            ids: [],
          };
          manual.set(key, {
            ...list,
            lines: [...list.lines, match === 'exact' ? `[${text}]` : `"${text}"`],
            ids: [...list.ids, id],
          });
          return;
        }
        if (structure?.negative(campaign, adGroup, text, match)) {
          hold(`Already blocked in "${adGroup}".`);
          return;
        }
        const type = match === 'exact' ? 'Negative Exact' : 'Negative Phrase';
        const key = [campaign, adGroup, text, type].join('\n');
        if (!written.has(key)) {
          written.add(key);
          lines.push([campaign, adGroup, text, type, '', 'Enabled']);
          undo.push([campaign, adGroup, text, type, '', 'Removed']);
        }
        rows.push({ id, what, where: `${campaign} / ${adGroup}`, from: null, to: null });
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
        const problem =
          googleKeywordProblem(action.text) ??
          formulaProblem(action.campaign) ??
          formulaProblem(action.adGroup);
        if (problem) {
          hold(problem);
          continue;
        }
        if (structure?.target(action.campaign, action.adGroup, action.text, 'exact')) {
          hold(`"${action.text}" is already an exact keyword in "${action.adGroup}".`);
          continue;
        }
        lines.push([
          action.campaign,
          action.adGroup,
          action.text,
          'Exact',
          amount(action.bidMicros),
          'Enabled',
        ]);
        undo.push([action.campaign, action.adGroup, action.text, 'Exact', '', 'Removed']);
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
        // Editor finds a keyword by its own match type. The search terms report shows the search's instead.
        const entity =
          structure?.target(action.campaign, action.adGroup, action.target, action.matchType) ??
          null;
        if (!entity) {
          hold(
            "Import a keyword list from Google Ads first. The search terms report doesn't show each keyword's own match type, so the wrong keyword could be changed.",
          );
          continue;
        }
        const type = { exact: 'Exact', phrase: 'Phrase', broad: 'Broad' }[
          entity.matchType as 'exact' | 'phrase' | 'broad'
        ];
        const problem =
          formulaProblem(entity.text) ??
          formulaProblem(entity.campaign) ??
          formulaProblem(entity.adGroup);
        if (!type || problem) {
          hold(problem ?? `"${action.target}" is not a keyword with a bid.`);
          continue;
        }
        const key = [entity.campaign, entity.adGroup, entity.text, type].join('\n');
        if (written.has(key)) {
          hold(`Another change in this file already sets the bid for "${action.target}".`);
          continue;
        }
        written.add(key);
        lines.push([
          entity.campaign,
          entity.adGroup,
          entity.text,
          type,
          amount(action.toMicros),
          '',
        ]);
        // [] clears the keyword's own bid, so it goes back to using the ad group's.
        undo.push([
          entity.campaign,
          entity.adGroup,
          entity.text,
          type,
          entity.bidMicros === null ? '[]' : amount(entity.bidMicros),
          '',
        ]);
        rows.push({
          id,
          what: `Change bid for "${entity.text}"`,
          where: `${entity.campaign} / ${entity.adGroup}`,
          from: entity.bidMicros,
          to: action.toMicros,
        });
      }
    }
    const file = (body: string[][], suffix: string): ExportResult['files'] =>
      body.length === 0
        ? []
        : [
            {
              name: `${input.baseName}${suffix}.csv`,
              type: 'text/csv',
              bytes: new TextEncoder().encode(writeCsv([[...HEADER], ...body])),
            },
          ];
    const notes = ['Google Ads Editor shows every change before you post it.'];
    // 'Added' keywords can only be told apart from existing ones with the account's own list.
    if (!structure && rows.some((r) => r.what.startsWith('Add '))) {
      notes.push(
        'No keyword list was imported for this account. If a keyword here already exists, the file changes its bid, and the undo file would remove it. Import the list first to be safe.',
      );
    }
    if (rows.some((r) => r.what.startsWith('Change bid'))) {
      notes.push(
        'Bids only matter in campaigns on Manual CPC. Google sets them itself under automated bidding.',
      );
    }
    return {
      files: file(lines, ''),
      undo: file(undo, '-undo'),
      rows,
      withheld,
      notes,
      manual: [...manual.values()],
    };
  },
};
