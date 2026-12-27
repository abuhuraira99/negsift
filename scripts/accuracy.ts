import { mkdirSync, writeFileSync } from 'node:fs';
import { measure } from '@negsift/sample';
import type { Plant, Scores } from '@negsift/sample';

/**
 * Scores the engine against planted problems and writes docs/measured/accuracy.md.
 * Seeds 1 to 10 were used while building the engine. These are not among them.
 */
const SEEDS = Array.from({ length: 40 }, (_, i) => 1001 + i);

const NAMES: Record<Plant, string> = {
  waste_term: 'Search that never sells',
  waste_words: 'Word that fails across small searches',
  hidden_winner: 'Winner hidden in broad or automatic',
  competing: 'Same search, wrong campaign',
  bid_too_high: 'Bid too high',
  bid_too_low: 'Bid too low',
  spend_jump: 'Spend jump in the last week',
};
const share = (part: number, whole: number): string =>
  whole === 0 ? '-' : `${((100 * part) / whole).toFixed(1)}%`;

const table = (s: Scores): string =>
  [
    '| Planted problem | Planted | Found | Found, by spend | Suggested in all | Wrong |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...Object.entries(s).map(
      ([k, t]) =>
        `| ${NAMES[k as Plant]} | ${t.planted} | ${share(t.found, t.planted)} | ${share(t.foundMicros, t.wastedMicros)} | ${t.suggested} | ${share(t.wrong, t.suggested)} |`,
    ),
  ].join('\n');

const BUCKETS = [0.9, 0.95, 0.98, 0.99, 1.0001];
const judged: { confidence: number; wrong: boolean }[] = [];
const main = measure({
  seeds: SEEDS,
  weeks: 8,
  onJudged: (s, wrong) =>
    s.kind === 'block' &&
    s.evidence.totals.ordersMilli === 0 &&
    judged.push({ confidence: s.evidence.confidence, wrong }),
});
const calibration = BUCKETS.slice(0, -1).map((low, i) => {
  const high = BUCKETS[i + 1] ?? 1;
  const inside = judged.filter((j) => j.confidence >= low && j.confidence < high);
  const claimed = inside.reduce((n, j) => n + 1 - j.confidence, 0);
  return `| ${(low * 100).toFixed(0)}% to ${Math.min(100, high * 100).toFixed(0)}% | ${inside.length} | ${share(claimed, inside.length)} | ${share(inside.filter((j) => j.wrong).length, inside.length)} |`;
});
const rule = (name: string, s: Scores): string =>
  `| ${name} | ${share(s.waste_term.found, s.waste_term.planted)} | ${s.waste_term.suggested} | ${share(s.waste_term.wrong, s.waste_term.suggested)} |`;
const shorter = [4, 2].map((weeks) => ({
  weeks,
  result: measure({ seeds: SEEDS.slice(0, 20), weeks }),
}));

const text = `# Measured accuracy

Written by \`npm run accuracy\`. ${SEEDS.length} sample worlds (seeds ${SEEDS[0]} to ${SEEDS.at(-1)}), ${main.accounts} ad accounts, eight weeks each. The seeds used while building the engine are not among them.

"Wrong" means the true, hidden order rate shows the suggestion was a mistake: a blocked search that would have paid for itself, or a bid moved the wrong way. It counts every suggestion, not only the planted ones.

${table(main.engine)}

## Against a fixed click limit

The same accounts, looking only at searches to block.

| Method | Planted waste found | Searches it would block | Wrong |
| --- | ---: | ---: | ---: |
${rule('Negsift', main.engine)}
${rule('10 clicks and no order', main.tenClicks)}
${rule('20 clicks and no order', main.twentyClicks)}

## Does "95% sure" mean 95%?

Searches with no orders that the engine suggests blocking, grouped by how sure it said it was.

| It said | Suggestions | Mistakes it expected | Mistakes it made |
| --- | ---: | ---: | ---: |
${calibration.join('\n')}

## With less history

${shorter.map((s) => `### ${s.weeks} weeks, ${s.result.accounts} accounts\n\n${table(s.result.engine)}`).join('\n\n')}
`;
mkdirSync('docs/measured', { recursive: true });
writeFileSync('docs/measured/accuracy.md', text);
console.log(text);
