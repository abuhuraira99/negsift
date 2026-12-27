/** Numerical functions behind the evidence model. Checked against published values in the tests. */

const LANCZOS = [
  676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905,
  -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
];

export function lnGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
  const z = x - 1;
  let a = 0.9999999999998099;
  LANCZOS.forEach((c, i) => (a += c / (z + i + 1)));
  const t = z + LANCZOS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularised lower incomplete gamma P(a, x). */
export function gammaP(a: number, x: number): number {
  if (!(a > 0)) throw new RangeError('gammaP needs a > 0');
  if (x <= 0) return 0;
  const scale = Math.exp(-x + a * Math.log(x) - lnGamma(a));
  if (x < a + 1) {
    let term = 1 / a;
    let total = term;
    for (let n = 1; n < 2000; n++) {
      term *= x / (a + n);
      total += term;
      if (term < total * 1e-15) break;
    }
    return Math.min(1, total * scale);
  }
  let b = x + 1 - a;
  let c = 1e300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 2000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  return Math.max(0, Math.min(1, 1 - scale * h));
}

function betaFraction(a: number, b: number, x: number): number {
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;
  for (let m = 1; m < 5000; m++) {
    const even = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 + even * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + even / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;
    const odd = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 + odd * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + odd / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-14) break;
  }
  return h;
}

/** Regularised incomplete beta I_x(a, b). */
export function betaI(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(
    lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  return x < (a + 1) / (a + b + 2)
    ? (front * betaFraction(a, b, x)) / a
    : 1 - (front * betaFraction(b, a, 1 - x)) / b;
}

/** A Gamma distribution over orders per click: mean = shape / rate, and rate reads as clicks. */
export interface Rate {
  readonly shape: number;
  readonly rate: number;
}

export const mean = (r: Rate): number => r.shape / r.rate;

export function update(prior: Rate, orders: number, clicks: number): Rate {
  return { shape: prior.shape + orders, rate: prior.rate + clicks };
}

/** Probability that the true orders-per-click rate is below x. */
export const probBelow = (r: Rate, x: number): number => gammaP(r.shape, r.rate * x);

/** Probability that rate a is higher than rate b, exact for independent Gammas. */
export function probHigher(a: Rate, b: Rate): number {
  return 1 - betaI(a.shape, b.shape, a.rate / (a.rate + b.rate));
}

export function quantile(r: Rate, p: number): number {
  let low = 0;
  let high = mean(r) + 1 / r.rate;
  while (probBelow(r, high) < p) high *= 2;
  for (let i = 0; i < 200 && high - low > 1e-7 * high && high > 1e-12; i++) {
    const mid = (low + high) / 2;
    if (probBelow(r, mid) < p) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

export interface Observation {
  readonly clicks: number;
  readonly orders: number;
}

/**
 * What an account's searches look like as a group.
 * Some searches are about something else and will never sell, however many clicks they get.
 * The rest sell at rates that vary around an average.
 */
export interface Mix {
  /** Share of searches that never sell. */
  readonly dead: number;
  /** Average orders per click among searches that can sell. */
  readonly rate: number;
  /** How alike the selling searches are, in clicks: the weight of shared history. */
  readonly weight: number;
}

/** One search can always be the odd one out, even where every other search sells. */
const MIN_DEAD = 0.02;
const MAX_DEAD = 0.7;
const WEIGHT_RANGE = [4, 100] as const;
export const DEFAULT_MIX_WEIGHT = 20;

/** Log-likelihood of the counts when rates follow a Gamma with this average and weight. */
function logSell(orders: number, clicks: number, rate: number, weight: number): number {
  const a = rate * weight;
  let ll = lnGamma(orders + a) - lnGamma(a) + a * Math.log(weight / (weight + clicks));
  if (orders > 0) ll += orders * Math.log(clicks / (weight + clicks));
  return ll;
}

/** Probability that a search with no orders so far is one that never sells. */
export function deadProbability(mix: Mix, orders: number, clicks: number): number {
  if (orders > 0) return 0;
  const stillNone = Math.exp(mix.rate * mix.weight * Math.log(mix.weight / (mix.weight + clicks)));
  return mix.dead / (mix.dead + (1 - mix.dead) * stillNone);
}

/** Fits the mix to an account's own history (zero-inflated negative binomial, by EM). */
export function fitMix(data: readonly Observation[]): Mix {
  let clicks = 0;
  let orders = 0;
  // Most searches share a handful of click and order counts, so each distinct pair is worked out once.
  const pairs = new Map<string, { clicks: number; orders: number; count: number }>();
  for (const d of data) {
    if (d.clicks <= 0) continue;
    clicks += d.clicks;
    orders += d.orders;
    const key = `${d.clicks}:${d.orders}`;
    const pair = pairs.get(key);
    if (pair) pair.count += 1;
    else pairs.set(key, { clicks: d.clicks, orders: d.orders, count: 1 });
  }
  const average = clicks > 0 ? orders / clicks : 0;
  const list = [...pairs.values()];
  const total = list.reduce((n, p) => n + p.count, 0);
  if (total < 20 || average <= 0) {
    return { dead: 0.1, rate: average / 0.9, weight: DEFAULT_MIX_WEIGHT };
  }
  let mix: Mix = { dead: 0.2, rate: average / 0.9, weight: DEFAULT_MIX_WEIGHT };
  for (let round = 0; round < 25; round++) {
    let deadCount = 0;
    let liveClicks = 0;
    const live = list.map((p) => {
      const share = deadProbability(mix, p.orders, p.clicks);
      deadCount += share * p.count;
      liveClicks += (1 - share) * p.count * p.clicks;
      return (1 - share) * p.count;
    });
    const rate = orders / Math.max(liveClicks, 1);
    const loss = (logWeight: number): number => {
      const weight = Math.exp(logWeight);
      let ll = 0;
      list.forEach((p, i) => (ll += (live[i] ?? 0) * logSell(p.orders, p.clicks, rate, weight)));
      return -ll;
    };
    const next: Mix = {
      dead: Math.min(MAX_DEAD, Math.max(MIN_DEAD, deadCount / total)),
      rate,
      weight: Math.exp(minimise(loss, Math.log(WEIGHT_RANGE[0]), Math.log(WEIGHT_RANGE[1]))),
    };
    const moved = Math.abs(next.dead - mix.dead) + Math.abs(next.weight / mix.weight - 1);
    mix = next;
    if (moved < 1e-3) break;
  }
  return mix;
}

/** Golden-section search for the lowest point between two bounds. */
function minimise(f: (x: number) => number, low: number, high: number): number {
  const ratio = (Math.sqrt(5) - 1) / 2;
  let x1 = high - ratio * (high - low);
  let x2 = low + ratio * (high - low);
  let f1 = f(x1);
  let f2 = f(x2);
  for (let i = 0; i < 24; i++) {
    if (f1 < f2) {
      high = x2;
      x2 = x1;
      f2 = f1;
      f1 = f((x1 = high - ratio * (high - low)));
    } else {
      low = x1;
      x1 = x2;
      f1 = f2;
      f2 = f((x2 = low + ratio * (high - low)));
    }
  }
  return (low + high) / 2;
}

/** Belief about one search: maybe it never sells, otherwise its rate follows a Gamma. */
export interface Belief {
  readonly dead: number;
  readonly live: Rate;
}

export function believe(mix: Mix, orders: number, clicks: number): Belief {
  return {
    dead: deadProbability(mix, orders, clicks),
    live: { shape: mix.rate * mix.weight + orders, rate: mix.weight + clicks },
  };
}

export const beliefMean = (b: Belief): number => (1 - b.dead) * mean(b.live);

export const beliefBelow = (b: Belief, x: number): number =>
  b.dead + (1 - b.dead) * probBelow(b.live, x);

export function beliefQuantile(b: Belief, p: number): number {
  return p <= b.dead ? 0 : quantile(b.live, (p - b.dead) / (1 - b.dead));
}

/** Probability that a beats b after dividing each by its cost per click. */
export function beliefHigher(a: Belief, aCost: number, b: Belief, bCost: number): number {
  const live = probHigher(
    { shape: a.live.shape, rate: a.live.rate * aCost },
    { shape: b.live.shape, rate: b.live.rate * bCost },
  );
  return (1 - a.dead) * (b.dead + (1 - b.dead) * live);
}
