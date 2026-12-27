/** Search term text handling: one normal form, word matching, and brand protection. */

export function normaliseTerm(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function words(text: string): string[] {
  return normaliseTerm(text)
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** One form for singular and plural. Exact keywords match both, so "dog bed" and "dog beds" are one keyword. */
export const sameKeyword = (text: string): string =>
  words(text)
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .join(' ');

/** True when the phrase appears in the text as whole words, in order and next to each other. */
export function containsPhrase(textWords: readonly string[], phrase: readonly string[]): boolean {
  if (phrase.length === 0 || phrase.length > textWords.length) return false;
  for (let i = 0; i + phrase.length <= textWords.length; i++) {
    if (phrase.every((w, j) => textWords[i + j] === w)) return true;
  }
  return false;
}

/** True when b can be reached from a with at most one insert, delete, swap or replacement. */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

export interface Protection {
  readonly kind: 'brand' | 'protected';
  readonly entry: string;
}

/**
 * Finds the brand or protected entry a search matches. Brand names also match when written without
 * spaces and with one typo, because shoppers misspell brands and those searches still belong to them.
 */
export function createProtector(
  brandTerms: readonly string[],
  protectedTerms: readonly string[],
): (term: string) => Protection | null {
  const brands = brandTerms
    .map((entry) => ({ entry, parts: words(entry), joined: words(entry).join('') }))
    .filter((b) => b.parts.length > 0);
  const guarded = protectedTerms
    .map((entry) => ({ entry, parts: words(entry) }))
    .filter((p) => p.parts.length > 0);

  return (term) => {
    const tokens = words(term);
    for (const p of guarded) {
      if (containsPhrase(tokens, p.parts)) return { kind: 'protected', entry: p.entry };
    }
    for (const b of brands) {
      if (containsPhrase(tokens, b.parts)) return { kind: 'brand', entry: b.entry };
      const typoAllowed = b.joined.length >= 6;
      for (let size = 1; size <= b.parts.length + 1; size++) {
        for (let i = 0; i + size <= tokens.length; i++) {
          const joined = tokens.slice(i, i + size).join('');
          if (joined === b.joined) return { kind: 'brand', entry: b.entry };
          if (typoAllowed && joined[0] === b.joined[0] && withinOneEdit(joined, b.joined)) {
            return { kind: 'brand', entry: b.entry };
          }
        }
      }
    }
    return null;
  };
}

/** Whether a negative keyword would stop an ad from showing for a search. Exact and phrase only. */
export function negativeBlocks(
  negative: { readonly text: string; readonly match: 'exact' | 'phrase' },
  term: string,
): boolean {
  const a = words(negative.text);
  const b = words(term);
  if (negative.match === 'phrase') return containsPhrase(b, a);
  return a.length === b.length && a.every((w, i) => w === b[i]);
}
