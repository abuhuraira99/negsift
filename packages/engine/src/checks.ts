import { addDays, formatDay, spanDays, toEpochDay, weekStart } from './dates.ts';
import type { Day } from './dates.ts';
import type { ExtraOf, Numbers, PlacementRow } from './extras.ts';
import { formatMoney, money } from './money.ts';
import { percent, plural } from './reasons.ts';
import { probBelow } from './stats.ts';
import type { ClientSettings } from './types.ts';

/** One thing a check found, in words a client could read. */
export interface Finding {
  readonly id: string;
  /** 'fault' is wrong, 'look' needs a person, 'good' was checked and holds. */
  readonly level: 'fault' | 'look' | 'good';
  readonly title: string;
  readonly detail: string;
  readonly fix?: string;
  /** Money it is about in the period. Used for the order of the list. */
  readonly micros?: number;
  readonly examples?: readonly string[];
}

const LEVELS = { fault: 0, look: 1, good: 2 } as const;
const inOrder = (list: Finding[]): Finding[] =>
  list.sort((a, b) => LEVELS[a.level] - LEVELS[b.level] || (b.micros ?? 0) - (a.micros ?? 0));
const show = (micros: number, currency: string): string => formatMoney(money(micros, currency));
const round = (n: number): string => (n >= 100 ? String(Math.round(n)) : String(+n.toFixed(1)));

// Is sales tracking right?

export interface TrackingDay {
  readonly day: Day;
  readonly orders: number;
  readonly analytics: number | null;
  readonly ads: number | null;
  readonly meta: number | null;
}
export interface TrackingCheck {
  readonly from: Day;
  readonly to: Day;
  readonly orders: number;
  readonly analytics: number | null;
  readonly ads: number | null;
  readonly meta: number | null;
  readonly days: readonly TrackingDay[];
  readonly findings: readonly Finding[];
}

const PURCHASE = /purchase|order|sale|checkout|transaction|kauf|bestell/i;
const NOT_A_SALE =
  /add.?to.?cart|begin.?checkout|view|sign.?up|lead|subscri|newsletter|call|contact/i;
/** The last day or two of a report are still being filled in by the platform. */
const LAG = 2;

/** Compares the shop's own orders with what the ad account and analytics counted for the same days. */
export function checkTracking(
  shop: ExtraOf<'orders'>,
  analytics: ExtraOf<'analytics'> | null,
  ads: ExtraOf<'conversions'> | null,
  meta: ExtraOf<'meta'> | null = null,
): TrackingCheck | null {
  const real = shop.rows.filter((o) => !o.cancelled && !o.offline);
  const first = real.reduce((a, o) => (o.day < a ? o.day : a), real[0]?.day ?? '');
  const last = real.reduce((a, o) => (o.day > a ? o.day : a), first);
  if (!first) return null;
  // Only days that every file covers can be compared.
  const social = meta?.rows.some((r) => r.day !== null) ? meta : null;
  const from = [first, shop.from, analytics?.from, ads?.from, social?.from]
    .filter((d): d is Day => !!d)
    .reduce((a, b) => (b > a ? b : a));
  const to = [last, shop.to, analytics?.to, ads?.to, social?.to]
    .filter((d): d is Day => !!d)
    .reduce((a, b) => (b < a ? b : a));
  const findings: Finding[] = [];
  if (from > to) {
    return {
      from,
      to,
      orders: 0,
      analytics: null,
      ads: null,
      meta: null,
      days: [],
      findings: [
        {
          id: 'no-overlap',
          level: 'look',
          title: "The files don't cover the same days",
          detail: 'Export all of them for the same period and drop them in again.',
        },
      ],
    };
  }
  const inside = (day: Day | null): boolean => day !== null && day >= from && day <= to;
  const orders = real.filter((o) => inside(o.day));
  const dated = analytics?.rows.some((p) => p.day !== null) ?? false;
  const seen = analytics?.rows.filter((p) => !dated || inside(p.day)) ?? [];
  const counted = ads?.rows.filter((c) => inside(c.day)) ?? [];
  const currency = shop.currency ?? 'USD';
  const count = <T>(list: readonly T[], day: (x: T) => Day | null, n: (x: T) => number) => {
    const map = new Map<Day, number>();
    for (const x of list) {
      const d = day(x);
      if (d) map.set(d, (map.get(d) ?? 0) + n(x));
    }
    return map;
  };
  const byOrders = count(
    orders,
    (o) => o.day,
    () => 1,
  );
  const bySeen = count(
    seen,
    (p) => p.day,
    (p) => p.count,
  );
  const byAds = count(
    counted,
    (c) => c.day,
    (c) => c.milli / 1000,
  );
  const claimed = social?.rows.filter((r) => inside(r.day)) ?? [];
  const byMeta = count(
    claimed,
    (r) => r.day,
    (r) => r.ordersMilli / 1000,
  );
  const days: TrackingDay[] = Array.from({ length: spanDays(from, to) }, (_, i) => {
    const day = addDays(from, i);
    return {
      day,
      orders: byOrders.get(day) ?? 0,
      analytics: dated ? (bySeen.get(day) ?? 0) : null,
      ads: ads ? (byAds.get(day) ?? 0) : null,
      meta: social ? (byMeta.get(day) ?? 0) : null,
    };
  });
  const sum = (pick: (d: TrackingDay) => number | null): number =>
    days.reduce((n, d) => n + (pick(d) ?? 0), 0);
  const adsTotal = ads ? sum((d) => d.ads) : null;
  const seenTotal = analytics ? seen.reduce((n, p) => n + p.count, 0) : null;
  const settled = days.filter((d) => d.day <= addDays(to, -LAG));

  if (ads && adsTotal !== null) {
    adCounts(findings, counted, orders.length, adsTotal, settled, currency);
    adValues(findings, counted, orders, currency);
  }
  if (analytics && seenTotal !== null)
    analyticsCounts(findings, seen, orders, seenTotal, dated, settled, currency);
  const metaTotal = social ? sum((d) => d.meta) : null;
  if (metaTotal !== null) metaCounts(findings, metaTotal, adsTotal, orders.length, settled);
  if (ads?.countedOn === 'click') {
    findings.push({
      id: 'by-click',
      level: 'look',
      title: 'Google Ads counted these on the day of the click',
      detail:
        'A sale three days after the click shows on the earlier day, so single days can differ from the shop.',
      fix: 'Add the "Conversions (by conv. time)" column to the export for a closer match.',
    });
  }
  if (!findings.some((f) => f.level === 'fault')) {
    findings.push({
      id: 'holds',
      level: 'good',
      title: 'No fault found in the counts',
      detail: `${plural(orders.length, 'online order')} in the shop were compared with ${[
        adsTotal !== null && `${round(adsTotal)} in Google Ads`,
        metaTotal !== null && `${round(metaTotal)} in Meta`,
        seenTotal !== null && `${round(seenTotal)} in Google Analytics`,
      ]
        .filter(Boolean)
        .join(' and ')}.`,
    });
  }
  return {
    from,
    to,
    orders: orders.length,
    analytics: seenTotal,
    ads: adsTotal,
    meta: metaTotal,
    days,
    findings: inOrder(findings),
  };
}

/** Meta counts a sale after a view as well as after a click, so its number is a claim and not a count. */
function metaCounts(
  findings: Finding[],
  total: number,
  google: number | null,
  orders: number,
  settled: readonly TrackingDay[],
): void {
  if (total > orders * 1.05 && total - orders >= 3) {
    findings.push({
      id: 'meta-more',
      level: 'fault',
      title: 'Meta counts more sales than the shop had',
      detail: `${round(total)} purchases against ${plural(orders, 'online order')}. The pixel and the Conversions API most likely both send every sale, without the same event ID.`,
      fix: 'Send one event ID per order from both. Meta then keeps one of them.',
    });
  } else if (google !== null && total + google > orders * 1.05) {
    findings.push({
      id: 'both-claim',
      level: 'look',
      title: 'Google and Meta claim the same sales',
      detail: `Together they count ${round(total + google)} sales, and the shop had ${orders}. Each counts a buyer who saw both. Adding up their reports makes ads look better than they are.`,
      fix: 'Judge the total by "Shop and ads", which uses the shop\'s own orders.',
    });
  }
  const usual = settled.length > 0 ? total / settled.length : 0;
  const quiet = settled.filter((d) => d.orders > 0 && (d.meta ?? 0) === 0);
  if (quiet.length > 0 && Math.exp(-usual * quiet.length) < 0.001) {
    findings.push({
      id: 'meta-silent',
      level: 'fault',
      title: `Meta recorded no sale on ${plural(quiet.length, 'day')}`,
      detail: `The shop sold on all of them, and Meta usually records ${round(usual)} a day. The first was ${formatDay(quiet[0]?.day ?? '', false)}.`,
      fix: 'Open Events Manager for that day and check the Purchase event.',
    });
  }
}

function adCounts(
  findings: Finding[],
  rows: ExtraOf<'conversions'>['rows'],
  orders: number,
  total: number,
  settled: readonly TrackingDay[],
  currency: string,
): void {
  const actions = [
    ...[...Map.groupBy(rows, (r) => r.action)].map(([name, list]) => ({
      name,
      list,
      total: list.reduce((n, r) => n + r.milli / 1000, 0),
      value: list.reduce((n, r) => n + r.valueMicros, 0),
      days: new Map(list.map((r) => [r.day, r.milli / 1000])),
    })),
  ].sort((a, b) => b.total - a.total);
  const sales = actions.filter((a) => !NOT_A_SALE.test(a.name));

  // Two actions that rise and fall together are the same sales, counted twice.
  for (const [i, a] of sales.entries()) {
    for (const b of sales.slice(i + 1)) {
      if (!PURCHASE.test(a.name) || !PURCHASE.test(b.name) || b.total < 5) continue;
      const both = [...new Set([...a.days.keys(), ...b.days.keys()])].filter(
        (d) => (b.days.get(d) ?? 0) > 0,
      );
      const same = both.filter((d) => {
        const x = a.days.get(d) ?? 0;
        const y = b.days.get(d) ?? 0;
        return Math.abs(x - y) <= Math.max(1, 0.2 * Math.max(x, y));
      }).length;
      if (both.length < 4 || same / both.length < 0.7) continue;
      const start = both.reduce((m, d) => (d < m ? d : m));
      findings.push({
        id: `twice-${i}`,
        level: 'fault',
        title: 'Every sale is counted twice in Google Ads',
        detail: `"${a.name}" and "${b.name}" both count purchases, and since ${formatDay(start, false)} they move together. About ${round(b.total)} sales were counted a second time, worth ${show(b.value, currency)}.`,
        fix: `In Google Ads, open Goals, then Conversions, and set "${b.name}" to secondary. Keep one purchase action as primary.`,
        micros: b.value,
      });
    }
  }
  const others = actions.filter((a) => NOT_A_SALE.test(a.name) && a.total >= 1);
  if (others.length > 0) {
    const n = others.reduce((m, a) => m + a.total, 0);
    findings.push({
      id: 'not-sales',
      level: 'fault',
      title: 'Things that are not sales count as conversions',
      detail: `${others.map((a) => `"${a.name}"`).join(' and ')} added ${round(n)} conversions. Google's automated bidding then pays for those as if they were orders.`,
      fix: 'Set them to secondary. They stay visible under "All conversions".',
    });
  }
  if (total > orders * 1.05 && total - orders >= 3) {
    findings.push({
      id: 'more-than-shop',
      level: 'fault',
      title: 'Google Ads counts more sales than the shop had',
      detail: `${round(total)} conversions against ${plural(orders, 'online order')}. Ads can only bring part of a shop's orders, so this can't be right.`,
      fix: 'Start with the double counting above, if there is any. Then look for a tag that fires again when the thank-you page is reloaded.',
    });
  }
  // Silence on days that normally have several sales.
  const usual = settled.length > 0 ? total / settled.length : 0;
  const quiet: Day[][] = [];
  for (const d of settled) {
    if (d.orders === 0 || (d.ads ?? 0) > 0) continue;
    const run = quiet.at(-1);
    if (run && toEpochDay(d.day) - toEpochDay(run.at(-1) ?? '') === 1) run.push(d.day);
    else quiet.push([d.day]);
  }
  for (const run of quiet) {
    // The chance of no sale in that many days, if nothing was wrong.
    if (Math.exp(-usual * run.length) > 0.01) continue;
    findings.push({
      id: `silent-${run[0]}`,
      level: 'fault',
      title: `No sale was tracked for ${plural(run.length, 'day')}`,
      detail: `From ${formatDay(run[0] ?? '', false)} to ${formatDay(run.at(-1) ?? '', false)} the shop kept selling and Google Ads recorded nothing. It usually records ${round(usual)} a day.`,
      fix: 'Check what changed on the site that day: a new theme, a consent banner or an edited tag. Bids set in those days were based on missing sales.',
    });
  }
}

function adValues(
  findings: Finding[],
  rows: ExtraOf<'conversions'>['rows'],
  orders: ExtraOf<'orders'>['rows'],
  currency: string,
): void {
  const sales = rows.filter((r) => !NOT_A_SALE.test(r.action) && r.milli > 0);
  const n = sales.reduce((m, r) => m + r.milli / 1000, 0);
  const value = sales.reduce((m, r) => m + r.valueMicros, 0);
  if (n < 10 || orders.length < 10) return;
  if (value === 0) {
    findings.push({
      id: 'no-value',
      level: 'fault',
      title: 'Sales arrive without their value',
      detail: `${round(n)} conversions were tracked with a value of zero, so ROAS can't be worked out.`,
      fix: 'Send the order value with the purchase tag.',
    });
    return;
  }
  const average = value / n;
  const same = new Set(sales.map((r) => Math.round(r.valueMicros / (r.milli / 1000) / 10_000)));
  if (same.size === 1 && sales.length >= 8) {
    findings.push({
      id: 'fixed-value',
      level: 'fault',
      title: 'Every sale has the same value',
      detail: `Each conversion is worth exactly ${show(Math.round(average), currency)}. A fixed default value is being sent in place of the order total.`,
      fix: 'Pass the real order total to the tag.',
    });
    return;
  }
  const mean = (pick: (o: (typeof orders)[number]) => number | null): number | null => {
    const list = orders.map(pick).filter((v): v is number => v !== null);
    return list.length === orders.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
  };
  const full = mean((o) => o.totalMicros) ?? 0;
  const goods = mean((o) => o.goodsMicros);
  if (goods && full > goods * 1.04 && Math.abs(average - full) < Math.abs(average - goods) * 0.5) {
    findings.push({
      id: 'tax-in-value',
      level: 'look',
      title: 'Order values include shipping and tax',
      detail: `A tracked sale averages ${show(Math.round(average), currency)}. The goods average ${show(Math.round(goods), currency)}, and the full bill ${show(Math.round(full), currency)}. ROAS looks about ${percent(full / goods - 1)} better than it is.`,
      fix: 'Send the subtotal as the value, or lower the ACOS target to make up for it.',
      micros: Math.round((full - goods) * n),
    });
  } else if (average > full * 1.4 || average < (goods ?? full) * 0.6) {
    findings.push({
      id: 'odd-value',
      level: 'look',
      title: "Tracked values don't match the shop's orders",
      detail: `A tracked sale averages ${show(Math.round(average), currency)}, and an order in the shop ${show(Math.round(full), currency)}. Buyers from ads can differ, so compare a few single orders.`,
    });
  }
}

function analyticsCounts(
  findings: Finding[],
  seen: ExtraOf<'analytics'>['rows'],
  orders: ExtraOf<'orders'>['rows'],
  total: number,
  dated: boolean,
  settled: readonly TrackingDay[],
  currency: string,
): void {
  const key = (id: string): string =>
    id.trim().replace(/^#/, '').replace(/\.0+$/, '').toLowerCase();
  const repeated = seen.filter((p) => p.id !== '' && p.count > 1);
  if (repeated.length > 0) {
    const extra = repeated.reduce((n, p) => n + p.count - 1, 0);
    findings.push({
      id: 'repeats',
      level: 'fault',
      title: `${plural(repeated.length, 'order')} reached Google Analytics more than once`,
      detail: `That is ${round(extra)} purchases too many. A reloaded thank-you page or a second tag does this.`,
      examples: repeated.slice(0, 5).map((p) => p.id),
      fix: 'Send the purchase only once per order number.',
    });
  }
  const blank = seen.filter((p) => p.id === '' || /^\(not set\)$/i.test(p.id));
  if (blank.length > 0) {
    findings.push({
      id: 'no-id',
      level: 'fault',
      title: 'Purchases arrive without an order number',
      detail: `${round(blank.reduce((n, p) => n + p.count, 0))} purchases have none. Google Analytics treats purchases without a number as the same one, so most of them are lost.`,
      fix: 'Send the order number as transaction_id.',
    });
  }
  const known = new Set(seen.map((p) => key(p.id)));
  const shared = orders.filter((o) => known.has(key(o.id)));
  if (shared.length >= Math.min(5, orders.length * 0.2)) {
    const cut = settled.at(-1)?.day ?? '';
    const missing = orders.filter((o) => !known.has(key(o.id)) && o.day <= cut);
    const part = missing.length / Math.max(orders.length, 1);
    if (missing.length >= 3 && part > 0.02) {
      findings.push({
        id: 'missing',
        level: part > 0.2 ? 'fault' : 'look',
        title: `${percent(part)} of online orders never reached Google Analytics`,
        detail: `${missing.length} of ${orders.length}, worth ${show(
          missing.reduce((n, o) => n + o.totalMicros, 0),
          currency,
        )}. Google says gaps of up to 20% are normal, because of ad blockers and refused consent.`,
        examples: missing.slice(0, 5).map((o) => o.id),
        ...(part > 0.2
          ? {
              fix: 'Place a test order and follow it. Look at payment methods that skip the thank-you page.',
            }
          : {}),
        micros: missing.reduce((n, o) => n + o.totalMicros, 0),
      });
    }
  } else if (total < orders.length * 0.8 || total > orders.length * 1.05) {
    findings.push({
      id: 'analytics-gap',
      level: 'look',
      title: "Google Analytics and the shop don't agree",
      detail: `${round(total)} purchases against ${plural(orders.length, 'online order')}. The order numbers in the two files don't match, so single orders can't be compared${dated ? '' : ', and the file has no dates'}.`,
    });
  }
}

// What Amazon's other reports say

export interface AmazonCheck {
  readonly findings: readonly Finding[];
  readonly placements: readonly (PlacementRow & { readonly verdict: Verdict })[];
}
export type Verdict = 'pays' | 'loses' | 'unclear';

const add = (list: readonly Numbers[]): Numbers =>
  list.reduce(
    (a, b) => ({
      clicks: a.clicks + b.clicks,
      costMicros: a.costMicros + b.costMicros,
      ordersMilli: a.ordersMilli + b.ordersMilli,
      salesMicros: a.salesMicros + b.salesMicros,
    }),
    { clicks: 0, costMicros: 0, ordersMilli: 0, salesMicros: 0 },
  );
const acosText = (n: Numbers): string =>
  n.salesMicros > 0 ? `${percent(n.costMicros / n.salesMicros)} ACOS` : 'no sales';

/** What one order may cost, by the client's own target. */
export function mayCost(settings: ClientSettings, orderValue: number): number {
  const { goal } = settings;
  if (goal.kind === 'cpa') return goal.targetMicros;
  return orderValue * (goal.kind === 'acos' ? goal.target : 1 / goal.target);
}

/** Judges a slice of an account against the target, starting from how the whole account sells. */
export function verdictOn(n: Numbers, whole: Numbers, settings: ClientSettings): Verdict {
  if (n.clicks === 0 || whole.clicks === 0 || whole.ordersMilli === 0) return 'unclear';
  const value = n.ordersMilli >= 5000 ? n : whole;
  const allowed = mayCost(settings, (value.salesMicros / value.ordersMilli) * 1000);
  if (allowed <= 0) return 'unclear';
  const needed = n.costMicros / n.clicks / allowed;
  const usual = whole.ordersMilli / 1000 / whole.clicks;
  const WEIGHT = 20;
  const p = probBelow(
    { shape: usual * WEIGHT + n.ordersMilli / 1000, rate: WEIGHT + n.clicks },
    needed,
  );
  return p >= 0.9 ? 'loses' : p <= 0.15 ? 'pays' : 'unclear';
}

const isTop = (p: string): boolean => /top/i.test(p);
const isProduct = (p: string): boolean => /detail|product/i.test(p);
/** Amazon has written these four in several ways over the years. */
export const placementName = (raw: string): string =>
  isTop(raw)
    ? 'Top of search'
    : isProduct(raw)
      ? 'Product pages'
      : /off/i.test(raw)
        ? 'Off Amazon'
        : 'Rest of search';

export function checkAmazon(
  files: {
    readonly placement?: ExtraOf<'placement'> | null;
    readonly products?: ExtraOf<'products'> | null;
    readonly purchased?: ExtraOf<'purchased'> | null;
    readonly share?: ExtraOf<'share'> | null;
    readonly budget?: ExtraOf<'budget'> | null;
  },
  settings: ClientSettings,
  currency: string,
): AmazonCheck {
  const findings: Finding[] = [];
  const cash = (micros: number): string => show(micros, currency);
  const placements: (PlacementRow & { verdict: Verdict })[] = [];

  if (files.placement) {
    const whole = add(files.placement.rows);
    for (const [campaign, list] of Map.groupBy(files.placement.rows, (r) => r.campaign)) {
      const slices = [...Map.groupBy(list, (r) => placementName(r.placement))].map(
        ([placement, rows]) => {
          const n = add(rows);
          return { campaign, placement, ...n, verdict: verdictOn(n, whole, settings) };
        },
      );
      placements.push(...slices);
      const bad = slices.filter((s) => s.verdict === 'loses');
      const good = slices.filter((s) => s.verdict === 'pays');
      for (const b of bad) {
        const best = good.toSorted((x, y) => y.salesMicros - x.salesMicros)[0];
        const goal = settings.goal.kind === 'cpa' ? null : mayCost(settings, 1);
        const acos = b.salesMicros > 0 ? b.costMicros / b.salesMicros : null;
        // The base bid comes down far enough for the weak place, and the boost puts it back for the good one.
        const cut = goal && acos ? Math.min(0.5, Math.max(0.1, 1 - goal / acos)) : 0.3;
        const share = Math.round(cut * 20) * 5;
        const boost = Math.ceil((100 / (100 - share) - 1) * 20) * 5;
        findings.push({
          id: `place-${campaign}-${b.placement}`,
          level: 'fault',
          title: `${b.placement} ${/s$/.test(b.placement) ? 'lose' : 'loses'} money in "${campaign}"`,
          detail: `${cash(b.costMicros)} on ${plural(b.clicks, 'click')} for ${plural(Math.round(b.ordersMilli / 1000), 'order')}, ${acosText(b)}.${best ? ` ${best.placement} does well in the same campaign, at ${acosText(best)}.` : ''}`,
          fix:
            best && best.placement !== 'Off Amazon'
              ? `Lower the bids in this campaign by ${share}% and set a ${boost}% increase for ${best.placement.toLowerCase()}. That keeps the good place where it is and pays less for the rest.`
              : `Lower the bids in this campaign by ${share}%.`,
          micros: b.costMicros,
        });
      }
    }
  }

  if (files.products) {
    const whole = add(files.products.rows);
    const bought = Map.groupBy(files.purchased?.rows ?? [], (r) => r.advertised);
    for (const [product, list] of Map.groupBy(files.products.rows, (r) => r.product)) {
      const n = add(list);
      if (verdictOn(n, whole, settings) !== 'loses') continue;
      const other = (bought.get(product) ?? []).toSorted(
        (a, b) => b.salesMicros - a.salesMicros,
      )[0];
      findings.push({
        id: `product-${product}`,
        level: 'fault',
        title: `Ads for ${product} don't pay`,
        detail: `${cash(n.costMicros)} on ${plural(n.clicks, 'click')} for ${plural(Math.round(n.ordersMilli / 1000), 'order')}, ${acosText(n)}.${other ? ` People who click it often buy ${other.purchased}.` : ''}`,
        fix: other
          ? `Pause ${product} in these ad groups and advertise ${other.purchased} there.`
          : 'Check its price, stock and reviews. Pause it if none of them explains this.',
        micros: n.costMicros,
      });
    }
  }

  if (files.purchased) {
    const advertised = new Set([
      ...(files.products?.rows.map((r) => r.product) ?? []),
      ...files.purchased.rows.map((r) => r.advertised),
    ]);
    for (const [product, list] of Map.groupBy(files.purchased.rows, (r) => r.purchased)) {
      const orders = list.reduce((n, r) => n + r.ordersMilli, 0) / 1000;
      const sales = list.reduce((n, r) => n + r.salesMicros, 0);
      if (advertised.has(product) || orders < 5) continue;
      findings.push({
        id: `halo-${product}`,
        level: 'look',
        title: `${product} sells through other ads and has none of its own`,
        detail: `${plural(Math.round(orders), 'order')} worth ${cash(sales)} came from people who clicked an ad for something else.`,
        fix: 'Try it in a campaign of its own.',
        micros: sales,
      });
    }
  }

  if (files.share) {
    const whole = add(files.share.rows);
    for (const [term, list] of Map.groupBy(files.share.rows, (r) => r.term)) {
      const n = add(list);
      const best = Math.max(...list.map((r) => r.share));
      if (best >= 0.3 || n.ordersMilli < 3000 || verdictOn(n, whole, settings) !== 'pays') continue;
      const rank = list.find((r) => r.share === best)?.rank ?? null;
      findings.push({
        id: `share-${term}`,
        level: 'look',
        title: `"${term}" pays, and your ad shows for ${percent(best)} of it`,
        detail: `${plural(Math.round(n.ordersMilli / 1000), 'order')} at ${acosText(n)}.${rank ? ` You are number ${rank} among advertisers for this search.` : ''}`,
        fix: 'Give it an exact keyword, or raise the bid it already has in steps of 10 to 15%.',
        micros: n.salesMicros,
      });
    }
  }

  if (files.budget) {
    const whole = add(files.budget.rows);
    for (const row of files.budget.rows) {
      if (row.inBudget >= 0.9) continue;
      const verdict = verdictOn(row, whole, settings);
      const out = `It ran out of budget and was off for ${percent(1 - row.inBudget)} of the time.`;
      findings.push(
        verdict === 'loses'
          ? {
              id: `budget-${row.campaign}`,
              level: 'look',
              title: `"${row.campaign}" runs out of budget, and that is fine for now`,
              detail: `${out} It misses the target at ${acosText(row)}, so more budget would lose more.`,
              fix: 'Clear the waste in the review queue first, then look again.',
              micros: row.costMicros,
            }
          : {
              id: `budget-${row.campaign}`,
              level: verdict === 'pays' ? 'fault' : 'look',
              title: `"${row.campaign}" stops early although it ${verdict === 'pays' ? 'pays' : 'may pay'}`,
              detail: `${out} It sells at ${acosText(row)}.${row.missedSalesMicros ? ` Amazon estimates at least ${cash(row.missedSalesMicros)} in missed sales.` : ''}`,
              fix: 'Move budget here from the campaigns that miss the target.',
              micros: row.missedSalesMicros ?? row.salesMicros,
            },
      );
    }
  }
  return { findings: inOrder(findings), placements };
}

// Performance Max: how much of the money can be seen at all

/** Negatives one Performance Max campaign can hold. */
export const PMAX_NEGATIVES = 10_000;

export interface PmaxCampaign {
  readonly campaign: string;
  readonly searches: number;
  readonly visible: Numbers;
  /** Spend without a search behind it: hidden by Google, or shown outside search. Null without a campaign report. */
  readonly hiddenMicros: number | null;
  readonly negatives: number | null;
}

export const isPmax = (type: string): boolean => /performance\s*max|pmax/i.test(type);

// The whole shop: what all ads cost against everything it sold

export interface ShopWeek {
  readonly week: Day;
  readonly salesMicros: number;
  readonly orders: number;
  readonly adMicros: number;
  /** The part of the ad spend that went to Meta. */
  readonly metaMicros: number;
  /** Buyers who had not ordered before in this export. Null when that can't be told yet. */
  readonly newBuyers: number | null;
}
/** Everyone looks new at the start of an export. After this many days, a returning buyer has had time to show. */
export const DAYS_TO_KNOW_BUYERS = 60;

export function shopWeeks(
  shop: ExtraOf<'orders'>,
  spend: readonly { readonly week: Day; readonly micros: number }[],
  meta: ExtraOf<'meta'> | null = null,
): ShopWeek[] {
  const weeks = new Map<Day, { sales: number; orders: number; fresh: number }>();
  const start = shop.rows.reduce((a, o) => (o.day < a ? o.day : a), shop.rows[0]?.day ?? '');
  const tells = shop.rows.some((o) => typeof o.first === 'boolean');
  for (const o of shop.rows) {
    if (o.cancelled) continue;
    const at = weekStart(o.day);
    const w = weeks.get(at) ?? { sales: 0, orders: 0, fresh: 0 };
    w.sales += (o.goodsMicros ?? o.totalMicros) - Math.min(o.refundedMicros, o.totalMicros);
    w.orders++;
    if (o.first) w.fresh++;
    weeks.set(at, w);
  }
  const ads = new Map<Day, number>();
  for (const s of spend) ads.set(s.week, (ads.get(s.week) ?? 0) + s.micros);
  const social = new Map<Day, number>();
  for (const r of meta?.rows ?? []) {
    if (!r.day) continue;
    const at = weekStart(r.day);
    social.set(at, (social.get(at) ?? 0) + r.costMicros);
  }
  // A week that only one side covers would show a false jump.
  return (
    [...weeks]
      // With Meta in the sum, a week outside its file would look cheap.
      .filter(([week]) =>
        meta
          ? social.has(week) && week >= (meta.from ?? week) && addDays(week, 6) <= (meta.to ?? week)
          : ads.has(week),
      )
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([week, w]) => ({
        week,
        salesMicros: w.sales,
        orders: w.orders,
        adMicros: (ads.get(week) ?? 0) + (social.get(week) ?? 0),
        metaMicros: social.get(week) ?? 0,
        newBuyers: tells && week >= addDays(start, DAYS_TO_KNOW_BUYERS) ? w.fresh : null,
      }))
  );
}

// Meta: which ads are wearing out

export interface MetaCheck {
  readonly findings: readonly Finding[];
  readonly campaigns: readonly (Numbers & {
    readonly campaign: string;
    readonly verdict: Verdict;
  })[];
}

/** Two rates of clicks per view that differ by more than chance. */
const differs = (c1: number, n1: number, c2: number, n2: number): boolean => {
  const p = (c1 + c2) / (n1 + n2);
  return Math.abs(c1 / n1 - c2 / n2) / Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2)) > 3;
};

export function checkMeta(
  file: ExtraOf<'meta'>,
  settings: ClientSettings,
  currency: string,
): MetaCheck {
  const whole = add(file.rows);
  const findings: Finding[] = [];
  const campaigns = [...Map.groupBy(file.rows, (r) => r.campaign)]
    .map(([campaign, rows]) => {
      const n = add(rows);
      return { campaign, ...n, verdict: verdictOn(n, whole, settings) };
    })
    .sort((a, b) => b.costMicros - a.costMicros);
  for (const c of campaigns) {
    if (c.verdict !== 'loses') continue;
    findings.push({
      id: `meta-loses-${c.campaign}`,
      level: 'fault',
      title: `"${c.campaign}" misses the target`,
      detail: `${show(c.costMicros, currency)} for ${plural(Math.round(c.ordersMilli / 1000), 'purchase')}, ${acosText(c)}. And that is by Meta's own count, which is generous.`,
      fix: 'Lower its budget by 20% a week until it meets the target, or stop it.',
      micros: c.costMicros,
    });
  }
  // The same ad in its first and its latest half.
  const dated = file.rows.filter((r) => r.day !== null && r.ad !== '');
  for (const [key, rows] of Map.groupBy(dated, (r) => `${r.campaign}\u001f${r.ad}`)) {
    const days = [...new Set(rows.map((r) => r.day ?? ''))].sort();
    if (days.length < 14) continue;
    const middle = days[Math.floor(days.length / 2)] ?? '';
    const half = (late: boolean) => {
      const part = rows.filter((r) => (r.day ?? '') >= middle === late);
      return { ...add(part), views: part.reduce((n, r) => n + r.impressions, 0) };
    };
    const [old, now] = [half(false), half(true)];
    if (old.views < 1000 || now.views < 1000) continue;
    const [was, is] = [old.clicks / old.views, now.clicks / now.views];
    if (is > was * 0.75 || !differs(old.clicks, old.views, now.clicks, now.views)) continue;
    const [campaign = '', ad = ''] = key.split('\u001f');
    findings.push({
      id: `tired-${key}`,
      level: 'look',
      title: `"${ad}" is wearing out`,
      detail: `${percent(was, 1)} of the people who saw it clicked at first, and ${percent(is, 1)} since ${formatDay(middle, false)}. It spent ${show(now.costMicros, currency)} in that time, in "${campaign}".`,
      fix: 'Have a new picture or opening line ready, and swap it in beside this one.',
      micros: now.costMicros,
    });
  }
  return { findings: inOrder(findings), campaigns };
}
