import type { MatchType, Platform } from './types.ts';

/** What each platform lets an advertiser change. The engine never suggests anything outside this. */
export interface Capability {
  readonly negativeExact: boolean;
  readonly negativePhrase: boolean;
  /** Where a negative can live. */
  readonly negativeLevels: readonly ('adGroup' | 'campaign')[];
  readonly addExactKeyword: boolean;
  readonly bidMatchTypes: readonly MatchType[];
  /** Block the search at its source when it becomes an exact keyword. */
  readonly blockSourceOnPromote: boolean;
}

export const CAPABILITIES: Record<Platform, Capability> = {
  amazon: {
    negativeExact: true,
    negativePhrase: true,
    negativeLevels: ['adGroup', 'campaign'],
    addExactKeyword: true,
    bidMatchTypes: ['exact', 'phrase', 'broad', 'auto', 'product'],
    blockSourceOnPromote: true,
  },
  walmart: {
    negativeExact: true,
    negativePhrase: true,
    negativeLevels: ['adGroup', 'campaign'],
    addExactKeyword: true,
    bidMatchTypes: ['exact', 'phrase', 'broad'],
    blockSourceOnPromote: true,
  },
  google: {
    negativeExact: true,
    negativePhrase: true,
    negativeLevels: ['adGroup', 'campaign'],
    addExactKeyword: true,
    bidMatchTypes: ['exact', 'phrase', 'broad'],
    blockSourceOnPromote: false,
  },
  microsoft: {
    negativeExact: true,
    negativePhrase: true,
    negativeLevels: ['adGroup', 'campaign'],
    addExactKeyword: true,
    bidMatchTypes: ['exact', 'phrase', 'broad'],
    blockSourceOnPromote: false,
  },
};
