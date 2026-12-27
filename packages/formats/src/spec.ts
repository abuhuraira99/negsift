import type { MatchType, Platform } from '@negsift/engine';

/** Everything an import can read from a report, whatever the platform calls it. */
export const FIELDS = [
  'day',
  'week',
  'startDay',
  'endDay',
  'period',
  'term',
  'campaign',
  'campaignId',
  'adGroup',
  'adGroupId',
  'target',
  'targetExpression',
  'targetId',
  'matchType',
  'impressions',
  'clicks',
  'cost',
  'orders',
  'sales',
  'salesOther',
  'currency',
  'account',
  'adProduct',
  'status',
] as const;
export type Field = (typeof FIELDS)[number];

export const FIELD_NAMES: Record<Field, string> = {
  day: 'Date',
  week: 'Week starting',
  startDay: 'Start date',
  endDay: 'End date',
  period: 'Date range',
  term: 'Search term',
  campaign: 'Campaign',
  campaignId: 'Campaign ID',
  adGroup: 'Ad group',
  adGroupId: 'Ad group ID',
  target: 'Keyword or target',
  targetExpression: 'Targeting expression',
  targetId: 'Keyword ID',
  matchType: 'Match type',
  impressions: 'Impressions',
  clicks: 'Clicks',
  cost: 'Cost',
  orders: 'Orders or conversions',
  sales: 'Sales or conversion value',
  salesOther: 'Other sales, added to the first',
  currency: 'Currency',
  account: 'Account',
  adProduct: 'Ad product',
  status: 'Status',
};

/** A report can't be used without these. */
export const REQUIRED: readonly Field[] = ['term', 'campaign', 'clicks', 'cost', 'orders'];

/** The ad product of lines in a file that doesn't say. Such a file may cover any of them. */
export const ANY_PRODUCT = 'All ads';

export type Confirmed = 'platform' | 'third party' | 'not confirmed';

export interface FormatSpec {
  readonly id: string;
  readonly platform: Platform;
  readonly name: string;
  /** Used when the file has no ad product column. */
  readonly adProduct: string;
  /** Column names seen for each field, best first. Compared without case, spacing or trailing marks. */
  readonly columns: Partial<Record<Field, readonly string[]>>;
  /** Columns that only this format has. Each one found raises its score. */
  readonly telltale: readonly string[];
  /** Columns that prove the file is something else. */
  readonly never?: readonly string[];
  /** Where the column names come from. Shown in the import screen when not confirmed. */
  readonly confirmed: Confirmed;
  readonly note?: string;
  /** Reads the platform's own match type wording, with the target text as a hint. */
  readonly matchType: (raw: string, target: string) => MatchType;
  /** Columns worth adding to the export when they are missing, and why. */
  readonly advice?: Partial<Record<Field, string>>;
  /** Removes marks a platform puts around keyword text. */
  readonly cleanTarget?: (raw: string) => string;
  /** A trap in this particular export, judged from the columns in use. */
  readonly caution?: (header: (field: Field) => string) => string | null;
  /** Finds the period in the file name, for exports that show it nowhere else. */
  readonly periodInName?: RegExp;
  /** The date order the platform uses for its home market, when the file can't settle it. */
  readonly dateOrder: 'mdy' | 'dmy' | 'ymd';
  /** Lines the platform adds that are not data, such as totals. */
  readonly isSummary?: (cells: readonly string[]) => boolean;
}

/** One normal form for header text: exports differ in case, spacing, line breaks and stray marks. */
export function headerKey(text: string): string {
  return text
    .replace(/^\ufeff/, '')
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\s\u00a0_]+/g, ' ')
    .replace(/\((?:[$£€₹¥]|[a-z]{0,2}\$|rs\.?|zł|kr)\)/g, '')
    .replace(
      /\((?:usd|cad|aud|gbp|eur|inr|jpy|mxn|brl|sgd|pln|sek|try|aed|sar|egp|zar|nzd|chf|dkk|nok)\)/g,
      '',
    )
    .replace(/isation\b/g, 'ization')
    .replace(/\s+([)\]])/g, '$1')
    .replace(/([([])\s+/g, '$1')
    .replace(/\s*[.:*]+\s*$/, '')
    .trim();
}
