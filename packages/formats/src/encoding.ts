/** Works out how a text file is encoded from its first bytes, then decodes it piece by piece. */

export type Encoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252';

export function detectEncoding(head: Uint8Array): Encoding {
  if (head[0] === 0xff && head[1] === 0xfe) return 'utf-16le';
  if (head[0] === 0xfe && head[1] === 0xff) return 'utf-16be';
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) return 'utf-8';
  // UTF-16 without a mark: plain Latin text has a zero in every other byte.
  let evenZeros = 0;
  let oddZeros = 0;
  const probe = Math.min(head.length, 4096);
  for (let i = 0; i < probe; i++) {
    if (head[i] !== 0) continue;
    if (i % 2) oddZeros++;
    else evenZeros++;
  }
  if (oddZeros > probe * 0.2) return 'utf-16le';
  if (evenZeros > probe * 0.2) return 'utf-16be';
  try {
    // A character cut in half at the end of the sample is fine; anything else wrong is not UTF-8.
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

/** Binary files have control bytes that never appear in a text export. */
export function looksBinary(head: Uint8Array, encoding: Encoding): boolean {
  if (encoding.startsWith('utf-16')) return false;
  let odd = 0;
  for (const b of head)
    if (b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 27)) odd++;
  return odd > head.length * 0.01;
}

const CHUNK = 1 << 18;

export async function* decodeText(
  blob: Blob,
  encoding: Encoding,
  onProgress?: (share: number) => void,
): AsyncGenerator<string> {
  const decoder = new TextDecoder(encoding);
  for (let at = 0; at < blob.size; at += CHUNK) {
    const bytes = new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer());
    const last = at + CHUNK >= blob.size;
    const text = decoder.decode(bytes, { stream: !last });
    onProgress?.(Math.min(1, (at + bytes.length) / blob.size));
    if (text) yield text;
  }
}
