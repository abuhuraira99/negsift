import type { MatchType, Platform } from './types.ts';

const SEP = '\u001f';

/** Joins parts that can't contain the separator, because import strips control characters. */
export const joinKey = (...parts: readonly string[]): string => parts.join(SEP);
export const splitKey = (key: string): string[] => key.split(SEP);

export const bidKey = (
  campaign: string,
  adGroup: string,
  target: string,
  match: MatchType,
): string => joinKey(campaign, adGroup, target.toLowerCase(), match);

export const accountKey = (platform: Platform, account: string, currency: string): string =>
  joinKey(platform, account, currency);

/** ASINs show up as search terms when an ad ran on a product page. */
export const isAsin = (term: string): boolean => /^b0[a-z0-9]{8}$/i.test(term.trim());

/**
 * Lines that stand in for searches the platform won't name, or for ads shown without a search.
 * Walmart writes an item number or a browse page number where no one typed anything.
 */
export const isPlaceholder = (term: string, platform: Platform): boolean =>
  term === '*' ||
  /^\(?(?:other search terms|not set|unknown)\)?$/i.test(term) ||
  (platform === 'walmart' && /^\d{5,}(?:_\d+)*$|^\d+(?:_\d+)+$/.test(term));
