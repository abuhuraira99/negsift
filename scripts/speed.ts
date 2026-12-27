import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openAsBlob,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { cpus, tmpdir, totalmem } from 'node:os';
import { basename, join } from 'node:path';
import { analyse, Collector, DEFAULT_SETTINGS } from '@negsift/engine';
import type { Fact } from '@negsift/engine';
import { inspect, readReport, writeCsv, writeXlsx } from '@negsift/formats';
import { Random } from '@negsift/sample';

/** Times the reading and judging of large files and writes docs/measured/speed.md. */
const ROWS = 500_000;
const WORDS =
  'dog bed large small washable grey round soft outdoor travel cover crate puppy older foam cooling raised deluxe cheap best'.split(
    ' ',
  );

/** Report lines with a realistic long tail: about 120,000 different searches in half a million lines. */
function* lines(count: number): Generator<string[]> {
  const rng = new Random('speed');
  for (let i = 0; i < count; i++) {
    const popular = Math.floor(rng.next() ** 3 * 120_000);
    const pick = new Random(popular);
    const term = `${pick.pick(WORDS)} ${pick.pick(WORDS)} ${pick.pick(WORDS)} ${popular}`;
    const clicks = 1 + rng.poisson(2);
    const orders = rng.poisson(clicks * 0.08);
    yield [
      `2026-${i % 2 ? '11' : '12'}-${String(1 + (i % 28)).padStart(2, '0')}`,
      term,
      'Broad match',
      'None',
      `keyword ${popular % 900}`,
      `Campaign ${popular % 60}`,
      `Group ${popular % 300}`,
      String(clicks * 40),
      String(clicks),
      'USD',
      (clicks * 0.8).toFixed(2),
      orders.toFixed(2),
      (orders * 32).toFixed(2),
    ];
  }
}
const HEADER = [
  'Day',
  'Search term',
  'Match type',
  'Added/Excluded',
  'Keyword',
  'Campaign',
  'Ad group',
  'Impr.',
  'Clicks',
  'Currency code',
  'Cost',
  'Conversions',
  'Conv. value',
];

const mb = (n: number): string => `${Math.round(n / 1_000_000)} MB`;
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/** Each file is timed in a process of its own, so one can't warm up or fill the memory of the next. */
async function run(name: string, file: Blob): Promise<string> {
  const idle = process.memoryUsage().rss;
  const t0 = performance.now();
  const found = await inspect(file, name);
  const format = found.candidates[0]?.format;
  if (!format) throw new Error('format not recognised');
  const looked = performance.now() - t0;
  const collector = new Collector();
  const t1 = performance.now();
  const reader = readReport(file, {
    format,
    mapping: found.mapping,
    headerRow: found.headerRow,
    sheet: found.sheet,
    currency: 'USD',
    account: 'a',
    decimalMark: found.decimalMark ?? '.',
    dateOrder: found.dateOrder ?? 'ymd',
    range: null,
  });
  let accepted = 0;
  for (;;) {
    const step = await reader.next();
    if (step.done) break;
    for (const f of step.value.facts as Fact[]) collector.add(f);
    accepted += step.value.facts.length;
  }
  const read = performance.now() - t1;
  const t2 = performance.now();
  const result = analyse(collector, DEFAULT_SETTINGS);
  const judged = performance.now() - t2;
  if (accepted !== ROWS) throw new Error(`${name}: ${accepted} lines read, not ${ROWS}`);
  const row = `| ${name} | ${mb(file.size)} | ${seconds(looked)} | ${seconds(read)} | ${seconds(judged)} | ${mb(process.resourceUsage().maxRSS * 1024 - idle)} |`;
  console.log(row);
  console.error(`${result.accounts[0]?.terms} searches, ${result.suggestions.length} suggestions`);
  return row;
}

const BROWSER = 'docs/measured/browser.json';

if (process.argv[2]) {
  await run(
    basename(process.argv[2]).endsWith('.csv') ? 'CSV' : 'Excel',
    await openAsBlob(process.argv[2]),
  );
} else {
  const folder = mkdtempSync(join(tmpdir(), 'negsift-speed-'));
  const all = [...lines(ROWS)];
  writeFileSync(join(folder, 'report.csv'), writeCsv([HEADER, ...all]));
  writeFileSync(
    join(folder, 'report.xlsx'),
    writeXlsx([{ name: 'Report', rows: [HEADER, ...all] }]),
  );
  const rows = ['report.csv', 'report.xlsx'].map((f) =>
    execFileSync(process.execPath, [import.meta.filename, join(folder, f)], {
      encoding: 'utf8',
    }).trim(),
  );
  rmSync(folder, { recursive: true });
  const measured = existsSync(BROWSER)
    ? (JSON.parse(readFileSync(BROWSER, 'utf8')) as { name: string; value: string }[])
    : [];
  const text = `# Measured speed

Written by \`npm run speed\`. ${ROWS.toLocaleString('en-US')} report lines with about 107,000 different searches, on ${cpus()[0]?.model.trim()} with ${Math.round(totalmem() / 1e9)} GB of memory, Node ${process.versions.node}.

## Reading and judging a file, without a database

| File | Size | Recognised in | Read and checked in | Judged in | Most extra memory |
| --- | ---: | ---: | ---: | ---: | ---: |
${rows.join('\n')}
${measured.length > 0 ? `\n## In a browser, with everything stored\n\nWritten by \`node scripts/speed-browser.ts\`. The page, the database and the import all run in one Chromium window.\n\n| What | Measured |\n| --- | ---: |\n${measured.map((m) => `| ${m.name} | ${m.value} |`).join('\n')}\n` : ''}`;
  mkdirSync('docs/measured', { recursive: true });
  writeFileSync('docs/measured/speed.md', text);
  console.log(text);
}
