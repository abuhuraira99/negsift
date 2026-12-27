import type { MatchType, Platform } from './types.ts';

/** What each platform lets an advertiser change. The engine never suggests anything outside this. */
export interface Capability {
  readonly negativeExact: boolean;
  readonly negativePhrase: boolean;
  /**
   * Where a word block goes. Campaign level covers ad groups added later, but only some platforms
   * document a way to upload it, and Sponsored Brands has no such level at all.
   */
  readonly phraseLevel: (adProduct: string) => 'campaign' | 'adGroup';
  readonly addExactKeyword: boolean;
  readonly bidMatchTypes: readonly MatchType[];
  /** Block the search at its source when it becomes an exact keyword. */
  readonly blockSourceOnPromote: boolean;
}

export const CAPABILITIES: Record<Platform, Capability> = {
  amazon: {
    negativeExact: true,
    negativePhrase: true,
    phraseLevel: (p) => (/brand/i.test(p) ? 'adGroup' : 'campaign'),
    addExactKeyword: true,
    bidMatchTypes: ['exact', 'phrase', 'broad', 'auto', 'product'],
    blockSourceOnPromote: true,
  },
  walmart: {
    negativeExact: true,
    negativePhrase: true,
    phraseLevel: () => 'adGroup',
    addExactKeyword: true,
    bidMatchTypes: ['exact', 'phrase', 'broad'],
    blockSourceOnPromote: true,
  },
  google: {
    negativeExact: true,
    negativePhrase: true,
    phraseLevel: () => 'adGroup',
    addExactKeyword: true,
    bidMatchTypes: ['exact', 'phrase', 'broad'],
    blockSourceOnPromote: false,
  },
  microsoft: {
    negativeExact: true,
    negativePhrase: true,
    phraseLevel: () => 'campaign',
    addExactKeyword: true,
    bidMatchTypes: ['exact', 'phrase', 'broad'],
    blockSourceOnPromote: false,
  },
};
