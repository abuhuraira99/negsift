import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createApp, takeSeed } from '../packages/api/src/index.ts';
import { openDb } from '../packages/api/src/node.ts';

/**
 * Prepares the demo workspace before the site is built: the rows for the visitor's database, and the
 * answers each screen asks for, so the screens can show before that database has loaded.
 */
const out = resolve(import.meta.dirname, '../apps/web/public/demo');
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/clients`, { recursive: true });

const db = await openDb(undefined, 'memory://');
let session: string | null = null;
const app = createApp({
  db,
  limits: false,
  accounts: false,
  session: { read: () => session, write: (_c, token) => void (session = token) },
  onError: (error) => console.error(error),
});
const call = async (path: string, body?: unknown): Promise<unknown> => {
  const response = await app.request(`http://local/api${path}`, {
    ...(body
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.json();
};
let total = 0;
const put = (name: string, value: unknown): void => {
  const text = JSON.stringify(value);
  total += gzipSync(text).length;
  writeFileSync(`${out}/${name}`, text);
};

await call('/sample', { today: new Date().toISOString().slice(0, 10) });
const [agency] = await db.query<{ id: string }>('select id from agencies');
if (!agency) throw new Error('The demo workspace is missing.');
put('seed.json', await takeSeed(db, agency.id));

const me = await call('/me');
const { clients } = (await call('/clients')) as {
  clients: { id: string; accounts: { id: string }[] }[];
};
put('start.json', { '/me': me, '/clients': { clients }, '/team': await call('/team') });
for (const client of clients) {
  const base = `/clients/${client.id}`;
  const paths = [
    `${base}/queue?status=open,recommended,approved,snoozed`,
    ...[
      'findings',
      'imports',
      'mappings',
      'exports',
      'results',
      'reports',
      'rules',
      'log',
      'log/check',
      'checks',
      'scorecard',
      'audit',
    ].map((p) => `${base}/${p}`),
    ...client.accounts.map((a) => `${base}/exports/preview/${a.id}`),
  ];
  const answers: Record<string, unknown> = {};
  for (const path of paths) answers[path] = await call(path);
  const { reports } = answers[`${base}/reports`] as { reports: { id: string }[] };
  for (const { id } of reports)
    answers[`${base}/reports/${id}`] = await call(`${base}/reports/${id}`);
  put(`clients/${client.id}.json`, answers);
}
await db.close();
console.log(`Demo data ready, ${Math.round(total / 1000)} KB compressed`);
