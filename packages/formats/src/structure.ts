import { bidKey, joinKey, words } from '@negsift/engine';
import type { Known, MatchType, Platform } from '@negsift/engine';

/** One thing that exists in an ad account, read from a bulk download. */
export interface Entity {
  readonly kind: 'campaign' | 'adGroup' | 'keyword' | 'target' | 'negative' | 'negativeTarget';
  readonly adProduct: string;
  /** The sheet or record type it came from, so changes go back to the same place. */
  readonly source: string;
  readonly campaign: string;
  readonly campaignId: string;
  readonly adGroup: string;
  readonly adGroupId: string;
  readonly id: string;
  readonly text: string;
  readonly matchType: MatchType;
  readonly bidMicros: number | null;
  readonly state: string;
  /** Automatic campaigns take negatives but no keywords. */
  readonly automatic?: boolean;
}

/** Everything known about one ad account's setup, with quick lookups for building uploads. */
export class AccountStructure {
  readonly platform: Platform;
  readonly entities: readonly Entity[];
  readonly #campaigns = new Map<string, Entity>();
  readonly #groups = new Map<string, Entity>();
  readonly #targets = new Map<string, Entity>();
  readonly #negatives = new Map<string, Entity>();
  /** Names used by more than one campaign or ad group. They can't be told apart by name. */
  readonly #ambiguous = new Set<string>();

  constructor(platform: Platform, entities: readonly Entity[]) {
    this.platform = platform;
    this.entities = entities;
    for (const e of entities) {
      if (e.kind === 'campaign') this.#put(this.#campaigns, e.campaign, e, e.campaignId);
      else if (e.kind === 'adGroup')
        this.#put(this.#groups, joinKey(e.campaign, e.adGroup), e, e.adGroupId);
      else if (e.state === 'archived') {
        // Archived twins share a name with live items. They must never be picked for a change or count as a block.
        continue;
      } else if (e.kind === 'keyword' || e.kind === 'target') {
        this.#targets.set(bidKey(e.campaign, e.adGroup, e.text, e.matchType), e);
      } else this.#negatives.set(negativeKey(e.campaign, e.adGroup, e.text, e.matchType), e);
    }
  }

  #put(map: Map<string, Entity>, key: string, e: Entity, id: string): void {
    const known = map.get(key);
    const otherId = e.kind === 'campaign' ? known?.campaignId : known?.adGroupId;
    if (known && otherId !== id) {
      // An archived namesake doesn't matter. Two live ones do.
      if (known.state === 'archived') map.set(key, e);
      else if (e.state !== 'archived') this.#ambiguous.add(key);
      return;
    }
    map.set(key, e);
  }

  campaign(name: string): Entity | 'ambiguous' | null {
    if (this.#ambiguous.has(name)) return 'ambiguous';
    return this.#campaigns.get(name) ?? null;
  }

  adGroup(campaign: string, adGroup: string): Entity | 'ambiguous' | null {
    const key = joinKey(campaign, adGroup);
    if (this.#ambiguous.has(campaign) || this.#ambiguous.has(key)) return 'ambiguous';
    return this.#groups.get(key) ?? null;
  }

  target(campaign: string, adGroup: string, text: string, match: MatchType): Entity | null {
    return this.#targets.get(bidKey(campaign, adGroup, text, match)) ?? null;
  }

  negative(campaign: string, adGroup: string, text: string, match: MatchType): Entity | null {
    return this.#negatives.get(negativeKey(campaign, adGroup, text, match)) ?? null;
  }

  /** What the engine needs to know so it doesn't suggest things that already exist. */
  known(): Known {
    const exactKeywords = new Set<string>();
    const bids = new Map<string, number>();
    const negatives: NonNullable<Known['negatives']>[number][] = [];
    for (const e of this.entities) {
      if (e.state === 'archived') continue;
      if (e.kind === 'keyword' || e.kind === 'target') {
        if (e.kind === 'keyword' && e.matchType === 'exact')
          exactKeywords.add(words(e.text).join(' '));
        if (e.bidMicros !== null)
          bids.set(bidKey(e.campaign, e.adGroup, e.text, e.matchType), e.bidMicros);
      } else if ((e.kind === 'negative' || e.kind === 'negativeTarget') && e.state !== 'paused') {
        const match = e.matchType === 'phrase' ? 'phrase' : 'exact';
        negatives.push({ campaign: e.campaign, adGroup: e.adGroup, text: e.text, match });
      }
    }
    return { exactKeywords, bids, negatives };
  }
}

const negativeKey = (campaign: string, adGroup: string, text: string, match: MatchType): string =>
  joinKey(campaign, adGroup, words(text).join(' '), match);
