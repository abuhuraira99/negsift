import type { Day } from './dates.ts';

/** Reports beside the search terms. Each has one plain shape, whatever the platform calls its columns. */

export interface Numbers {
  readonly clicks: number;
  readonly costMicros: number;
  readonly ordersMilli: number;
  readonly salesMicros: number;
}

/** An order in the shop itself. Nothing about the customer is read. */
export interface ShopOrder {
  readonly id: string;
  readonly day: Day;
  readonly totalMicros: number;
  /** Goods only, without shipping and tax. Null when the export doesn't split them. */
  readonly goodsMicros: number | null;
  readonly refundedMicros: number;
  readonly cancelled: boolean;
  /** Made at a till or typed in by staff, so no website tag could have seen it. */
  readonly offline: boolean;
  /** The buyer's first order in this export. Null when the export has nothing to tell buyers apart. */
  readonly first?: boolean | null | undefined;
}
export interface Purchase {
  readonly id: string;
  readonly day: Day | null;
  readonly count: number;
  readonly valueMicros: number;
}
export interface ConversionDay {
  readonly day: Day;
  readonly action: string;
  readonly milli: number;
  readonly valueMicros: number;
}
export interface CampaignCost {
  readonly campaign: string;
  readonly type: string;
  readonly costMicros: number;
  readonly ordersMilli: number;
}
export interface PlacementRow extends Numbers {
  readonly campaign: string;
  readonly placement: string;
}
export interface ProductRow extends Numbers {
  readonly campaign: string;
  readonly product: string;
}
export interface PurchasedRow {
  readonly advertised: string;
  readonly purchased: string;
  readonly ordersMilli: number;
  readonly salesMicros: number;
}
export interface ShareRow extends Numbers {
  readonly term: string;
  readonly campaign: string;
  /** Of all the times an ad could have shown for this search, how often this one did. */
  readonly share: number;
  readonly rank: number | null;
}
export interface BudgetRow extends Numbers {
  readonly campaign: string;
  /** Average share of the day the campaign still had budget. */
  readonly inBudget: number;
  readonly missedSalesMicros: number | null;
}

/** One line of a Meta Ads Manager export. */
export interface MetaRow extends Numbers {
  readonly day: Day | null;
  readonly campaign: string;
  readonly ad: string;
  readonly impressions: number;
}
/** What one unit costs the client. */
export interface CostRow {
  readonly product: string;
  readonly costMicros: number;
  readonly feesMicros: number | null;
  readonly priceMicros: number | null;
}

interface Base {
  readonly from: Day | null;
  readonly to: Day | null;
  readonly currency: string | null;
}
export type Extra = Base &
  (
    | { readonly kind: 'orders'; readonly rows: readonly ShopOrder[] }
    | { readonly kind: 'analytics'; readonly rows: readonly Purchase[] }
    | {
        readonly kind: 'conversions';
        /** Counted on the day of the sale, or on the day of the click. */
        readonly countedOn: 'sale' | 'click';
        readonly rows: readonly ConversionDay[];
      }
    | { readonly kind: 'campaigns'; readonly rows: readonly CampaignCost[] }
    | { readonly kind: 'placement'; readonly rows: readonly PlacementRow[] }
    | { readonly kind: 'products'; readonly rows: readonly ProductRow[] }
    | { readonly kind: 'purchased'; readonly rows: readonly PurchasedRow[] }
    | { readonly kind: 'share'; readonly rows: readonly ShareRow[] }
    | { readonly kind: 'budget'; readonly rows: readonly BudgetRow[] }
    | { readonly kind: 'meta'; readonly rows: readonly MetaRow[] }
    | { readonly kind: 'costs'; readonly rows: readonly CostRow[] }
  );
export type ExtraKind = Extra['kind'];
export type ExtraOf<K extends ExtraKind> = Extract<Extra, { kind: K }>;

export const EXTRA_KINDS: readonly ExtraKind[] = [
  'orders',
  'analytics',
  'conversions',
  'campaigns',
  'placement',
  'products',
  'purchased',
  'share',
  'budget',
  'meta',
  'costs',
];
export const EXTRA_NAMES: Record<ExtraKind, string> = {
  orders: 'Shop orders',
  analytics: 'Google Analytics purchases',
  conversions: 'Google Ads conversions by day',
  campaigns: 'Google Ads campaign report',
  placement: 'Amazon placement report',
  products: 'Amazon advertised product report',
  purchased: 'Amazon purchased product report',
  share: 'Amazon search term impression share',
  budget: 'Amazon budget report',
  meta: 'Meta Ads Manager export',
  costs: 'Product costs',
};
const SHOP: ReadonlySet<ExtraKind> = new Set(['orders', 'analytics', 'meta', 'costs']);
/** These describe the whole client. The rest belong to one of the ad accounts. */
export const forShop = (kind: ExtraKind): boolean => SHOP.has(kind);
