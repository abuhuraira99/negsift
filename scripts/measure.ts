import { measure } from '@negsift/sample';
import type { Scores } from '@negsift/sample';

const first = Number(process.argv[2] ?? 1);
const count = Number(process.argv[3] ?? 20);
const weeks = Number(process.argv[4] ?? 8);
const result = measure({ seeds: Array.from({ length: count }, (_, i) => first + i), weeks });
const show = (s: Scores): void =>
  console.table(
    Object.fromEntries(
      Object.entries(s)
        .filter(([, t]) => t.planted + t.suggested > 0)
        .map(([k, t]) => [
          k,
          {
            planted: t.planted,
            found: `${((100 * t.found) / t.planted).toFixed(1)}%`,
            'found by spend': `${((100 * t.foundMicros) / Math.max(t.wastedMicros, 1)).toFixed(1)}%`,
            suggested: t.suggested,
            wrong: `${((100 * t.wrong) / Math.max(t.suggested, 1)).toFixed(1)}%`,
          },
        ]),
    ),
  );
console.log(`${result.accounts} accounts, ${weeks} weeks`);
show(result.engine);
console.log('10 clicks and no order');
show(result.tenClicks);
console.log('20 clicks and no order');
show(result.twentyClicks);
