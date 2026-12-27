import type { MatchType } from '@negsift/engine';
import { ANY_PRODUCT } from '../spec.ts';
import type { FormatSpec } from '../spec.ts';

/** Column names and values are documented, with sources, in docs/formats/amazon.md. */

const AUTOMATIC = /^(?:close-match|loose-match|substitutes|complements|\*)$/i;

export function amazonMatchType(raw: string, target: string): MatchType {
  const value = raw.trim().toLowerCase();
  if (value === 'exact' || value === 'phrase' || value === 'broad') return value;
  if (value === 'targeting expression predefined') return 'auto';
  if (value === 'targeting_expression_predefined') return 'auto';
  if (value === 'targeting_expression') return 'product';
  const text = target.trim();
  if (AUTOMATIC.test(text)) return 'auto';
  if (/^(?:asin|category|brand|keyword-group)[\w-]*\s*=/i.test(text)) return 'product';
  return 'unknown';
}

const shared = {
  platform: 'amazon',
  matchType: amazonMatchType,
  dateOrder: 'mdy',
} as const;

const legacyColumns = (days: 7 | 14): FormatSpec['columns'] => ({
  day: ['Date', '日期'],
  startDay: ['Start Date'],
  endDay: ['End Date'],
  term: ['Customer Search Term', 'Search term', '客户搜索词'],
  campaign: ['Campaign Name', '广告活动名称'],
  adGroup: ['Ad Group Name', '广告组名称'],
  target: ['Targeting', '投放'],
  matchType: ['Match Type', '匹配类型'],
  impressions: ['Impressions', '展示量'],
  clicks: ['Clicks', '点击量'],
  cost: ['Spend', '花费'],
  orders: [`${days} Day Total Orders (#)`, 'Purchases', `${days}天总订单数(#)`],
  sales: [`${days} Day Total Sales`, 'Sales', `${days}天总销售额`],
  currency: ['Currency'],
});

const BULK_COLUMNS: FormatSpec['columns'] = {
  term: ['Customer search term', 'Término de búsqueda de los clientes'],
  campaign: [
    'Campaign name (Informational only)',
    'Campaign name',
    'Nombre de la campaña (Solo informativo)',
  ],
  campaignId: ['Campaign ID'],
  adGroup: [
    'Ad group name (Informational only)',
    'Ad group name',
    'Nombre del grupo de anuncios (Solo informativo)',
  ],
  adGroupId: ['Ad group ID'],
  target: ['Keyword text'],
  targetExpression: ['Product targeting expression'],
  targetId: ['Keyword ID'],
  matchType: ['Match type', 'Tipo de coincidencia'],
  impressions: ['Impressions', 'Impresiones'],
  clicks: ['Clicks', 'Clics'],
  cost: ['Spend', 'Inversión'],
  orders: ['Orders', 'Pedidos'],
  sales: ['Sales', 'Ventas'],
  adProduct: ['Product'],
};

export const AMAZON_FORMATS: readonly FormatSpec[] = [
  {
    ...shared,
    id: 'amazon-unified',
    name: 'Unified reporting export',
    adProduct: ANY_PRODUCT,
    columns: {
      day: ['Date'],
      period: ['Date range'],
      term: ['Search term'],
      campaign: ['Campaign name'],
      campaignId: ['Campaign ID'],
      adGroup: ['Ad group name'],
      adGroupId: ['Ad group ID'],
      target: ['Targeting'],
      targetId: ['Target ID'],
      matchType: ['Targeting match type'],
      impressions: ['Impressions'],
      clicks: ['Clicks'],
      cost: ['Total cost'],
      orders: ['Purchases'],
      sales: ['Sales'],
      currency: ['Budget currency'],
      account: ['Advertiser account name'],
      adProduct: ['Ad product'],
    },
    telltale: [
      'Total cost',
      'Budget currency',
      'Purchases',
      'Advertiser account ID',
      'Purchase rate',
    ],
    never: ['Customer search term', 'Account number'],
    confirmed: 'platform',
    advice: {
      target: 'Add "Targeting" to this report in Amazon to see which keyword let each search in.',
      matchType:
        'Add "Targeting match type" to this report in Amazon. Without it, bid changes and new exact keywords can\'t be suggested.',
      adProduct:
        'Add "Ad product" to this report in Amazon to tell Sponsored Products from Sponsored Brands.',
    },
  },
  {
    ...shared,
    id: 'amazon-sp-legacy',
    name: 'Sponsored Products search term report (old pages)',
    adProduct: 'Sponsored Products',
    columns: legacyColumns(7),
    telltale: [
      '7 Day Total Sales',
      '7 Day Total Orders (#)',
      '7 Day Advertised SKU Sales',
      '7天总销售额',
    ],
    never: ['Cost type', 'Viewable Impressions'],
    confirmed: 'third party',
  },
  {
    ...shared,
    id: 'amazon-sp-vendor-legacy',
    name: 'Sponsored Products search term report, vendor (old pages)',
    adProduct: 'Sponsored Products',
    columns: legacyColumns(14),
    telltale: [
      '14 Day Total Sales',
      '14 Day Advertised ASIN Units (#)',
      '14 Day Brand Halo ASIN Units (#)',
    ],
    never: ['Cost type', 'Viewable Impressions', '14 Day Total Sales - (Click)'],
    confirmed: 'third party',
  },
  {
    ...shared,
    id: 'amazon-sb-legacy',
    name: 'Sponsored Brands search term report (old pages)',
    adProduct: 'Sponsored Brands',
    // Orders after a view don't come from the search, so the click columns are preferred.
    columns: {
      ...legacyColumns(14),
      orders: ['14 Day Total Orders (#) - (Click)', '14 Day Total Orders (#)'],
      sales: ['14 Day Total Sales - (Click)', '14 Day Total Sales'],
    },
    telltale: [
      'Cost type',
      'Viewable Impressions',
      '14 Day Total Sales - (Click)',
      '14 Day Total Orders (#) - (Click)',
    ],
    confirmed: 'not confirmed',
    note: 'No original file was available to check this layout. Look over the columns before importing.',
  },
  {
    ...shared,
    id: 'amazon-bulk-terms',
    name: 'Search term sheet in a bulk file',
    adProduct: 'Sponsored Products',
    columns: BULK_COLUMNS,
    telltale: [
      'Product Targeting ID',
      'Keyword ID',
      'Resolved product targeting expression (Informational only)',
      'Campaign state (Informational only)',
    ],
    never: ['Entity', 'Operation'],
    confirmed: 'platform',
    periodInName: /(?:^|[^\d])(20\d{6})-(20\d{6})(?:[^\d]|$)/,
  },
];
