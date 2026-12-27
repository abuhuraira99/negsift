import { Inflate } from 'fflate';
import type { SourceRow } from './csv.ts';

/**
 * A streaming reader for .xlsx files. Only one sheet is unpacked at a time and rows come out in
 * batches, so a report with hundreds of thousands of rows never sits in memory as a whole.
 */

export class XlsxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XlsxError';
  }
}

interface Entry {
  readonly name: string;
  readonly method: number;
  readonly packed: number;
  readonly size: number;
  readonly offset: number;
}

export interface SheetInfo {
  readonly name: string;
  readonly path: string;
}

/** Limits on what a file may unpack to. A small upload must not be able to fill the memory. */
const MAX_UNPACKED = 1_500_000_000;
const MAX_SHARED = 400_000_000;
const MAX_ENTRIES = 2_000;
const PIECE = 1 << 17;

const bytesOf = async (blob: Blob, from: number, to: number): Promise<Uint8Array> =>
  new Uint8Array(await blob.slice(from, to).arrayBuffer());

async function readDirectory(blob: Blob): Promise<Map<string, Entry>> {
  const tailStart = Math.max(0, blob.size - 65_557);
  const tail = await bytesOf(blob, tailStart, blob.size);
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new XlsxError('This Excel file is incomplete. Download it again.');
  const view = new DataView(tail.buffer, tail.byteOffset + end);
  const count = view.getUint16(10, true);
  const size = view.getUint32(12, true);
  const offset = view.getUint32(16, true);
  if (count > MAX_ENTRIES)
    throw new XlsxError('This Excel file has too many parts to be a report.');
  const dir = await bytesOf(blob, offset, offset + size);
  const dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const decoder = new TextDecoder();
  const entries = new Map<string, Entry>();
  let at = 0;
  let unpacked = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > dir.length || dv.getUint32(at, true) !== 0x02014b50) {
      throw new XlsxError('This Excel file is damaged. Download it again.');
    }
    if (dv.getUint16(at + 8, true) & 1) {
      throw new XlsxError('This Excel file is password protected. Save a copy without a password.');
    }
    const nameLength = dv.getUint16(at + 28, true);
    const name = decoder.decode(dir.subarray(at + 46, at + 46 + nameLength));
    const entry = {
      name,
      method: dv.getUint16(at + 10, true),
      packed: dv.getUint32(at + 20, true),
      size: dv.getUint32(at + 24, true),
      offset: dv.getUint32(at + 42, true),
    };
    unpacked += entry.size;
    if (unpacked > MAX_UNPACKED)
      throw new XlsxError('This Excel file unpacks to more than 1.5 GB.');
    entries.set(name.replace(/^\//, ''), entry);
    at += 46 + nameLength + dv.getUint16(at + 30, true) + dv.getUint16(at + 32, true);
  }
  return entries;
}

/** The one table inside a plain zip, or null when the file is a workbook. */
export async function unzipSingle(blob: Blob, wanted: RegExp, limit: number): Promise<Blob | null> {
  const entries = await readDirectory(blob);
  if (entries.has('xl/workbook.xml')) return null;
  const tables = [...entries.values()].filter(
    (e) => wanted.test(e.name) && !e.name.startsWith('__MACOSX'),
  );
  const [entry] = tables;
  if (!entry) return null;
  if (tables.length > 1)
    throw new XlsxError(
      'This zip has several reports in it. Unzip it and import them one at a time.',
    );
  if (entry.size > limit)
    throw new XlsxError(`The report in this zip is larger than ${limit / 1_000_000} MB.`);
  const parts: BlobPart[] = [];
  for await (const bytes of unpack(blob, entry)) parts.push(bytes as BlobPart);
  return new Blob(parts);
}

/** Unpacks one part of the archive as text, a piece at a time. */
async function* textOf(
  blob: Blob,
  entry: Entry,
  onProgress?: (share: number) => void,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  for await (const bytes of unpack(blob, entry, onProgress)) {
    const text = decoder.decode(bytes, { stream: true });
    if (text) yield text;
  }
  const rest = decoder.decode();
  if (rest) yield rest;
}

async function* unpack(
  blob: Blob,
  entry: Entry,
  onProgress?: (share: number) => void,
): AsyncGenerator<Uint8Array> {
  const head = await bytesOf(blob, entry.offset, entry.offset + 30);
  if (head.length < 30) throw new XlsxError('This Excel file is incomplete. Download it again.');
  const dv = new DataView(head.buffer, head.byteOffset);
  const start = entry.offset + 30 + dv.getUint16(26, true) + dv.getUint16(28, true);
  const stop = start + entry.packed;
  let ready: Uint8Array[] = [];
  let seen = 0;
  const accept = (data: Uint8Array): void => {
    seen += data.length;
    // The declared size can lie, so what actually comes out is counted too.
    if (seen > Math.max(entry.size, 1024) * 1.01 + 1024) {
      throw new XlsxError('This Excel file is not what it claims to be, so it was not read.');
    }
    ready.push(data);
  };
  if (entry.method !== 0 && entry.method !== 8) {
    throw new XlsxError('This Excel file uses a compression type that is not supported.');
  }
  const inflate = entry.method === 8 ? new Inflate(accept) : null;
  for (let at = start; at < stop; at += PIECE) {
    const piece = await bytesOf(blob, at, Math.min(at + PIECE, stop));
    const final = at + PIECE >= stop;
    if (inflate) inflate.push(piece, final);
    else accept(piece);
    onProgress?.((at + piece.length - start) / entry.packed);
    const out = ready;
    ready = [];
    for (const bytes of out) if (bytes.length > 0) yield bytes;
  }
}

async function readAll(blob: Blob, entry: Entry | undefined, limit = 50_000_000): Promise<string> {
  if (!entry) return '';
  if (entry.size > limit)
    throw new XlsxError('This Excel file has an unusually large settings part.');
  let text = '';
  for await (const piece of textOf(blob, entry)) text += piece;
  return text;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function unescapeXml(text: string): string {
  if (!text.includes('&') && !text.includes('_x')) return text;
  return text
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, code: string) => {
      if (code[0] !== '#') return ENTITIES[code] ?? whole;
      const point =
        code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
    })
    .replace(/_x([0-9A-F]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

const attribute = (tag: string, name: string): string | undefined => {
  const match = new RegExp(`(?:^|\\s)(?:\\w+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? undefined : unescapeXml(value);
};

/** Joins the text runs inside a string item. Phonetic guides are not part of the value. */
function runText(xml: string): string {
  const clean = xml.includes('rPh')
    ? xml.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, '')
    : xml;
  let out = '';
  for (const m of clean.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g))
    out += unescapeXml(m[1] ?? '');
  return out;
}

const BUILT_IN_DATES = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57,
]);

const isDateFormat = (code: string): boolean =>
  /[dmyhs]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, '')) && !/^general$/i.test(code);

function readStyles(xml: string): boolean[] {
  const custom = new Map<number, boolean>();
  for (const m of xml.matchAll(/<(?:\w+:)?numFmt\s([^>]*?)\/?>/g)) {
    const tag = m[1] ?? '';
    custom.set(
      Number(attribute(tag, 'numFmtId')),
      isDateFormat(attribute(tag, 'formatCode') ?? ''),
    );
  }
  const block = /<(?:\w+:)?cellXfs[\s\S]*?<\/(?:\w+:)?cellXfs>/.exec(xml)?.[0] ?? '';
  return [...block.matchAll(/<(?:\w+:)?xf\s([^>]*?)\/?>/g)].map((m) => {
    const id = Number(attribute(m[1] ?? '', 'numFmtId') ?? 0);
    return custom.get(id) ?? BUILT_IN_DATES.has(id);
  });
}

/** Excel's day number as ISO text. Excel counts a 29 February 1900 that never happened. */
export function excelDay(serial: number, from1904: boolean): string {
  const days = Math.floor(serial);
  const epochDay = from1904 ? days - 24_107 : days < 60 ? days - 25_568 : days - 25_569;
  const date = new Date(epochDay * 86_400_000);
  return Number.isNaN(date.getTime()) ? String(serial) : date.toISOString().slice(0, 10);
}

function columnIndex(ref: string): number {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const code = ref.charCodeAt(i);
    if (code < 65 || code > 90) break;
    n = n * 26 + code - 64;
  }
  return n - 1;
}

export class XlsxReader {
  readonly sheets: readonly SheetInfo[];
  readonly #blob: Blob;
  readonly #entries: Map<string, Entry>;
  readonly #dates: boolean[];
  readonly #from1904: boolean;
  #shared: string[] | null = null;

  private constructor(
    blob: Blob,
    entries: Map<string, Entry>,
    sheets: SheetInfo[],
    dates: boolean[],
    from1904: boolean,
  ) {
    this.#blob = blob;
    this.#entries = entries;
    this.sheets = sheets;
    this.#dates = dates;
    this.#from1904 = from1904;
  }

  static async open(blob: Blob): Promise<XlsxReader> {
    const entries = await readDirectory(blob);
    const workbook = await readAll(blob, entries.get('xl/workbook.xml'));
    if (!workbook) throw new XlsxError('This is a zip file, but not an Excel workbook.');
    const rels = new Map<string, string>();
    for (const m of (await readAll(blob, entries.get('xl/_rels/workbook.xml.rels'))).matchAll(
      /<(?:\w+:)?Relationship\s([^>]*?)\/?>/g,
    )) {
      const tag = m[1] ?? '';
      const target = attribute(tag, 'Target') ?? '';
      rels.set(
        attribute(tag, 'Id') ?? '',
        target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`,
      );
    }
    const sheets: SheetInfo[] = [];
    for (const m of workbook.matchAll(/<(?:\w+:)?sheet\s([^>]*?)\/?>/g)) {
      const tag = m[1] ?? '';
      const id = /(?:^|\s)\w+:id\s*=\s*["']([^"']*)["']/.exec(tag)?.[1] ?? '';
      const path = rels.get(id) ?? `xl/worksheets/sheet${sheets.length + 1}.xml`;
      if (entries.has(path))
        sheets.push({ name: attribute(tag, 'name') ?? `Sheet ${sheets.length + 1}`, path });
    }
    if (sheets.length === 0) throw new XlsxError('This Excel file has no sheets with data.');
    const dates = readStyles(await readAll(blob, entries.get('xl/styles.xml')));
    const from1904 = /date1904\s*=\s*["'](?:1|true)["']/.test(workbook);
    return new XlsxReader(blob, entries, sheets, dates, from1904);
  }

  async #sharedStrings(): Promise<string[]> {
    if (this.#shared) return this.#shared;
    const list: string[] = [];
    const entry = [...this.#entries.values()].find((e) =>
      /^\/?xl\/sharedStrings\.xml$/i.test(e.name),
    );
    if (entry) {
      if (entry.size > MAX_SHARED)
        throw new XlsxError('This Excel file holds too much text to read. Export it as CSV.');
      let rest = '';
      let prefix: string | null = null;
      for await (const piece of textOf(this.#blob, entry)) {
        rest += piece;
        prefix ??= prefixOf(rest, 'sst');
        let at = 0;
        for (;;) {
          const open = findTag(rest, `<${prefix}si`, at);
          if (open < 0) break;
          const tagEnd = rest.indexOf('>', open);
          if (tagEnd < 0) break;
          if (rest[tagEnd - 1] === '/') {
            list.push('');
            at = tagEnd + 1;
            continue;
          }
          const close = rest.indexOf(`</${prefix}si>`, tagEnd);
          if (close < 0) break;
          list.push(runText(rest.slice(tagEnd + 1, close)));
          at = rest.indexOf('>', close) + 1;
        }
        rest = rest.slice(at);
      }
    }
    this.#shared = list;
    return list;
  }

  /** Rows of one sheet as text, in batches. Blank rows are skipped but still counted. */
  async *rows(sheet: SheetInfo, onProgress?: (share: number) => void): AsyncGenerator<SourceRow[]> {
    const entry = this.#entries.get(sheet.path);
    if (!entry) return;
    const shared = await this.#sharedStrings();
    let rest = '';
    let previous = 0;
    let sawEnd = false;
    let prefix: string | null = null;
    for await (const piece of textOf(this.#blob, entry, onProgress)) {
      rest += piece;
      prefix ??= prefixOf(rest, 'worksheet');
      const out: SourceRow[] = [];
      let at = 0;
      for (;;) {
        const open = findTag(rest, `<${prefix}row`, at);
        if (open < 0) break;
        const tagEnd = rest.indexOf('>', open);
        if (tagEnd < 0) break;
        const row = Number(attribute(rest.slice(open, tagEnd), 'r')) || previous + 1;
        if (rest[tagEnd - 1] === '/') {
          previous = row;
          at = tagEnd + 1;
          continue;
        }
        const close = rest.indexOf(`</${prefix}row>`, tagEnd);
        if (close < 0) break;
        const cells = this.#cells(rest.slice(tagEnd + 1, close), shared);
        previous = row;
        if (cells.some((c) => c !== '')) out.push({ row, cells });
        at = rest.indexOf('>', close) + 1;
      }
      if (rest.includes(`</${prefix}sheetData>`)) sawEnd = true;
      // Keep the tail that may hold half a row, and nothing else.
      rest = at > 0 ? rest.slice(at) : rest;
      if (out.length > 0) yield out;
    }
    if (!sawEnd && previous > 0) {
      throw new XlsxError(
        `This Excel file stops in the middle of row ${previous + 1}. Download it again.`,
      );
    }
  }

  #cells(xml: string, shared: readonly string[]): string[] {
    const cells: string[] = [];
    const pattern = /<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
    let index = -1;
    for (let m = pattern.exec(xml); m; m = pattern.exec(xml)) {
      const tag = m[1] ?? '';
      const ref = / r="([A-Z]+)\d+"/.exec(tag)?.[1];
      index = ref ? columnIndex(ref) : index + 1;
      if (index > 16_384) break;
      while (cells.length < index) cells.push('');
      cells[index] = this.#value(tag, m[2] ?? '', shared);
    }
    return cells;
  }

  #value(tag: string, body: string, shared: readonly string[]): string {
    const type = / t="(\w+)"/.exec(tag)?.[1] ?? 'n';
    if (type === 'inlineStr') return runText(body);
    const raw = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
    if (raw === undefined) return '';
    if (type === 's') return shared[Number(raw)] ?? '';
    if (type === 'str') return unescapeXml(raw);
    if (type === 'b') return raw === '1' ? 'TRUE' : 'FALSE';
    if (type === 'e') return '';
    if (type === 'd') return raw.slice(0, 10);
    const style = Number(/ s="(\d+)"/.exec(tag)?.[1] ?? -1);
    if (style >= 0 && this.#dates[style]) return excelDay(Number(raw), this.#from1904);
    return raw;
  }
}

/** Some writers put a namespace prefix on every tag. The root tag shows which one. */
const prefixOf = (text: string, root: string): string =>
  new RegExp(`<(\\w+:)${root}[\\s>]`).exec(text)?.[1] ?? '';

/** Finds an opening tag, ignoring longer names that start the same way. */
function findTag(text: string, tag: string, from: number): number {
  for (let hit = text.indexOf(tag, from); hit >= 0; hit = text.indexOf(tag, hit + 1)) {
    const after = text.charCodeAt(hit + tag.length);
    if (Number.isNaN(after)) return -1;
    if (after === 62 || after === 47 || after <= 32) return hit;
  }
  return -1;
}
