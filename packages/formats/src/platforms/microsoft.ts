import type { MatchType } from '@negsift/engine';
import { ANY_PRODUCT } from '../spec.ts';
import type { FormatSpec } from '../spec.ts';

/** Column names, values and sources are in docs/formats/microsoft.md. */

export function microsoftMatchType(raw: string, target: string): MatchType {
  const value = raw.trim().toLowerCase();
  if (value.startsWith('exact')) return 'exact';
  if (value.startsWith('phrase')) return 'phrase';
  if (value.startsWith('broad')) return 'broad';
  if (/^(?:aioptimized|ai max|dynamic|predictive)/.test(value)) return 'auto';
  return target.trim() === '' ? 'auto' : 'unknown';
}

const shared = {
  platform: 'microsoft',
  adProduct: ANY_PRODUCT,
  matchType: microsoftMatchType,
  dateOrder: 'mdy',
} as const;

export const MICROSOFT_FORMATS: readonly FormatSpec[] = [
  {
    ...shared,
    id: 'microsoft-search-terms',
    name: 'Search term report',
    columns: {
      day: ['Gregorian date', 'Day', 'Date'],
      week: ['Week'],
      term: ['Search term', 'Search query', 'Search terms'],
      campaign: ['Campaign', 'Campaign name'],
      campaignId: ['Campaign ID'],
      adGroup: ['Ad group', 'Ad group name'],
      adGroupId: ['Ad group ID'],
      target: ['Keyword'],
      targetId: ['Keyword ID'],
      matchType: ['Bid match type', 'Match type', 'Delivered match type'],
      impressions: ['Impressions', 'Impr.'],
      clicks: ['Clicks'],
      cost: ['Spend', 'Cost'],
      orders: ['Conversions', 'Conv.', 'All conversions'],
      sales: ['Revenue', 'Conv. value', 'All revenue'],
      currency: ['Currency', 'Currency code'],
      account: ['Account', 'Account name'],
      adProduct: ['Campaign type'],
    },
    telltale: [
      'Delivered match type',
      'Bid match type',
      'Revenue',
      'Search query',
      'Account number',
      'Return on ad spend (ROAS)',
    ],
    never: ['SearchQuery', 'Customer search term'],
    confirmed: 'not confirmed',
    note: "Microsoft describes these columns but doesn't publish the exact header row of the download. Look over the columns before importing.",
    advice: {
      targetId: 'Add "Keyword ID" to this report. Microsoft needs it to change a bid.',
    },
  },
  {
    ...shared,
    id: 'microsoft-api',
    name: 'Search query performance report (API layout)',
    columns: {
      day: ['TimePeriod'],
      term: ['SearchQuery'],
      campaign: ['CampaignName'],
      campaignId: ['CampaignId'],
      adGroup: ['AdGroupName'],
      adGroupId: ['AdGroupId'],
      target: ['Keyword'],
      targetId: ['KeywordId'],
      matchType: ['BidMatchType', 'DeliveredMatchType'],
      impressions: ['Impressions'],
      clicks: ['Clicks'],
      cost: ['Spend'],
      // "Conversions" has returned 0 in these files since 2022. Reading it would mark every search as waste.
      orders: ['ConversionsQualified', 'AllConversionsQualified', 'Conversions'],
      sales: ['Revenue', 'AllRevenue'],
      currency: ['CurrencyCode'],
      account: ['AccountName'],
      adProduct: ['CampaignType'],
    },
    telltale: [
      'SearchQuery',
      'BidMatchType',
      'DeliveredMatchType',
      'ConversionsQualified',
      'AdGroupName',
    ],
    confirmed: 'platform',
    caution: (header) =>
      header('orders').trim().toLowerCase() === 'conversions'
        ? 'The "Conversions" column in this file type is always 0. Export "ConversionsQualified" instead.'
        : null,
  },
];
