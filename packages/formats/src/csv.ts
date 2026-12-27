export type Delimiter = ',' | '\t' | ';' | '|';

/** One line of a source file. `row` is the line number a person sees when they open it in Excel. */
export interface SourceRow {
  readonly row: number;
  readonly cells: readonly string[];
}

/** Longest field accepted. A quote that never closes would otherwise swallow the whole file. */
const MAX_FIELD = 100_000;

/** Reads delimited text in pieces of any size. Follows RFC 4180, and tolerates bare quotes and any line ending. */
export class CsvReader {
  #delimiter: string;
  #field = '';
  #cells: string[] = [];
  #quoted = false;
  #wasQuoted = false;
  #pendingQuote = false;
  #skipLf = false;
  #row = 1;
  #started = false;
  /** True when the file ended inside a quoted field, which means it was cut off. */
  unterminated = false;

  constructor(delimiter: Delimiter) {
    this.#delimiter = delimiter;
  }

  push(text: string): SourceRow[] {
    const out: SourceRow[] = [];
    let i = 0;
    if (!this.#started) {
      this.#started = true;
      if (text.charCodeAt(0) === 0xfeff) i = 1;
    }
    const n = text.length;
    let from = i;
    const take = (end: number): void => {
      if (end > from) this.#field += text.slice(from, end);
      if (this.#field.length > MAX_FIELD) {
        throw new Error(
          `Row ${this.#row} has a cell longer than ${MAX_FIELD.toLocaleString('en-US')} characters. A quote mark may be missing.`,
        );
      }
    };
    while (i < n) {
      const c = text[i];
      if (this.#pendingQuote) {
        this.#pendingQuote = false;
        if (c === '"') {
          this.#field += '"';
          i++;
          from = i;
          continue;
        }
        this.#quoted = false;
        from = i;
      }
      if (this.#quoted) {
        const next = text.indexOf('"', i);
        if (next === -1) {
          take(n);
          from = n;
          break;
        }
        take(next);
        this.#pendingQuote = true;
        i = next + 1;
        from = i;
        continue;
      }
      if (this.#skipLf) {
        this.#skipLf = false;
        if (c === '\n') {
          i++;
          from = i;
          continue;
        }
      }
      if (c === '"' && this.#field === '' && from === i && !this.#wasQuoted) {
        this.#quoted = true;
        this.#wasQuoted = true;
        i++;
        from = i;
      } else if (c === this.#delimiter) {
        take(i);
        this.#endField();
        i++;
        from = i;
      } else if (c === '\n' || c === '\r') {
        take(i);
        this.#endField();
        out.push({ row: this.#row, cells: this.#cells });
        this.#row++;
        this.#cells = [];
        if (c === '\r') this.#skipLf = true;
        i++;
        from = i;
      } else i++;
    }
    if (!this.#quoted) take(n);
    return out;
  }

  end(): SourceRow[] {
    this.unterminated = this.#quoted && !this.#pendingQuote;
    this.#pendingQuote = false;
    if (this.#field === '' && this.#cells.length === 0 && !this.#wasQuoted) return [];
    this.#endField();
    const cells = this.#cells;
    this.#cells = [];
    return [{ row: this.#row, cells }];
  }

  #endField(): void {
    this.#cells.push(this.#field);
    this.#field = '';
    this.#wasQuoted = false;
  }
}

/** Picks the delimiter that splits the sample into the most consistent table. */
export function detectDelimiter(sample: string): Delimiter {
  let best: Delimiter = ',';
  let bestScore = -1;
  for (const delimiter of ['\t', ',', ';', '|'] as const) {
    const rows = new CsvReader(delimiter).push(sample.slice(0, 65_536)).slice(0, 40);
    const counts = new Map<number, number>();
    for (const r of rows)
      if (r.cells.length > 1) counts.set(r.cells.length, (counts.get(r.cells.length) ?? 0) + 1);
    for (const [width, count] of counts) {
      const score = count * Math.min(width, 30);
      if (score > bestScore) {
        bestScore = score;
        best = delimiter;
      }
    }
  }
  return best;
}

const needsQuotes = (value: string, delimiter: string): boolean =>
  value.includes(delimiter) || /["\r\n]/.test(value) || /^\s|\s$/.test(value);

export function writeCsv(
  rows: readonly (readonly string[])[],
  options: { delimiter?: Delimiter; bom?: boolean } = {},
): string {
  const delimiter = options.delimiter ?? ',';
  const body = rows
    .map((cells) =>
      cells
        .map((c) => (needsQuotes(c, delimiter) ? `"${c.replaceAll('"', '""')}"` : c))
        .join(delimiter),
    )
    .join('\r\n');
  return `${options.bom ? '\ufeff' : ''}${body}\r\n`;
}
