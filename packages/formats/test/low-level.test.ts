import ExcelJS from 'exceljs';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CsvReader, detectDelimiter, writeCsv } from '../src/csv.ts';
import { decodeText, detectEncoding, looksBinary } from '../src/encoding.ts';
import {
  currencyIn,
  inferDateOrder,
  inferDecimalMark,
  parseDay,
  parseScaled,
} from '../src/values.ts';
import { excelDay, XlsxError, XlsxReader } from '../src/xlsx-read.ts';
import { writeXlsx } from '../src/xlsx-write.ts';

const readAll = (text: string, sizes: number[] = [text.length || 1]): string[][] => {
  const reader = new CsvReader(',');
  const rows = [];
  let at = 0;
  for (let i = 0; at < text.length; i++) {
    const size = Math.max(1, sizes[i % sizes.length] ?? 1);
    rows.push(...reader.push(text.slice(at, at + size)));
    at += size;
  }
  rows.push(...reader.end());
  return rows.map((r) => [...r.cells]);
};

describe('csv', () => {
  it('reads back anything it writes, however the text is cut up', () => {
    const cell = fc.string({
      unit: fc.constantFrom('a', ',', '"', '\n', '\r', ' ', 'é', '\t', '='),
    });
    const table = fc.array(fc.array(cell, { minLength: 2, maxLength: 4 }), {
      minLength: 1,
      maxLength: 6,
    });
    fc.assert(
      fc.property(
        table,
        fc.array(fc.integer({ min: 1, max: 9 }), { minLength: 1 }),
        (rows, sizes) => {
          expect(readAll(writeCsv(rows), sizes)).toEqual(rows);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('counts rows the way a spreadsheet does', () => {
    const reader = new CsvReader(',');
    const rows = [...reader.push('a,b\r\n"two\nlines",x\r\n\r\nlast,row'), ...reader.end()];
    expect(rows.map((r) => r.row)).toEqual([1, 2, 3, 4]);
  });

  it('keeps bare quotes inside a field', () => {
    expect(readAll('6" pipe,ok\n')).toEqual([['6" pipe', 'ok']]);
  });

  it('notices a file cut off inside a quoted field', () => {
    const reader = new CsvReader(',');
    reader.push('a,"half');
    reader.end();
    expect(reader.unterminated).toBe(true);
  });

  it('gives up on a quote that never closes', () => {
    expect(() => readAll(`a,"${'x'.repeat(120_000)}`)).toThrow(/quote mark/);
  });

  it('finds the delimiter', () => {
    expect(detectDelimiter('a;b;c\n1,5;2,5;3\n')).toBe(';');
    expect(detectDelimiter('Report title\nJan 1, 2026\na\tb\tc\n1\t2\t3\n4\t5\t6\n')).toBe('\t');
    expect(detectDelimiter('a,b\n1,2\n')).toBe(',');
  });
});

describe('encodings', () => {
  const text = 'Suchbegriff,Klicks\nhundebett größe,3\n';
  const utf16 = (bom: boolean): Uint8Array => {
    const body = new Uint8Array(Buffer.from(text, 'utf16le'));
    return bom ? new Uint8Array([0xff, 0xfe, ...body]) : body;
  };
  const cases: [string, Uint8Array, string][] = [
    ['UTF-8', new TextEncoder().encode(text), 'utf-8'],
    ['UTF-8 with a mark', new TextEncoder().encode(`\ufeff${text}`), 'utf-8'],
    ['UTF-16 with a mark', utf16(true), 'utf-16le'],
    ['UTF-16 without a mark', utf16(false), 'utf-16le'],
    ['Windows-1252', new Uint8Array(Buffer.from(text, 'latin1')), 'windows-1252'],
  ];
  it.each(cases)('decodes %s', async (_, bytes, expected) => {
    const encoding = detectEncoding(bytes);
    expect(encoding).toBe(expected);
    let out = '';
    for await (const piece of decodeText(new Blob([bytes as BlobPart]), encoding)) out += piece;
    expect(out).toBe(text);
  });

  it('spots binary files', () => {
    expect(looksBinary(new Uint8Array([0x25, 0x50, 0, 0, 1, 2, 3]), 'utf-8')).toBe(true);
    expect(looksBinary(new TextEncoder().encode(text), 'utf-8')).toBe(false);
  });
});

describe('numbers', () => {
  it.each([
    ['1,234.56', '.', 1_234_560_000],
    ['1.234,56', ',', 1_234_560_000],
    ['$0.10', '.', 100_000],
    ['US$1,000', '.', 1_000_000_000],
    ['12,5 €', ',', 12_500_000],
    ['1 234,50', ',', 1_234_500_000],
    ['(3.20)', '.', -3_200_000],
    ['-0.00', '.', 0],
    ['--', '.', 0],
    ['1.5E-3', '.', 1_500],
    ['.75', '.', 750_000],
    ['12%', '.', 12_000_000],
    ['Rs.8707.78', '.', 8_707_780_000],
    ['Rs. 1,08,707.78', '.', 108_707_780_000],
    ['45,50 kr.', ',', 45_500_000],
    ['R 12.50', '.', 12_500_000],
  ] as const)('reads %s', (text, mark, expected) => {
    expect(parseScaled(text, mark, 6)).toBe(expected);
  });

  it.each(['abc', 'free shipping', '1.2.3', '< 10%', '12-05-2026', '1e999'])(
    'refuses %s',
    (text) => {
      expect(parseScaled(text, '.', 6)).toBeNull();
    },
  );

  it('never loses a cent', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10 ** 11 }), (cents) => {
        const text = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
        expect(parseScaled(text, '.', 6)).toBe(cents * 10_000);
        expect(parseScaled(text.replace('.', ','), ',', 6)).toBe(cents * 10_000);
      }),
    );
  });

  it('works out the decimal mark only from evidence', () => {
    expect(inferDecimalMark(['1,234', '12'])).toBeNull();
    expect(inferDecimalMark(['1,234', '3,5'])).toBe(',');
    expect(inferDecimalMark(['1,234.50'])).toBe('.');
    expect(inferDecimalMark(['1.234.567'])).toBe(',');
    expect(inferDecimalMark(['0,125'])).toBe(',');
    expect(inferDecimalMark(['Rs.8707.78', 'Rs.12.10'])).toBe('.');
    expect(inferDecimalMark(['45,50 kr.'])).toBe(',');
  });

  it('reads a currency only when it is certain', () => {
    expect(currencyIn('$5')).toBeNull();
    expect(currencyIn('CA$5')).toBe('CAD');
    expect(currencyIn('Spend (GBP)')).toBe('GBP');
    expect(currencyIn('5,00 €')).toBe('EUR');
  });
});

describe('dates', () => {
  it.each([
    ['2026-12-01', 'mdy', '2026-12-01'],
    ['12/01/2026', 'mdy', '2026-12-01'],
    ['12/01/2026', 'dmy', '2026-01-12'],
    ['Dec 01, 2026', 'mdy', '2026-12-01'],
    ['December 1, 2026', 'mdy', '2026-12-01'],
    ['Tue, Dec 1, 2026', 'mdy', '2026-12-01'],
    ['1 Dec 2026', 'dmy', '2026-12-01'],
    ['01-Dec-26', 'dmy', '2026-12-01'],
    ['01.12.2026', 'dmy', '2026-12-01'],
    ['20261201', 'ymd', '2026-12-01'],
    ['2026-12-01T00:00:00Z', 'ymd', '2026-12-01'],
  ] as const)('reads %s as %s', (text, order, expected) => {
    expect(parseDay(text, order)).toBe(expected);
  });

  it.each(['31/02/2026', 'yesterday', '13/13/2026', ''])('refuses %s', (text) => {
    expect(parseDay(text, 'dmy')).toBeNull();
  });

  it('says when day and month cannot be told apart', () => {
    expect(inferDateOrder(['03/04/2026', '05/06/2026'])).toBeNull();
    expect(inferDateOrder(['03/04/2026', '25/06/2026'])).toBe('dmy');
    expect(inferDateOrder(['03/04/2026', '06/25/2026'])).toBe('mdy');
  });
});

describe('xlsx', () => {
  const blob = (bytes: Uint8Array | ArrayBuffer): Blob => new Blob([bytes as BlobPart]);
  const read = async (b: Blob, sheet = 0): Promise<{ row: number; cells: readonly string[] }[]> => {
    const reader = await XlsxReader.open(b);
    const info = reader.sheets[sheet];
    if (!info) throw new Error('no sheet');
    const rows = [];
    for await (const batch of reader.rows(info)) rows.push(...batch);
    return rows;
  };

  it('reads a workbook written by another library', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Report');
    sheet.addRow(['Date', 'Term & "more"', 'Spend', 'Empty', 'Flag']);
    const row = sheet.addRow([new Date(Date.UTC(2026, 11, 1)), 'größe <b>', 1234.5, null, true]);
    row.getCell(1).numFmt = 'mmm dd, yyyy';
    sheet.addRow([]);
    sheet.addRow([{ richText: [{ text: 'rich ' }, { text: 'text', font: { bold: true } }] }]);
    book.addWorksheet('Second').addRow(['x']);
    const file = blob((await book.xlsx.writeBuffer()) as ArrayBuffer);
    expect(await read(file)).toEqual([
      { row: 1, cells: ['Date', 'Term & "more"', 'Spend', 'Empty', 'Flag'] },
      { row: 2, cells: ['2026-12-01', 'größe <b>', '1234.5', '', 'TRUE'] },
      { row: 4, cells: ['rich text'] },
    ]);
    expect(await read(file, 1)).toEqual([{ row: 1, cells: ['x'] }]);
  });

  it('reads a workbook that streams without shared strings', async () => {
    const { PassThrough } = await import('node:stream');
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (c: Buffer) => chunks.push(c));
    const book = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out });
    const sheet = book.addWorksheet('S');
    for (let i = 0; i < 5000; i++) sheet.addRow([`term ${i}`, i]).commit();
    await book.commit();
    const rows = await read(blob(new Uint8Array(Buffer.concat(chunks))));
    expect(rows).toHaveLength(5000);
    expect(rows[4999]).toEqual({ row: 5000, cells: ['term 4999', '4999'] });
  });

  it('writes workbooks another library can open, with text kept as text', async () => {
    const bytes = writeXlsx([
      {
        name: 'Sponsored Products Campaigns',
        rows: [
          ['Keyword Text', 'Bid'],
          ['=1+1', { number: '0.75' }],
          [' a<b>&"c" ', null],
        ],
      },
    ]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes.buffer as ArrayBuffer);
    const sheet = book.getWorksheet('Sponsored Products Campaigns');
    expect(sheet?.getCell('A2').value).toBe('=1+1');
    expect(sheet?.getCell('A2').type).toBe(ExcelJS.ValueType.String);
    expect(sheet?.getCell('B2').value).toBe(0.75);
    expect(sheet?.getCell('A3').value).toBe(' a<b>&"c" ');
    expect(await read(blob(bytes))).toHaveLength(3);
  });

  it('refuses files that are cut short, not workbooks, or bigger than they claim', async () => {
    const good = writeXlsx([{ name: 'a', rows: [['x'], ['y'.repeat(5000)]] }]);
    await expect(read(blob(good.slice(0, good.length - 40)))).rejects.toThrow(XlsxError);
    const lying = good.slice();
    const view = new DataView(lying.buffer);
    for (let i = 0; i < lying.length - 4; i++) {
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 10, true);
    }
    await expect(read(blob(lying))).rejects.toThrow(XlsxError);
  });

  it('converts Excel day numbers in both date systems', () => {
    expect(excelDay(1, false)).toBe('1900-01-01');
    expect(excelDay(61, false)).toBe('1900-03-01');
    expect(excelDay(46357, false)).toBe('2026-12-01');
    expect(excelDay(46357 - 1462, true)).toBe('2026-12-01');
  });
});
