import { addDays, spanDays } from '@negsift/engine';
import type { Day, Fact, MatchType } from '@negsift/engine';
import { CsvReader, detectDelimiter } from './csv.ts';
import type { SourceRow } from './csv.ts';
import { decodeText, detectEncoding, looksBinary } from './encoding.ts';
import { FORMATS } from './platforms/index.ts';
import { FIELD_NAMES, FIELDS, headerKey, REQUIRED } from './spec.ts';
import type { Field, FormatSpec } from './spec.ts';
import {
  currencyIn,
  inferDateOrder,
  inferDecimalMark,
  isEmptyCell,
  parseDay,
  parseScaled,
} from './values.ts';
import type { DateOrder, DecimalMark } from './values.ts';
import { unzipSingle, XlsxError, XlsxReader } from './xlsx-read.ts';

export const MAX_FILE_BYTES = 250_000_000;
export const MAX_ROWS = 2_000_000;
/** Lines checked for the header. Real exports put up to about ten lines of notes above it. */
const HEADER_SEARCH = 40;
const SAMPLE_ROWS = 400;

/** A file that can't be read at all, with a sentence that says what to do about it. */
export class ImportError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ImportError';
    this.code = code;
  }
}

export type Mapping = Partial<Record<Field, number>>;

/** Everything found out about a file before reading it in full. */
export interface Inspection {
  readonly fileName: string;
  readonly bytes: number;
  readonly sheets: readonly string[];
  readonly sheet: string | null;
  /** Best match first. */
  readonly candidates: readonly { readonly format: FormatSpec; readonly score: number }[];
  readonly headerRow: number;
  readonly headers: readonly string[];
  /** Identifies this column layout, so a saved mapping can be found again. */
  readonly signature: string;
  readonly mapping: Mapping;
  readonly missing: readonly Field[];
  readonly preview: readonly (readonly string[])[];
  /** Notes above the header, such as the title and date range. */
  readonly preamble: readonly string[];
  readonly range: { readonly from: Day; readonly to: Day } | null;
  readonly currency: string | null;
  readonly decimalMark: DecimalMark | null;
  readonly dateOrder: DateOrder | null;
  /** 'day' when each line has its own date, 'period' when lines cover the whole report. */
  readonly grain: 'day' | 'period';
  /** Columns the person could add to the export next time. */
  readonly advice: readonly string[];
  /** Something about this file that would give wrong results if missed. */
  readonly caution: string | null;
}

export interface ReadOptions {
  readonly format: FormatSpec;
  readonly mapping: Mapping;
  readonly headerRow: number;
  readonly sheet?: string | null;
  readonly currency: string;
  readonly account: string;
  readonly decimalMark: DecimalMark;
  readonly dateOrder: DateOrder;
  /** The period the file covers, when its lines carry no dates. */
  readonly range?: { readonly from: Day; readonly to: Day } | null;
  readonly signal?: AbortSignal;
  readonly onProgress?: (share: number, rows: number) => void;
}

export interface Reject {
  readonly row: number;
  readonly reason: string;
  readonly text: string;
}

export interface Batch {
  readonly facts: readonly Fact[];
  /** Source line of each fact, in the same order. */
  readonly rows: readonly number[];
  readonly rejects: readonly Reject[];
}

export interface ReadSummary {
  readonly grain: 'day' | 'period';
  readonly rows: number;
  readonly accepted: number;
  readonly rejected: number;
  readonly summaryRows: number;
  readonly from: Day | null;
  readonly to: Day | null;
  readonly costMicros: number;
  /** The platform's own total line, when the file has one. */
  readonly statedCostMicros: number | null;
  readonly warnings: readonly string[];
}

type RowSource = AsyncGenerator<SourceRow[]>;

const headOf = async (file: Blob, size: number): Promise<Uint8Array> =>
  new Uint8Array(await file.slice(0, size).arrayBuffer());

async function openFile(file: Blob): Promise<{
  sheets: string[];
  open: (sheet: string | null, progress?: (n: number) => void) => RowSource;
}> {
  if (file.size === 0) throw new ImportError('empty', 'This file is empty.');
  if (file.size > MAX_FILE_BYTES) {
    throw new ImportError(
      'too_big',
      `This file is larger than ${MAX_FILE_BYTES / 1_000_000} MB. Export a shorter date range.`,
    );
  }
  const head = await headOf(file, 65_536);
  if (head[0] === 0x50 && head[1] === 0x4b) {
    // Microsoft hands out its CSV inside a zip.
    const inner = await unzipSingle(file, /\.(?:csv|tsv|txt|xlsx)$/i, MAX_FILE_BYTES).catch(
      (error: unknown) => {
        if (error instanceof XlsxError) throw new ImportError('bad_zip', error.message);
        throw error;
      },
    );
    if (inner) return openFile(inner);
    const book = await XlsxReader.open(file).catch((error: unknown) => {
      if (error instanceof XlsxError) throw new ImportError('bad_xlsx', error.message);
      throw error;
    });
    return {
      sheets: book.sheets.map((s) => s.name),
      open: (name, progress) => {
        const sheet = book.sheets.find((s) => s.name === name) ?? book.sheets[0];
        if (!sheet) throw new ImportError('no_sheet', 'This workbook has no sheets.');
        return book.rows(sheet, progress);
      },
    };
  }
  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11) {
    throw new ImportError(
      'old_excel',
      'This is an old .xls file or a password-protected workbook. Save it as .xlsx or CSV.',
    );
  }
  const encoding = detectEncoding(head);
  if (looksBinary(head, encoding)) {
    throw new ImportError('not_text', 'This is not a CSV or Excel file.');
  }
  const start = new TextDecoder(encoding).decode(head).trimStart().slice(0, 200).toLowerCase();
  if (start.startsWith('<!doctype') || start.startsWith('<html') || start.startsWith('<?xml')) {
    throw new ImportError(
      'web_page',
      'This is a web page, not a report. The download link may have expired.',
    );
  }
  const delimiter = detectDelimiter(new TextDecoder(encoding).decode(head));
  return {
    sheets: [],
    async *open(_sheet, progress) {
      const reader = new CsvReader(delimiter);
      for await (const text of decodeText(file, encoding, progress)) {
        const rows = reader.push(text);
        if (rows.length > 0) yield rows;
      }
      const rest = reader.end();
      if (rest.length > 0) yield rest;
      if (reader.unterminated) {
        throw new ImportError(
          'cut_off',
          'The file stops in the middle of a line. Download it again.',
        );
      }
    },
  };
}

/** Some exports wrap IDs as ="123" so Excel keeps every digit. */
const unwrap = (text: string): string => /^="(.*)"$/s.exec(text.trim())?.[1] ?? text;

/** The way tables are read everywhere: open once, then stream any sheet. */
export const openTable = openFile;

const isBlank = (cells: readonly string[]): boolean => cells.every((c) => c.trim() === '');

export function mapColumns(format: FormatSpec, headers: readonly string[]): Mapping {
  const keys = headers.map(headerKey);
  const mapping: Mapping = {};
  const used = new Set<number>();
  for (const field of FIELDS) {
    for (const name of format.columns[field] ?? []) {
      const at = keys.findIndex((k, i) => !used.has(i) && k === headerKey(name));
      if (at >= 0) {
        mapping[field] = at;
        used.add(at);
        break;
      }
    }
  }
  return mapping;
}

function scoreFormat(format: FormatSpec, headers: readonly string[]): number {
  const keys = new Set(headers.map(headerKey));
  if (format.never?.some((n) => keys.has(headerKey(n)))) return 0;
  const mapping = mapColumns(format, headers);
  const required = REQUIRED.filter((f) => mapping[f] !== undefined).length;
  const telltale = format.telltale.filter((t) => keys.has(headerKey(t))).length;
  return required * 2 + Object.keys(mapping).length * 0.5 + telltale * 3;
}

/** The header is the line whose cells name the most known columns. */
function findHeader(rows: readonly SourceRow[]): number {
  const known = new Set<string>();
  for (const f of FORMATS) {
    for (const names of Object.values(f.columns)) for (const n of names) known.add(headerKey(n));
    for (const n of f.telltale) known.add(headerKey(n));
  }
  let best = -1;
  let bestScore = 1;
  rows.slice(0, HEADER_SEARCH).forEach((row, i) => {
    const score = row.cells.filter((c) => known.has(headerKey(c))).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  if (best >= 0) return best;
  // Nothing is recognised. Take the first line as wide as the table and with no numbers in it.
  const width = Math.max(
    ...rows.slice(0, HEADER_SEARCH).map((r) => r.cells.filter((c) => c !== '').length),
    0,
  );
  return rows.findIndex(
    (r) =>
      r.cells.filter((c) => c !== '').length >= Math.max(3, width * 0.8) &&
      r.cells.every((c) => c === '' || !/^[\d.,$€£%-]+$/.test(c.trim())),
  );
}

function rangeIn(lines: readonly string[], order: DateOrder): { from: Day; to: Day } | null {
  for (const line of lines) {
    const found: Day[] = [];
    const pattern =
      /\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9}\.? \d{1,2}, \d{4}|\d{1,2} [A-Za-z]{3,9}\.? \d{4}|\d{1,2}[/.]\d{1,2}[/.]\d{4}/g;
    for (const m of line.matchAll(pattern)) {
      const day = parseDay(m[0], order);
      if (day) found.push(day);
    }
    const [from, to] = found;
    if (from && to && from <= to) return { from, to };
  }
  return null;
}

function periodFrom(
  fileName: string,
  format: FormatSpec | undefined,
): { from: Day; to: Day } | null {
  const match = format?.periodInName?.exec(fileName);
  const from = parseDay(match?.[1] ?? '', 'ymd');
  const to = parseDay(match?.[2] ?? '', 'ymd');
  return from && to && from <= to ? { from, to } : null;
}

/** Looks at the start of a file and works out what it is. Reads nothing it doesn't need. */
export async function inspect(
  file: Blob,
  fileName: string,
  options: { sheet?: string; formatId?: string; mappings?: ReadonlyMap<string, Mapping> } = {},
): Promise<Inspection> {
  const { sheets, open } = await openFile(file);
  let best: Inspection | null = null;
  for (const sheet of options.sheet ? [options.sheet] : sheets.length > 0 ? sheets : [null]) {
    const rows: SourceRow[] = [];
    try {
      for await (const batch of open(sheet)) {
        rows.push(...batch);
        if (rows.length >= SAMPLE_ROWS) break;
      }
    } catch (error) {
      // A cut-off file still gets inspected, so the person sees what it was. Reading it reports the problem.
      if (rows.length < 2)
        throw error instanceof XlsxError ? new ImportError('bad_xlsx', error.message) : error;
    }
    const at = findHeader(rows);
    const header = rows[at];
    if (!header) continue;
    const headers = header.cells.map((c) => c.replace(/\s+/g, ' ').trim());
    const candidates = FORMATS.map((format) => ({ format, score: scoreFormat(format, headers) }))
      .filter((c) => c.score >= 4)
      .sort((a, b) => b.score - a.score);
    const chosen = options.formatId
      ? FORMATS.find((f) => f.id === options.formatId)
      : candidates[0]?.format;
    const signature = headers.map(headerKey).join('|');
    const mapping = options.mappings?.get(signature) ?? (chosen ? mapColumns(chosen, headers) : {});
    const body = rows.slice(at + 1).filter((r) => !isBlank(r.cells));
    const column = (field: Field): string[] => {
      const index = mapping[field];
      return index === undefined
        ? []
        : body.map((r) => r.cells[index] ?? '').filter((c) => !isEmptyCell(c));
    };
    const dates = [...column('day'), ...column('week'), ...column('startDay')];
    const dateOrder = dates.length > 0 ? inferDateOrder(dates) : 'ymd';
    const preamble = rows
      .slice(0, at)
      .map((r) =>
        r.cells
          .filter((c) => c.trim() !== '')
          .join(' ')
          .trim(),
      )
      .filter(Boolean);
    const costHeader = mapping.cost === undefined ? '' : (headers[mapping.cost] ?? '');
    const currency =
      column('currency')
        .map((c) => c.trim().toUpperCase())
        .find((c) => /^[A-Z]{3}$/.test(c)) ??
      currencyIn(costHeader) ??
      column('cost')
        .map(currencyIn)
        .find((c) => c !== null) ??
      preamble.map(currencyIn).find((c) => c !== null) ??
      null;
    const inspection: Inspection = {
      fileName,
      bytes: file.size,
      sheets,
      sheet,
      candidates,
      headerRow: header.row,
      headers,
      signature,
      mapping,
      missing: missingFields(mapping),
      preview: body.slice(0, 8).map((r) => headers.map((_, i) => r.cells[i] ?? '')),
      preamble,
      range:
        rangeIn(preamble, dateOrder ?? chosen?.dateOrder ?? 'mdy') ?? periodFrom(fileName, chosen),
      currency,
      decimalMark: inferDecimalMark([...column('cost'), ...column('sales'), ...column('orders')]),
      dateOrder,
      grain: grainOf(mapping),
      advice: Object.entries(chosen?.advice ?? {})
        .filter(([field]) => mapping[field as Field] === undefined)
        .map(([, text]) => text),
      caution: chosen?.caution?.((field) => headers[mapping[field] ?? -1] ?? '') ?? null,
    };
    if (!best || (inspection.candidates[0]?.score ?? 0) > (best.candidates[0]?.score ?? 0))
      best = inspection;
  }
  if (!best) {
    throw new ImportError(
      'no_table',
      'No table was found in this file. It may be an empty report.',
    );
  }
  return best;
}

/** Lines with their own day or week can be split by date. Lines that share one period can't. */
const grainOf = (mapping: Mapping): 'day' | 'period' =>
  mapping.day === undefined && mapping.week === undefined ? 'period' : 'day';

export function missingFields(mapping: Mapping): Field[] {
  return REQUIRED.filter((f) => mapping[f] === undefined);
}

const MAX_TERM = 500;
// Control characters have no place in names and would break keys built from them.
const clean = (text: string): string =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const TOTAL_WORDS = /^(?:total|totals|grand total|total:.*|total -.*|summary|gesamt|totale?)$/i;

/** Reads the whole file in batches. Every line ends up accepted, rejected with a reason, or counted as a summary. */
export async function* readReport(
  file: Blob,
  options: ReadOptions,
): AsyncGenerator<Batch, ReadSummary> {
  const missing = missingFields(options.mapping);
  if (missing.length > 0) {
    throw new ImportError(
      'missing_columns',
      `Choose a column for ${missing.map((f) => FIELD_NAMES[f].toLowerCase()).join(', ')}.`,
    );
  }
  const { open } = await openFile(file);
  const { format, mapping, decimalMark, dateOrder, range } = options;
  const hasDay =
    mapping.day !== undefined ||
    mapping.week !== undefined ||
    mapping.startDay !== undefined ||
    mapping.period !== undefined;
  if (!hasDay && !range) {
    throw new ImportError('no_dates', 'This report has no dates. Enter the period it covers.');
  }
  const cell = (cells: readonly string[], field: Field): string => {
    const index = mapping[field];
    return index === undefined ? '' : clean(unwrap(cells[index] ?? ''));
  };
  const width = Math.max(...Object.values(mapping)) + 1;

  let rows = 0;
  let accepted = 0;
  let rejected = 0;
  let summaryRows = 0;
  let from: Day | null = null;
  let to: Day | null = null;
  let costMicros = 0;
  let stated: number | null = null;
  let share = 0;
  let noOrders = true;
  let wide = 0;

  const readRow = (cells: readonly string[]): Fact | string | null => {
    const term = cell(cells, 'term');
    const campaign = cell(cells, 'campaign');
    const first = clean(cells.find((c) => c.trim() !== '') ?? '');
    // A campaign may well be called "Total - Tea", so a line only counts as a total when it names no campaign or search.
    const nameless = isEmptyCell(term) || isEmptyCell(campaign);
    if (
      nameless &&
      (format.isSummary?.(cells) || TOTAL_WORDS.test(first) || TOTAL_WORDS.test(term))
    ) {
      const total = parseScaled(cell(cells, 'cost'), decimalMark, 6);
      // An account total also covers campaigns with no search terms, so it is not what the lines add up to.
      if (total !== null && !isEmptyCell(cell(cells, 'cost')) && !/account/i.test(first)) {
        stated = Math.max(stated ?? 0, total);
      }
      return null;
    }
    if (/^(?:©|\(c\)|copyright|@\d{4} )/i.test(first) || /Microsoft Corporation/.test(first)) {
      return null;
    }
    const filled = cells.filter((c) => c.trim() !== '').length;
    if (cells.length < width && filled < Object.keys(mapping).length / 2) {
      return 'The line is cut short. The export may not have finished.';
    }
    if (term === '') return 'There is no search term.';
    if (term.length > MAX_TERM) return `The search term is longer than ${MAX_TERM} characters.`;
    if (campaign === '') return 'There is no campaign name.';

    const other = parseScaled(cell(cells, 'salesOther'), decimalMark, 6);
    if (other === null || other < 0) return `${FIELD_NAMES.salesOther} is not a number.`;
    const numbers: Record<string, number> = {};
    for (const [field, places] of [
      ['impressions', 0],
      ['clicks', 0],
      ['cost', 6],
      ['orders', 3],
      ['sales', 6],
    ] as const) {
      const raw = cell(cells, field);
      const value = parseScaled(raw, decimalMark, places);
      if (value === null) return `${FIELD_NAMES[field]} is not a number: "${raw.slice(0, 40)}".`;
      if (value < 0) return `${FIELD_NAMES[field]} is below zero: "${raw.slice(0, 40)}".`;
      numbers[field] = value;
    }
    const { impressions = 0, clicks = 0, cost = 0, orders = 0, sales = 0 } = numbers;
    if (mapping.impressions !== undefined && impressions > 0 && clicks > impressions) {
      return `There are more clicks (${clicks}) than impressions (${impressions}).`;
    }

    let day: Day;
    let days = 1;
    if (mapping.day !== undefined) {
      const raw = cell(cells, 'day');
      const parsed = parseDay(raw, dateOrder);
      if (!parsed)
        return raw === '' ? 'There is no date.' : `The date can't be read: "${raw.slice(0, 40)}".`;
      day = parsed;
    } else if (mapping.week !== undefined) {
      const raw = cell(cells, 'week');
      const parsed = parseDay(raw, dateOrder);
      if (!parsed)
        return raw === '' ? 'There is no week.' : `The week can't be read: "${raw.slice(0, 40)}".`;
      // The first and last week of a report are often cut short by its date range.
      const sunday = addDays(parsed, 6);
      day = range && parsed < range.from ? range.from : parsed;
      const end = range && sunday > range.to ? range.to : sunday;
      if (end < day) return 'This week is outside the period of the report.';
      days = spanDays(day, end);
    } else if (mapping.startDay !== undefined) {
      const raw = cell(cells, 'startDay');
      const start = parseDay(raw, dateOrder);
      if (!start)
        return raw === ''
          ? 'There is no start date.'
          : `The start date can't be read: "${raw.slice(0, 40)}".`;
      const endText = cell(cells, 'endDay');
      const end = mapping.endDay === undefined ? start : parseDay(endText, dateOrder);
      if (!end) return `The end date can't be read: "${endText.slice(0, 40)}".`;
      if (end < start) return 'The end date is before the start date.';
      day = start;
      days = spanDays(start, end);
    } else if (mapping.period !== undefined) {
      const raw = cell(cells, 'period');
      const found = rangeIn([raw], dateOrder);
      if (!found)
        return raw === ''
          ? 'There is no date range.'
          : `The date range can't be read: "${raw.slice(0, 40)}".`;
      day = found.from;
      days = spanDays(found.from, found.to);
    } else {
      day = range?.from ?? '';
      days = spanDays(range?.from ?? '', range?.to ?? '');
    }

    const currency = cell(cells, 'currency').toUpperCase();
    if (/^[A-Z]{3}$/.test(currency) && currency !== options.currency) {
      return `This line is in ${currency}, but the account uses ${options.currency}.`;
    }
    const written = currencyIn(cell(cells, 'cost'));
    if (written && written !== options.currency) {
      return `This line is in ${written}, but the account uses ${options.currency}.`;
    }
    const rawTarget = cell(cells, 'target') || cell(cells, 'targetExpression');
    const matchType: MatchType = format.matchType(cell(cells, 'matchType'), rawTarget);
    const target = format.cleanTarget?.(rawTarget) ?? rawTarget;
    return {
      platform: format.platform,
      account: options.account,
      currency: options.currency,
      adProduct: cell(cells, 'adProduct') || format.adProduct,
      day,
      days,
      campaign,
      adGroup: cell(cells, 'adGroup'),
      target: isEmptyCell(target) ? '' : target,
      matchType,
      term,
      impressions,
      clicks,
      costMicros: cost,
      ordersMilli: orders,
      salesMicros: sales + other,
    };
  };

  const source = open(options.sheet ?? null, (n) => (share = n));
  try {
    for await (const chunk of source) {
      options.signal?.throwIfAborted();
      const facts: Fact[] = [];
      const lines: number[] = [];
      const rejects: Reject[] = [];
      for (const { row, cells } of chunk) {
        if (row <= options.headerRow || isBlank(cells)) continue;
        rows++;
        if (rows > MAX_ROWS) {
          throw new ImportError(
            'too_many_rows',
            `This file has more than ${MAX_ROWS.toLocaleString('en-US')} rows. Export a shorter date range.`,
          );
        }
        if (cells.length > width + 40) wide++;
        const result = readRow(cells);
        if (result === null) summaryRows++;
        else if (typeof result === 'string') {
          rejected++;
          rejects.push({ row, reason: result, text: cells.map(clean).join(' | ').slice(0, 300) });
        } else {
          accepted++;
          facts.push(result);
          lines.push(row);
          costMicros += result.costMicros;
          if (result.ordersMilli > 0) noOrders = false;
          const end = addDays(result.day, result.days - 1);
          if (from === null || result.day < from) from = result.day;
          if (to === null || end > to) to = end;
        }
      }
      options.onProgress?.(share, rows);
      yield { facts, rows: lines, rejects };
    }
  } catch (error) {
    if (error instanceof XlsxError) throw new ImportError('bad_xlsx', error.message);
    throw error;
  }

  const warnings: string[] = [];
  const readShare = rows > 0 ? accepted / Math.max(rows - summaryRows, 1) : 0;
  if (rows === 0)
    throw new ImportError('no_rows', 'The report has column names but no lines under them.');
  if (accepted === 0)
    throw new ImportError(
      'nothing_read',
      'None of the lines could be read. Check that each column is matched to the right field.',
    );
  if (readShare < 0.95)
    warnings.push(`${rejected} of ${rows - summaryRows} lines could not be read.`);
  if (stated !== null) {
    const gap = Math.abs((stated as number) - costMicros);
    // Platforms keep low-volume searches out of the lines but count them in the total.
    if (gap > Math.max(20_000, costMicros * 0.005)) {
      warnings.push(
        'The lines add up to less or more than the total in the file. Some searches may be hidden by the platform, or the export may be incomplete.',
      );
    }
  }
  if (noOrders)
    warnings.push('No line has an order. Check that the right conversion column was exported.');
  if (wide > 0) warnings.push(`${wide} lines have more cells than the header.`);
  return {
    grain: grainOf(mapping),
    rows,
    accepted,
    rejected,
    summaryRows,
    from,
    to,
    costMicros,
    statedCostMicros: stated,
    warnings,
  };
}

/**
 * Lines of a summary report show the first and last day each search was active, not the period asked for.
 * Every line is given the period of the whole report, so a search seen on one day isn't mistaken for daily data.
 */
export function withReportPeriod(facts: readonly Fact[], summary: ReadSummary): Fact[] {
  if (summary.grain === 'day' || !summary.from || !summary.to) return [...facts];
  const day = summary.from;
  const days = spanDays(summary.from, summary.to);
  return facts.map((f) => ({ ...f, day, days }));
}

/** Reads a whole report into memory. For small files and tests; large imports use the batches. */
export async function readAll(
  file: Blob,
  options: ReadOptions,
): Promise<{ facts: Fact[]; rows: number[]; rejects: Reject[]; summary: ReadSummary }> {
  const facts: Fact[] = [];
  const rows: number[] = [];
  const rejects: Reject[] = [];
  const reader = readReport(file, options);
  for (;;) {
    const step = await reader.next();
    if (step.done)
      return { facts: withReportPeriod(facts, step.value), rows, rejects, summary: step.value };
    facts.push(...step.value.facts);
    rows.push(...step.value.rows);
    rejects.push(...step.value.rejects);
  }
}
