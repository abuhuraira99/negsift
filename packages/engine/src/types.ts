import type { Day } from './dates.ts';

export const PLATFORMS = ['amazon', 'walmart', 'google', 'microsoft'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_NAMES: Record<Platform, string> = {
  amazon: 'Amazon Ads',
  walmart: 'Walmart Connect',
  google: 'Google Ads',
  microsoft: 'Microsoft Advertising',
};

/** How a target was matched to the search. 'auto' covers automatic targeting, dynamic and keywordless ads. */
export type MatchType = 'exact' | 'phrase' | 'broad' | 'auto' | 'product' | 'unknown';

/** One line of a search term report after import, in the shape shared by every platform. */
export interface Fact {
  readonly platform: Platform;
  /** The ad account the line belongs to. Accounts never mix, so currencies never mix. */
  readonly account: string;
  readonly currency: string;
  readonly adProduct: string;
  /** The day, or the first day of the period when the report has one line per period. */
  readonly day: Day;
  /** Days the line covers: 1 in a daily report, more in a summary. */
  readonly days: number;
  readonly campaign: string;
  readonly adGroup: string;
  readonly target: string;
  readonly matchType: MatchType;
  readonly term: string;
  readonly impressions: number;
  readonly clicks: number;
  readonly costMicros: number;
  /** Orders or conversions in thousandths, because Google and Microsoft report fractions. */
  readonly ordersMilli: number;
  readonly salesMicros: number;
}

export interface Totals {
  impressions: number;
  clicks: number;
  costMicros: number;
  ordersMilli: number;
  salesMicros: number;
}

export type Goal =
  | { readonly kind: 'acos'; readonly target: number }
  | { readonly kind: 'roas'; readonly target: number }
  | { readonly kind: 'cpa'; readonly targetMicros: number; readonly currency: string };

export interface ClientSettings {
  readonly goal: Goal;
  /** Profit before ads as a share of the sale price. Null when the client hasn't shared it. */
  readonly margin: number | null;
  /**
   * Other targets for campaigns whose name contains a text, in the goal's own unit: a share for ACOS,
   * a multiple for ROAS, micros for cost per order. The first match counts.
   */
  readonly campaignTargets: readonly { readonly contains: string; readonly target: number }[];
  readonly brandTerms: readonly string[];
  readonly protectedTerms: readonly string[];
  /** How sure the tool must be before it suggests blocking a search. */
  readonly blockConfidence: number;
  /** How sure it must be before it suggests a bid change or a promotion. */
  readonly changeConfidence: number;
  readonly maxBidCut: number;
  readonly maxBidRaise: number;
  /** Fewest clicks before a search can be blocked, whatever the statistics say. */
  readonly minClicksToBlock: number;
  /** Clicks this recent may still turn into orders, so they don't count as failures yet. */
  readonly settlingDays: number;
  /** Budget for a calendar month, by ad account ID, or 'meta'. */
  readonly budgets?: Readonly<Record<string, number>> | undefined;
}

export const DEFAULT_SETTINGS: ClientSettings = {
  goal: { kind: 'acos', target: 0.3 },
  margin: null,
  campaignTargets: [],
  brandTerms: [],
  protectedTerms: [],
  blockConfidence: 0.9,
  changeConfidence: 0.85,
  maxBidCut: 0.3,
  maxBidRaise: 0.15,
  minClicksToBlock: 8,
  settlingDays: 3,
};

/** Where a search spent money: the campaign, ad group and the targets that let it in. */
export interface Place {
  readonly campaign: string;
  readonly adGroup: string;
  readonly adProduct: string;
  readonly targets: readonly { readonly text: string; readonly matchType: MatchType }[];
  readonly totals: Totals;
}

export type SuggestionKind = 'block' | 'block_phrase' | 'promote' | 'bid' | 'compete';

/** The numbers behind a suggestion. Everything a reviewer can open is in here. */
export interface Evidence {
  readonly from: Day;
  readonly to: Day;
  readonly totals: Totals;
  /** Clicks old enough to judge. */
  readonly settledClicks: number;
  /** Orders per click the tool expected before seeing this search. */
  readonly expectedRate: number;
  /** Where the expectation came from. */
  readonly expectedFrom: 'ad group' | 'account' | 'default';
  readonly expectedOrders: number;
  /** Orders per click needed to reach the limit at the current click cost. */
  readonly neededRate: number;
  readonly orderValueMicros: number | null;
  /** The limit used: the client's break-even or target. Twice the target stands in for a break-even nobody gave. */
  readonly limit: 'break-even' | 'target' | 'twice-target';
  readonly allowedCostPerOrderMicros: number;
  /** Probability that the statement in the reason is true. */
  readonly confidence: number;
  /** 90% range for the true orders per click. */
  readonly rateLow: number;
  readonly rateHigh: number;
  /** Spend of this keyword on searches that are blocked, or suggested for blocking, and so not counted here. */
  readonly leftOutMicros?: number;
}

export type Action =
  | {
      readonly type: 'negative';
      readonly match: 'exact' | 'phrase';
      readonly text: string;
      readonly places: readonly {
        readonly campaign: string;
        readonly adGroup: string;
        readonly adProduct: string;
      }[];
    }
  | {
      readonly type: 'keyword';
      readonly text: string;
      readonly campaign: string;
      readonly adGroup: string;
      readonly adProduct: string;
      readonly bidMicros: number;
      /** Also block the search where it was found, so the new keyword takes over. */
      readonly blockSource: boolean;
      readonly sources: readonly {
        readonly campaign: string;
        readonly adGroup: string;
        readonly adProduct: string;
      }[];
    }
  | {
      readonly type: 'bid';
      readonly campaign: string;
      readonly adGroup: string;
      readonly adProduct: string;
      readonly target: string;
      readonly matchType: MatchType;
      /** Null when no current bid was imported. The change is then based on the average click cost. */
      readonly fromMicros: number | null;
      readonly toMicros: number;
    };

export interface Suggestion {
  /** Stays the same between runs, so a decision made last week still applies. */
  readonly key: string;
  readonly kind: SuggestionKind;
  readonly platform: Platform;
  readonly account: string;
  readonly currency: string;
  /** What the reviewer sees first: the search, the word pattern or the keyword. */
  readonly subject: string;
  readonly reason: string;
  /** Money this suggestion is about, over the evidence period. */
  readonly stakeMicros: number;
  /** Money a week this decision moves. What the review queue is ordered by. */
  readonly weeklyMicros: number;
  readonly evidence: Evidence;
  readonly places: readonly Place[];
  readonly action: Action;
  /** Searches behind a word pattern, largest spend first. */
  readonly members?: readonly { readonly term: string; readonly totals: Totals }[];
  /** Key of a wider suggestion that already covers this one. */
  readonly coveredBy?: string;
  /** Name of the client rule that raised it when the statistics alone were not sure. */
  readonly rule?: string;
  /** Name of the client rule that marked it ready for one-step approval. */
  readonly readyBy?: string;
}

/** A search that costs money without enough evidence to act. */
export interface WatchItem {
  readonly platform: Platform;
  readonly account: string;
  readonly currency: string;
  readonly term: string;
  readonly totals: Totals;
  readonly confidence: number;
  /** Further clicks with no order that would settle it. Null when more clicks alone won't. */
  readonly clicksToDecide: number | null;
  readonly places: readonly Place[];
}

export interface ProtectedItem {
  readonly platform: Platform;
  readonly account: string;
  readonly currency: string;
  readonly term: string;
  readonly kind: 'brand' | 'protected';
  readonly entry: string;
  readonly totals: Totals;
}

export interface DriftAlert {
  readonly platform: Platform;
  readonly account: string;
  readonly currency: string;
  readonly campaign: string;
  readonly week: Day;
  readonly beforeMicros: number;
  readonly afterMicros: number;
  readonly clicksChange: number;
  readonly clickCostChange: number;
  readonly score: number;
  readonly reason: string;
  /** The keyword or target behind most of the change. */
  readonly driver: { readonly target: string; readonly changeMicros: number } | null;
  readonly weeks: readonly {
    readonly week: Day;
    readonly costMicros: number;
    readonly clicks: number;
  }[];
}

export interface AccountSummary {
  readonly platform: Platform;
  readonly account: string;
  readonly currency: string;
  readonly from: Day;
  readonly to: Day;
  readonly totals: Totals;
  /** Spend on searches with no order at all in the period. Includes searches still too new to judge. */
  readonly noOrderMicros: number;
  /** The part of that spend the tool is confident is waste. */
  readonly wasteMicros: number;
  readonly brandMicros: number;
  /** Spend the platform reports without naming the search. Counted in totals, never judged. */
  readonly unnamedMicros: number;
  readonly conversionRate: number;
  /** Estimated share of searches that will never sell. */
  readonly deadShare: number;
  /** Prior weight in clicks: how alike this account's selling searches are. */
  readonly priorWeight: number;
  readonly terms: number;
  /** False when the account has too few orders to judge anything, often a tracking problem. */
  readonly judgeable: boolean;
}

/** One search that shows in several campaigns, whether or not the evidence picks a winner. */
export interface Overlap {
  readonly platform: Platform;
  readonly account: string;
  readonly currency: string;
  readonly term: string;
  readonly totals: Totals;
  readonly campaigns: readonly { readonly campaign: string; readonly totals: Totals }[];
  /** 'handled' when negatives already leave it one campaign or none. */
  readonly outcome: 'suggested' | 'unclear' | 'protected' | 'handled';
}

/** What the account already contains, from a bulk file or an earlier export. */
export interface Known {
  readonly exactKeywords?: ReadonlySet<string>;
  /** Existing negatives. An empty ad group means the whole campaign. */
  readonly negatives?: readonly {
    readonly campaign: string;
    readonly adGroup: string;
    readonly text: string;
    readonly match: 'exact' | 'phrase';
  }[];
  /** Current bids by bidKey(). */
  readonly bids?: ReadonlyMap<string, number>;
  /** Bids changed so recently that most of the evidence is from before the change, by bidKey(). */
  readonly restingBids?: ReadonlySet<string>;
}

export interface AnalysisResult {
  readonly engineVersion: string;
  readonly accounts: readonly AccountSummary[];
  readonly suggestions: readonly Suggestion[];
  readonly watch: readonly WatchItem[];
  readonly protectedItems: readonly ProtectedItem[];
  readonly drift: readonly DriftAlert[];
  readonly overlaps: readonly Overlap[];
}
