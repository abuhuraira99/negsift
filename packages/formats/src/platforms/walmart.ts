import type { MatchType } from '@negsift/engine';
import type { FormatSpec } from '../spec.ts';

/** Column names, values and sources are in docs/formats/walmart.md. */

export function walmartMatchType(raw: string, target: string): MatchType {
  const value = raw.trim().toLowerCase();
  if (value === 'exact' || value === 'phrase' || value === 'broad') return value;
  return target.trim() === '' || value === 'auto' ? 'auto' : 'unknown';
}

const shared = {
  platform: 'walmart',
  adProduct: 'Sponsored Products',
  confirmed: 'not confirmed',
  matchType: walmartMatchType,
  dateOrder: 'mdy',
  note: "Walmart doesn't publish the header row of this download. Look over the columns before importing.",
} as const;

const columns: FormatSpec['columns'] = {
  day: ['Date', 'Day'],
  startDay: ['Start date'],
  endDay: ['End date'],
  term: ['Searched keyword', 'searchedKeyword', 'Search term'],
  campaign: ['Campaign name', 'campaignName', 'Campaign'],
  campaignId: ['Campaign ID', 'campaignId'],
  adGroup: ['Ad group name', 'adGroupName', 'Ad group'],
  adGroupId: ['Ad group ID', 'adGroupId'],
  target: ['Bidded keyword', 'biddedKeyword'],
  targetId: ['Keyword ID', 'keywordId'],
  matchType: ['Match type', 'matchType'],
  impressions: ['Impressions', 'numAdsShown'],
  clicks: ['Clicks', 'numAdsClicks'],
  cost: ['Ad spend', 'adSpend', 'Spend'],
  orders: ['Orders', 'attributedOrders14days', 'attributedOrders30days', 'attributedOrders3days'],
  sales: [
    'Total attributed sales revenue',
    'Total attributed sales',
    'attributedSales14days',
    'attributedSales30days',
    'attributedSales3days',
  ],
};

export const WALMART_FORMATS: readonly FormatSpec[] = [
  {
    ...shared,
    id: 'walmart-keyword',
    name: 'Keyword performance report',
    columns,
    telltale: [
      'Searched keyword',
      'Bidded keyword',
      'searchedKeyword',
      'biddedKeyword',
      'Total attributed sales revenue',
      'attributedSales14days',
    ],
    never: ['Item ID', 'itemId'],
  },
  {
    ...shared,
    id: 'walmart-item-keyword',
    name: 'Item keyword performance report',
    // This report splits sales in two and has no total, so both parts are read and added.
    columns: {
      ...columns,
      sales: [
        'Advertised item sales',
        'advertisedSkuSales14days',
        'advertisedSkuSales30days',
        'advertisedSkuSales3days',
      ],
      salesOther: [
        'Other item sales',
        'otherSkuSales14days',
        'otherSkuSales30days',
        'otherSkuSales3days',
      ],
    },
    telltale: [
      'Item ID',
      'itemId',
      'Searched keyword',
      'searchedKeyword',
      'Advertised item sales',
      'advertisedSkuSales14days',
    ],
    never: ['Total attributed sales revenue', 'attributedSales14days'],
    caution: () =>
      'The keyword report covers the same manual campaigns. Import one or the other for a period, or their spend is counted twice.',
  },
];
