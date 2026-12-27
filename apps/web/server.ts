import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { createApp } from '@negsift/api';
import { cookieSession, openDb } from '@negsift/api/node';

/**
 * Serves the screens and the API from one process.
 *
 * PORT          where to listen (5181)
 * DATABASE_URL  a Postgres address. Without it, data goes to a folder and nothing needs installing.
 * DATA_DIR      that folder (.data/db)
 * HTTPS=1       set when a proxy in front adds HTTPS, so cookies are marked secure
 * TRUST_PROXY=1 set when exactly one proxy in front adds the visitor to x-forwarded-for, so rate limits see real visitors.
 *               Only the last address is used, because a visitor can write anything before it
 */
const port = Number(process.env.PORT ?? 5181);
const files = join(import.meta.dirname, 'dist', 'server');
const https = process.env.HTTPS === '1';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
};

const db = await openDb(process.env.DATABASE_URL, process.env.DATA_DIR ?? '.data/db');
const app = createApp({
  db,
  session: cookieSession(https),
  address: (c) =>
    (process.env.TRUST_PROXY === '1'
      ? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()
      : undefined) ??
    getConnInfo(c).remote.address ??
    'unknown',
  onError: (error) => console.error(error),
});

app.get('*', async (c, next) => {
  const path = decodeURIComponent(new URL(c.req.url).pathname);
  if (path.startsWith('/api/')) return next();
  if (path === '/app') return c.redirect('/app/');
  const target = normalize(join(files, path.endsWith('/') ? `${path}index.html` : path));
  // A path with dots in it must not climb out of the folder.
  if (!target.startsWith(files + sep)) return c.notFound();
  const found = await stat(target).catch(() => null);
  if (!found?.isFile()) return c.notFound();
  c.header('Content-Type', TYPES[extname(target)] ?? 'application/octet-stream');
  c.header(
    'Cache-Control',
    path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  );
  c.header(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  );
  if (https) c.header('Strict-Transport-Security', 'max-age=31536000');
  return c.body(await readFile(target));
});

const server = serve({ fetch: app.fetch, port }, () => {
  console.log(`Negsift is open at http://localhost:${port}`);
  console.log(
    process.env.DATABASE_URL
      ? 'Using Postgres'
      : 'Using a local folder. Set DATABASE_URL to use Postgres',
  );
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close();
    void db.close().finally(() => process.exit(0));
  });
}
