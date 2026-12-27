import type { MatchType } from '@negsift/engine';
import { ANY_PRODUCT } from '../spec.ts';
import type { FormatSpec } from '../spec.ts';

/** Column names, values and sources are in docs/formats/google.md. */

/** Google writes [exact] and "phrase" keywords with marks around them in some tables. */
export function googleTarget(raw: string): string {
  const text = raw.trim();
  return /^\[(.+)\]$/.exec(text)?.[1] ?? /^"(.+)"$/.exec(text)?.[1] ?? text;
}

/**
 * The report's match type says how the search relates to the keyword, not which kind of keyword it is.
 * It is only a first guess here. A keyword list from the same account replaces it.
 */
export function googleMatchType(raw: string, target: string): MatchType {
  const text = target.trim();
  if (/^\[.+\]$/.test(text)) return 'exact';
  if (/^".+"$/.test(text)) return 'phrase';
  const value = raw.trim().toLowerCase();
  if (/^(?:ai max|performance max|dynamic)/.test(value)) return 'auto';
  if (text === '') return 'unknown';
  if (/^(?:exact|genau)/.test(value)) return 'exact';
  if (/^(?:phrase|passende wortgruppe)/.test(value)) return 'phrase';
  if (/^(?:broad|weitgehend)/.test(value)) return 'broad';
  return 'unknown';
}

export const GOOGLE_FORMATS: readonly FormatSpec[] = [
  {
    id: 'google-search-terms',
    platform: 'google',
    name: 'Search terms report',
    adProduct: ANY_PRODUCT,
    columns: {
      day: ['Day', 'Date', 'Tag'],
      week: ['Week', 'Woche'],
      term: ['Search term', 'Search terms', 'Suchbegriff'],
      campaign: ['Campaign', 'Kampagne'],
      campaignId: ['Campaign ID'],
      adGroup: ['Ad group', 'Anzeigengruppe'],
      adGroupId: ['Ad group ID'],
      target: ['Keyword', 'Search keyword', 'Keyword für Suchnetzwerk'],
      targetId: ['Keyword ID'],
      matchType: [
        'Match type',
        'Search terms match type',
        'Search term match type',
        'Keyword-Option',
        'Übereinstimmungstyp',
      ],
      impressions: ['Impr.', 'Impressions', 'Impressionen'],
      clicks: ['Clicks', 'Klicks'],
      cost: ['Cost', 'Kosten'],
      orders: ['Conversions', 'Conv.', 'All conv.'],
      sales: [
        'Conv. value',
        'Conversion value',
        'Total conv. value',
        'All conv. value',
        'Conv.-Wert',
        'Conversion-Wert',
      ],
      currency: ['Currency code', 'Currency', 'Währungscode', 'Währung'],
      account: ['Account', 'Account name', 'Konto', 'Kontoname'],
      adProduct: ['Campaign type', 'Kampagnentyp'],
      status: ['Added/Excluded', 'Hinzugefügt/Ausgeschlossen'],
    },
    telltale: [
      'Added/Excluded',
      'Impr.',
      'Conv. value',
      'All conv. value',
      'Avg. CPC',
      'Currency code',
    ],
    never: ['Search query', 'Delivered match type', 'Customer search term'],
    confirmed: 'third party',
    matchType: googleMatchType,
    cleanTarget: googleTarget,
    dateOrder: 'mdy',
    isSummary: (cells) =>
      /^\s*(?:total|gesamt|summe):/i.test(cells.find((c) => c.trim() !== '') ?? ''),
    advice: {
      target:
        'Add the "Keyword" column in Google Ads to see which keyword let each search in. It is off by default.',
      sales: 'Add "Conv. value" in Google Ads. Without it, only a cost-per-order goal can be used.',
    },
    caution: (header) =>
      headerIs(header('sales'), 'all conv. value') && headerIs(header('orders'), 'conversions')
        ? 'The value column counts all conversions but the orders column doesn\'t. Export "Conv. value" so the two match.'
        : null,
  },
];

const headerIs = (header: string, name: string): boolean =>
  header.trim().toLowerCase().startsWith(name);
