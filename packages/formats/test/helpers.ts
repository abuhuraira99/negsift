import { inspect, readAll, XlsxReader } from '../src/index.ts';
import type { ExportFile, Inspection, ReadOptions } from '../src/index.ts';

export const blobOf = (data: string | Uint8Array): Blob => new Blob([data as BlobPart]);

/** Inspects a file and reads it with whatever the inspection found, as the import screen does by default. */
export async function importAll(
  data: string | Uint8Array,
  name = 'report.csv',
  over: Partial<ReadOptions> = {},
): Promise<{ found: Inspection } & Awaited<ReturnType<typeof readAll>>> {
  const file = blobOf(data);
  const found = await inspect(file, name);
  const format = found.candidates[0]?.format;
  if (!format) throw new Error('format not recognised');
  const result = await readAll(file, {
    format,
    mapping: found.mapping,
    headerRow: found.headerRow,
    sheet: found.sheet,
    currency: found.currency ?? 'USD',
    account: 'Test',
    decimalMark: found.decimalMark ?? '.',
    dateOrder: found.dateOrder ?? format.dateOrder,
    range: found.range,
    ...over,
  });
  return { found, ...result };
}

/** A file as readable text, so golden files can be reviewed in a diff. */
export async function asText(file: ExportFile): Promise<string> {
  if (!file.name.endsWith('.xlsx'))
    return new TextDecoder('utf-8', { ignoreBOM: true })
      .decode(file.bytes)
      .replaceAll('\ufeff', '[BOM]')
      .replaceAll('\r\n', '\n');
  const book = await XlsxReader.open(blobOf(file.bytes));
  let out = '';
  for (const sheet of book.sheets) {
    out += `## ${sheet.name}\n`;
    for await (const batch of book.rows(sheet))
      for (const r of batch) out += `${r.cells.join('\t')}\n`;
  }
  return out;
}
