import { weekBlocks } from './collect.ts';
import type { AccountData, WeekPoint } from './collect.ts';
import { splitKey } from './keys.ts';
import { driftReason } from './reasons.ts';
import type { DriftAlert } from './types.ts';

/** Weeks compared with the latest one. */
const HISTORY = 6;
const MIN_HISTORY = 3;
/** Even calm campaigns move this much from week to week. */
const NATURAL_SWING = 0.12;

/** Campaigns whose latest week is far outside their own normal range. */
export function findDrift(data: AccountData): DriftAlert[] {
  const blocks = weekBlocks(data);
  const usable = Math.min(blocks.count, HISTORY + 1);
  if (usable < MIN_HISTORY + 1) return [];

  const campaigns = new Map<string, Map<string, WeekPoint[]>>();
  let accountWeek = 0;
  for (const [key, series] of data.days) {
    const [campaign = '', target = ''] = splitKey(key);
    let targets = campaigns.get(campaign);
    if (!targets) campaigns.set(campaign, (targets = new Map()));
    const points: WeekPoint[] = Array.from({ length: usable }, (_, i) => ({
      week: blocks.start(i),
      costMicros: 0,
      clicks: 0,
    }));
    for (const [end, value] of series) {
      const point = points[blocks.indexOf(end)];
      if (!point) continue;
      point.costMicros += value.cost;
      point.clicks += value.clicks;
    }
    accountWeek += points[0]?.costMicros ?? 0;
    targets.set(target, points);
  }

  const alerts: DriftAlert[] = [];
  for (const [campaign, targets] of campaigns) {
    const total: WeekPoint[] = Array.from({ length: usable }, (_, i) => ({
      week: blocks.start(i),
      costMicros: 0,
      clicks: 0,
    }));
    for (const points of targets.values()) {
      points.forEach((p, i) => {
        const t = total[i];
        if (!t) return;
        t.costMicros += p.costMicros;
        t.clicks += p.clicks;
      });
    }
    const [latest, ...past] = total;
    const history = past.filter((p) => p.costMicros > 0);
    if (!latest || history.length < MIN_HISTORY) continue;
    const n = history.length;
    const before = history.reduce((s, p) => s + p.costMicros, 0) / n;
    const beforeClicks = history.reduce((s, p) => s + p.clicks, 0) / n;
    const variance = history.reduce((s, p) => s + (p.costMicros - before) ** 2, 0) / (n - 1);
    const perClick = before / Math.max(beforeClicks, 1);
    const spread = Math.max(
      Math.sqrt(variance),
      NATURAL_SWING * before,
      perClick * Math.sqrt(beforeClicks),
    );
    const change = latest.costMicros - before;
    const score = change / (spread * Math.sqrt(1 + 1 / n));
    if (
      Math.abs(score) < 3 ||
      Math.abs(change) < 0.2 * before ||
      Math.abs(change) < 0.02 * accountWeek
    ) {
      continue;
    }
    let driver: DriftAlert['driver'] = null;
    for (const [target, points] of targets) {
      const own = points.slice(1).reduce((s, p) => s + p.costMicros, 0) / (usable - 1);
      const moved = (points[0]?.costMicros ?? 0) - own;
      if (
        Math.sign(moved) === Math.sign(change) &&
        Math.abs(moved) > Math.abs(driver?.changeMicros ?? 0)
      ) {
        driver = { target, changeMicros: Math.round(moved) };
      }
    }
    const clicksChange = beforeClicks > 0 ? latest.clicks / beforeClicks - 1 : 0;
    const latestPerClick = latest.clicks > 0 ? latest.costMicros / latest.clicks : perClick;
    const clickCostChange = latestPerClick / perClick - 1;
    alerts.push({
      platform: data.platform,
      account: data.account,
      currency: data.currency,
      campaign,
      week: latest.week,
      beforeMicros: Math.round(before),
      afterMicros: latest.costMicros,
      clicksChange,
      clickCostChange,
      score,
      reason: driftReason(data.currency, before, latest.costMicros, clicksChange, clickCostChange),
      driver: driver && Math.abs(driver.changeMicros) >= 0.3 * Math.abs(change) ? driver : null,
      weeks: total.toReversed(),
    });
  }
  return alerts.sort(
    (a, b) => Math.abs(b.afterMicros - b.beforeMicros) - Math.abs(a.afterMicros - a.beforeMicros),
  );
}
