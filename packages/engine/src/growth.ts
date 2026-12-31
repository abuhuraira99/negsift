import { settingsFor } from './evidence.ts';
import type { CostRow, Numbers, ProductRow } from './extras.ts';
import { mayCost, verdictOn } from './checks.ts';
import type { Verdict } from './checks.ts';
import type { ClientSettings } from './types.ts';

// Why did ACOS change?

export interface Cause {
  /** Price of a click, orders from 100 clicks, or money in an order. */
  readonly id: 'click' | 'rate' | 'value';
  readonly was: number;
  readonly now: number;
  /** How far it moved ACOS, in shares of one. The three add up to the whole change. */
  readonly points: number;
  /** False when a move this size could be chance. */
  readonly sure: boolean;
}
export interface Change {
  readonly before: Numbers;
  readonly after: Numbers;
  readonly acosBefore: number;
  readonly acosAfter: number;
  /** Largest effect first. */
  readonly causes: readonly Cause[];
  /** Money each campaign spent beyond what it would have at the old ACOS. Negative where it got better. */
  readonly campaigns: readonly { readonly campaign: string; readonly extraMicros: number }[];
}

/**
 * ACOS is the price of a click divided by orders per click and money per order, so a change splits into
 * exactly those three. The logarithmic mean keeps the parts adding up to the whole.
 */
export function explainChange(
  campaigns: readonly {
    readonly campaign: string;
    readonly before: Numbers;
    readonly after: Numbers;
  }[],
): Change | null {
  const total = (pick: 'before' | 'after'): Numbers =>
    campaigns.reduce(
      (sum, c) => ({
        clicks: sum.clicks + c[pick].clicks,
        costMicros: sum.costMicros + c[pick].costMicros,
        ordersMilli: sum.ordersMilli + c[pick].ordersMilli,
        salesMicros: sum.salesMicros + c[pick].salesMicros,
      }),
      { clicks: 0, costMicros: 0, ordersMilli: 0, salesMicros: 0 },
    );
  const before = total('before');
  const after = total('after');
  if ([before, after].some((n) => n.salesMicros <= 0 || n.ordersMilli <= 0 || n.costMicros <= 0))
    return null;
  const acosOf = (n: Numbers): number => n.costMicros / n.salesMicros;
  const a = acosOf(before);
  const b = acosOf(after);
  const mean = Math.abs(b - a) < 1e-9 ? a : (b - a) / Math.log(b / a);
  const click = (n: Numbers): number => n.costMicros / n.clicks;
  const rate = (n: Numbers): number => n.ordersMilli / 1000 / n.clicks;
  const value = (n: Numbers): number => (n.salesMicros / n.ordersMilli) * 1000;
  const pooled = (before.ordersMilli + after.ordersMilli) / 1000 / (before.clicks + after.clicks);
  const z =
    (rate(after) - rate(before)) / Math.sqrt(pooled * (1 / before.clicks + 1 / after.clicks));
  const enough = Math.min(before.ordersMilli, after.ordersMilli) >= 30_000;
  const causes: Cause[] = [
    {
      id: 'click' as const,
      was: click(before),
      now: click(after),
      points: mean * Math.log(click(after) / click(before)),
      sure: true,
    },
    {
      id: 'rate' as const,
      was: rate(before),
      now: rate(after),
      points: -mean * Math.log(rate(after) / rate(before)),
      sure: Math.abs(z) >= 2,
    },
    {
      id: 'value' as const,
      was: value(before),
      now: value(after),
      points: -mean * Math.log(value(after) / value(before)),
      sure: enough && Math.abs(value(after) / value(before) - 1) > 0.05,
    },
  ].sort((x, y) => Math.abs(y.points) - Math.abs(x.points));
  return {
    before,
    after,
    acosBefore: a,
    acosAfter: b,
    causes,
    campaigns: campaigns
      .map((c) => ({
        campaign: c.campaign,
        extraMicros: Math.round(c.after.costMicros - a * c.after.salesMicros),
      }))
      .filter((c) => c.extraMicros !== 0)
      .sort((x, y) => Math.abs(y.extraMicros) - Math.abs(x.extraMicros)),
  };
}

// The scorecard: one step a week for each campaign

export type Step = 'raise' | 'hold' | 'lower' | 'stop' | 'wait';
export interface Score {
  readonly step: Step;
  /** What an order costs, as a share of what it may cost. Null without orders. */
  readonly ratio: number | null;
}
/** Fewest orders before more money is suggested. */
const ORDERS_TO_RAISE = 10;

export function scoreCampaign(
  campaign: string,
  n: Numbers,
  whole: Numbers,
  settings: ClientSettings,
): Score {
  const own = settingsFor(settings, [campaign]);
  const verdict = verdictOn(n, whole, own);
  const allowed = n.ordersMilli > 0 ? mayCost(own, (n.salesMicros / n.ordersMilli) * 1000) : null;
  const ratio = allowed ? n.costMicros / (n.ordersMilli / 1000) / allowed : null;
  if (verdict === 'loses') return { step: ratio === null || ratio >= 2 ? 'stop' : 'lower', ratio };
  if (verdict === 'unclear') return { step: 'wait', ratio };
  // People who type the brand name are a fixed number. More money doesn't make more of them.
  const brand =
    /\bbrand(?:ed)?\b/i.test(campaign) ||
    settings.brandTerms.some((b) => campaign.toLowerCase().includes(b.toLowerCase()));
  return {
    step:
      !brand && ratio !== null && ratio <= 0.8 && n.ordersMilli >= ORDERS_TO_RAISE * 1000
        ? 'raise'
        : 'hold',
    ratio,
  };
}

// Is the month's budget on course?

export interface Pace {
  readonly spentMicros: number;
  readonly budgetMicros: number;
  /** Where the month ends if every remaining day costs as much as the last ones did. */
  readonly endMicros: number;
  readonly daysLeft: number;
  /** What each remaining day may cost to end on the budget. */
  readonly perDayMicros: number;
  readonly state: 'over' | 'under' | 'fine';
}
export function pace(
  spentMicros: number,
  budgetMicros: number,
  recentPerDayMicros: number,
  daysLeft: number,
): Pace {
  const end = spentMicros + recentPerDayMicros * daysLeft;
  return {
    spentMicros,
    budgetMicros,
    endMicros: Math.round(end),
    daysLeft,
    perDayMicros:
      daysLeft > 0 ? Math.max(0, Math.round((budgetMicros - spentMicros) / daysLeft)) : 0,
    state: end > budgetMicros * 1.05 ? 'over' : end < budgetMicros * 0.9 ? 'under' : 'fine',
  };
}

// What a product leaves after its ads

export interface ProductProfit extends Numbers {
  readonly product: string;
  /** Sales minus goods, fees and ads. */
  readonly leftMicros: number;
  /** ACOS at which nothing is left. */
  readonly breakEven: number;
  readonly acos: number | null;
  readonly verdict: Verdict;
  /** Meets the client's target and still loses money. */
  readonly hidden: boolean;
}
export interface Profit {
  readonly products: readonly ProductProfit[];
  /** Advertised, but not in the cost list. */
  readonly unknown: readonly string[];
  readonly feesKnown: boolean;
}

/** Counts one unit for each order, because the report has orders and not units. */
export function productProfit(
  ads: readonly ProductRow[],
  costs: readonly CostRow[],
  settings: ClientSettings,
): Profit {
  const key = (text: string): string => text.trim().toUpperCase();
  const known = new Map(costs.map((c) => [key(c.product), c]));
  const products: ProductProfit[] = [];
  const unknown: string[] = [];
  let feesKnown = true;
  const whole = ads.reduce(
    (s, r) => ({
      clicks: s.clicks + r.clicks,
      costMicros: s.costMicros + r.costMicros,
      ordersMilli: s.ordersMilli + r.ordersMilli,
      salesMicros: s.salesMicros + r.salesMicros,
    }),
    { clicks: 0, costMicros: 0, ordersMilli: 0, salesMicros: 0 },
  );
  for (const [product, rows] of Map.groupBy(ads, (r) => key(r.product))) {
    const cost = known.get(product);
    if (!cost) {
      unknown.push(product);
      continue;
    }
    if (cost.feesMicros === null) feesKnown = false;
    const n = rows.reduce(
      (s, r) => ({
        clicks: s.clicks + r.clicks,
        costMicros: s.costMicros + r.costMicros,
        ordersMilli: s.ordersMilli + r.ordersMilli,
        salesMicros: s.salesMicros + r.salesMicros,
      }),
      { clicks: 0, costMicros: 0, ordersMilli: 0, salesMicros: 0 },
    );
    const price =
      n.ordersMilli > 0 ? (n.salesMicros / n.ordersMilli) * 1000 : (cost.priceMicros ?? 0);
    const unit = cost.costMicros + (cost.feesMicros ?? 0);
    const breakEven = price > 0 ? Math.max(0, 1 - unit / price) : 0;
    const acos = n.salesMicros > 0 ? n.costMicros / n.salesMicros : null;
    const own: ClientSettings = {
      ...settings,
      goal: { kind: 'acos', target: Math.max(0.001, breakEven) },
      campaignTargets: [],
    };
    const verdict = verdictOn(n, whole, own);
    const target =
      settings.goal.kind === 'acos'
        ? settings.goal.target
        : settings.goal.kind === 'roas'
          ? 1 / settings.goal.target
          : null;
    products.push({
      product,
      ...n,
      leftMicros: Math.round(n.salesMicros - (n.ordersMilli / 1000) * unit - n.costMicros),
      breakEven,
      acos,
      verdict,
      hidden: verdict === 'loses' && acos !== null && target !== null && acos <= target,
    });
  }
  return {
    products: products.sort((a, b) => a.leftMicros - b.leftMicros),
    unknown,
    feesKnown,
  };
}
