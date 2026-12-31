import { addDays, DEFAULT_SETTINGS, forShop, weekStart } from '@negsift/engine';
import type { Day, Fact, Platform } from '@negsift/engine';
import { readExtra, readStructure } from '@negsift/formats';
import {
  AGENCY_NAME,
  amazonFiles,
  buildWorld,
  CLIENTS,
  reportFile,
  settingsFor,
  setupFile,
  simulate,
  trackingFiles,
} from '@negsift/sample';
import type { AccountSpec, ClientSpec, SampleFile, UploadedChange, World } from '@negsift/sample';
import { runAnalysis } from './analysis.ts';
import { saveExtra } from './checks.ts';
import { asAgency } from './db.ts';
import type { Db, Role, Scope, Sql } from './db.ts';
import { decide, getQueue } from './decisions.ts';
import { ApiError, notFound } from './errors.ts';
import { createExport, markUploaded } from './exports.ts';
import { insertFacts, saveSetup } from './imports.ts';
import { createReport, updateReport } from './reports.ts';
import { newToken } from './security.ts';

const SEED = 'window';
const WEEKS_BEFORE = 8;
const WEEKS_AFTER = 2;

/** One demo person per role, so a visitor can see the product through each pair of eyes. */
export const SAMPLE_PEOPLE: readonly { readonly role: Role; readonly name: string }[] = [
  { role: 'owner', name: 'Rowan Ellery' },
  { role: 'approver', name: 'Imke Vasser' },
  { role: 'analyst', name: 'Tobiah Quill' },
  { role: 'client', name: 'Marlo Finch' },
];

const worlds = new Map<string, World>();
const worldFor = (client: ClientSpec, account: AccountSpec): World => {
  const key = `${client.slug}/${account.label}`;
  let world = worlds.get(key);
  if (!world) worlds.set(key, (world = buildWorld(client, account, SEED)));
  return world;
};

/** Writes whole weeks at once, one import record per week, leaving the same rows a real import would. */
async function insertWeeks(
  tx: Sql,
  scope: Scope,
  clientId: string,
  accountId: string,
  world: World,
  facts: readonly Fact[],
): Promise<void> {
  const weeks = [...Map.groupBy(facts, (f) => weekStart(f.day)).entries()].sort(([a], [b]) =>
    a < b ? -1 : 1,
  );
  const template = reportFile(world, facts.slice(0, 1)).name;
  const { platform } = world.account;
  const imports = weeks.map(([monday, list], n) => ({
    n,
    from: monday,
    to: addDays(monday, 6),
    name: template.replace(/\d{4}-\d{2}-\d{2}/, addDays(monday, 6)),
    hash: `sample-${newToken()}`,
    bytes: list.length * 160,
    rows: list.length,
    cost: list.reduce((sum, f) => sum + f.costMicros, 0),
  }));
  const made = await tx.query<{ id: string; name: string }>(
    `insert into imports (agency_id, client_id, account_id, kind, status, format_id, file_name, file_hash, bytes, grain, range_from, range_to, products, rows, accepted, cost_micros, created_by, created_at)
     select $1, $2, $3, 'report', 'ready', $4, r.name, r.hash, r.bytes, $5, r."from", r."to", $6, r.rows, r.rows, r.cost, $7, r."to"::timestamp at time zone 'UTC' + interval '18 hours'
     from jsonb_to_recordset($8::jsonb) as r(n int, "from" date, "to" date, name text, hash text, bytes bigint, rows int, cost bigint) order by r.n returning id, file_name as name`,
    [
      scope.agencyId,
      clientId,
      accountId,
      FORMAT[platform],
      world.account.grain === 1 ? 'day' : 'period',
      [facts[0]?.adProduct ?? ''],
      scope.userId,
      JSON.stringify(imports),
    ],
  );
  const ids = new Map(imports.map((i) => [i.n, made.find((m) => m.name === i.name)?.id]));
  await insertFacts(
    tx,
    scope.agencyId,
    clientId,
    accountId,
    weeks.flatMap(([, list], n) =>
      list.map((fact, i) => ({ importId: ids.get(n) ?? '', row: i + 2, fact })),
    ),
  );
}

const FORMAT: Record<Platform, string> = {
  amazon: 'amazon-unified',
  walmart: 'walmart-keyword',
  google: 'google-search-terms',
  microsoft: 'microsoft-search-terms',
};

export interface SampleOptions {
  /** The visitor's date. History ends on the last full week before it. */
  readonly today: Day;
  readonly expiresAt?: string | null;
  readonly onProgress?: (done: number, total: number, label: string) => void;
}

/**
 * Builds the sample agency by using the product: it imports ten weeks of files, approves some of what was
 * suggested after week eight, uploads it, and imports two more weeks that react to those changes.
 */
export async function createSample(
  db: Db,
  options: SampleOptions,
): Promise<{ agencyId: string; userId: string }> {
  const historyEnd = addDays(weekStart(options.today), -1);
  const start = addDays(historyEnd, -7 * (WEEKS_BEFORE + WEEKS_AFTER) + 1);
  const changeDay = addDays(start, 7 * WEEKS_BEFORE - 1);
  const total = CLIENTS.length;

  const { agencyId, people } = await db.transaction(async (tx) => {
    const [agency] = await tx.query<{ id: string }>(
      'insert into agencies (name, is_sample, expires_at) values ($1, true, $2) returning id',
      [AGENCY_NAME, options.expiresAt ?? null],
    );
    if (!agency) throw new Error('sample not created');
    const made: { role: Role; id: string; name: string }[] = [];
    for (const p of SAMPLE_PEOPLE) {
      const [user] = await tx.query<{ id: string }>(
        'insert into users (email, name, password_hash) values ($1, $2, $3) returning id',
        [
          // No password can ever match this, so sample people can't be signed in to.
          `${p.role}-${newToken().slice(0, 12)}@sample.invalid`,
          p.name,
          'none$0$$',
        ],
      );
      if (user) made.push({ role: p.role, id: user.id, name: p.name });
    }
    return { agencyId: agency.id, people: made };
  });
  const person = (role: Role): { id: string; name: string } =>
    people.find((p) => p.role === role) ?? { id: '', name: '' };
  const scopeOf = (role: Role, at?: string): Scope => ({
    agencyId,
    userId: person(role).id,
    userName: person(role).name,
    role,
    clientIds: [],
    ...(at ? { at } : {}),
  });

  const clientIds: string[] = [];
  for (const [n, spec] of CLIENTS.entries()) {
    options.onProgress?.(n, total, spec.name);
    await asAgency(db, scopeOf('owner'), async (tx) => {
      const [client] = await tx.query<{ id: string }>(
        'insert into clients (agency_id, name, sells, settings) values ($1, $2, $3, $4) returning id',
        [agencyId, spec.name, spec.sells, JSON.stringify(settingsFor(spec, DEFAULT_SETTINGS))],
      );
      if (!client) throw new Error('sample client not created');
      clientIds.push(client.id);
      const analyst = scopeOf('analyst', `${changeDay}T18:10:00Z`);
      const approver = scopeOf('approver', `${changeDay}T19:25:00Z`);
      const accounts: { id: string; world: World }[] = [];
      const lines: Fact[] = [];
      for (const a of spec.accounts) {
        const [row] = await tx.query<{ id: string }>(
          'insert into accounts (agency_id, client_id, platform, label, currency, time_zone) values ($1, $2, $3, $4, $5, $6) returning id',
          [agencyId, client.id, a.platform, a.label, a.currency, a.timeZone],
        );
        if (!row) throw new Error('sample account not created');
        const world = worldFor(spec, a);
        accounts.push({ id: row.id, world });
        const facts = simulate(world, { from: start, days: 7 * WEEKS_BEFORE, seed: SEED });
        await insertWeeks(tx, analyst, client.id, row.id, world, facts);
        for (const f of facts) lines.push({ ...f, account: row.id });
        await importSetup(tx, analyst, client.id, row.id, setupFile(world));
      }
      await runAnalysis(tx, analyst, client.id, lines);

      // Last month's decisions: about half of the clearest suggestions were approved.
      const queue = await getQueue(tx, client.id, ['open']);
      const chosen = queue
        .filter(
          (q, i) =>
            q.confidence >= 0.95 &&
            i % 2 === 0 &&
            !(q.data.action.type === 'keyword' && q.data.action.campaign === ''),
        )
        .slice(0, 12);
      const refused = queue.filter((q) => !chosen.includes(q) && q.kind === 'bid').slice(0, 1);
      if (chosen.length > 0)
        await decide(
          tx,
          analyst,
          client.id,
          chosen.map((q) => q.id),
          { type: 'recommend' },
        );
      if (chosen.length > 0)
        await decide(
          tx,
          approver,
          client.id,
          chosen.map((q) => q.id),
          { type: 'approve' },
        );
      if (refused.length > 0)
        await decide(
          tx,
          approver,
          client.id,
          refused.map((q) => q.id),
          { type: 'reject', reason: 'Client is changing prices next month' },
        );
      const changes = new Map<string, UploadedChange[]>();
      for (const { id } of accounts) {
        const mine = chosen.filter((q) => q.account_id === id);
        if (mine.length === 0) continue;
        const made = await createExport(tx, approver, client.id, id, changeDay);
        await markUploaded(tx, approver, client.id, made.id, changeDay);
        await tx.query('update exports set created_at = $2 where id = $1', [
          made.id,
          `${changeDay}T19:40:00Z`,
        ]);
        changes.set(
          id,
          mine.map((q) => ({ action: q.data.action, on: changeDay })),
        );
      }
      for (const { id, world } of accounts) {
        const later = simulate(world, {
          from: addDays(changeDay, 1),
          days: 7 * WEEKS_AFTER,
          seed: SEED,
          jumpFrom: addDays(historyEnd, -6),
          changes: changes.get(id) ?? [],
        });
        await insertWeeks(
          tx,
          scopeOf('analyst', `${historyEnd}T18:55:00Z`),
          client.id,
          id,
          world,
          later,
        );
        for (const f of later) lines.push({ ...f, account: id });
        await importSetup(
          tx,
          scopeOf('analyst', `${historyEnd}T19:00:00Z`),
          client.id,
          id,
          setupFile(
            world,
            (changes.get(id) ?? []).map((c) => c.action),
          ),
        );
      }
      for (const { id, world } of accounts) {
        const own = lines.filter((f) => f.account === id);
        const files =
          world.account.platform === 'amazon'
            ? amazonFiles(world, own, historyEnd)
            : world.account.pmax
              ? trackingFiles(world, own, historyEnd)
              : {};
        for (const file of Object.values(files) as SampleFile[]) {
          const read = await readExtra(new Blob([file.bytes as BlobPart]));
          if (!read) throw new Error(`sample file was not readable: ${file.name}`);
          await saveExtra(tx, scopeOf('analyst', `${historyEnd}T19:05:00Z`), client.id, {
            accountId: forShop(read.extra.kind) ? null : id,
            fileName: file.name,
            extra: read.extra,
          });
        }
      }
      if (n === 0) {
        await tx.query(
          `insert into rules (agency_id, client_id, name, effect, conditions) values ($1, $2, 'Clear waste over $20', 'ready', $3)`,
          [
            agencyId,
            client.id,
            JSON.stringify({
              kinds: ['block'],
              minSpend: { micros: 20_000_000, currency: 'USD' },
              maxOrders: 0,
              minConfidence: 0.95,
            }),
          ],
        );
      }
      // A monthly budget for the first two clients, so the scorecard has a course to hold.
      if (n < 2) {
        const budgets = Object.fromEntries(
          accounts.map(({ id }, i) => {
            const month = lines
              .filter((f) => f.account === id && f.day > addDays(historyEnd, -28))
              .reduce((sum, f) => sum + f.costMicros, 0);
            return [id, Math.round((month * (i === 0 ? 0.92 : 1.15)) / 1e7) * 1e7];
          }),
        );
        await tx.query(
          `update clients set settings = settings || jsonb_build_object('budgets', $2::jsonb) where id = $1`,
          [client.id, JSON.stringify(budgets)],
        );
      }
      await runAnalysis(tx, scopeOf('analyst'), client.id, lines);
      if (n < 2) {
        const report = await createReport(
          tx,
          scopeOf('approver'),
          client.id,
          addDays(changeDay, 1),
          historyEnd,
          { name: AGENCY_NAME, logo: null, is_sample: true },
        );
        await updateReport(tx, scopeOf('approver'), client.id, report.id, {
          notes: {
            next: 'We keep an eye on the searches below. Most need another week or two of clicks before a decision is fair.',
          },
          publish: true,
        });
      }
    });
  }
  options.onProgress?.(total, total, '');
  await db.transaction(async (tx) => {
    for (const p of people) {
      await tx.query(
        'insert into memberships (agency_id, user_id, role, client_ids) values ($1, $2, $3, $4)',
        [agencyId, p.id, p.role, p.role === 'client' ? clientIds.slice(0, 1) : []],
      );
    }
  });
  return { agencyId, userId: person('owner').id };
}

async function importSetup(
  tx: Sql,
  scope: Scope,
  clientId: string,
  accountId: string,
  file: SampleFile,
): Promise<void> {
  const structure = await readStructure(new Blob([file.bytes as BlobPart]));
  if (!structure) throw new Error('sample setup was not readable');
  await saveSetup(tx, scope, clientId, {
    accountId,
    fileName: file.name,
    fileHash: `sample-${newToken()}`,
    bytes: file.bytes.length,
    entities: structure.entities,
  });
}

async function sampleWorld(
  tx: Sql,
  clientId: string,
  accountId: string,
): Promise<{ world: World; last: Day; changes: UploadedChange[] }> {
  const [row] = await tx.query<{ client: string; label: string; last: string | null }>(
    `select c.name as client, a.label, (select max(range_to)::text from imports i where i.account_id = a.id and i.kind = 'report' and i.status = 'ready') as last
     from accounts a join clients c on c.id = a.client_id where a.client_id = $1 and a.id = $2`,
    [clientId, accountId],
  );
  const client = CLIENTS.find((c) => c.name === row?.client);
  const account = client?.accounts.find((a) => a.label === row?.label);
  if (!row) throw notFound('The ad account');
  if (!client || !account || !row.last)
    throw new ApiError(
      422,
      'not_sample',
      'These files only exist for the clients that came with the demo.',
    );
  const changes = await tx.query<UploadedChange>(
    `select i.action, e.uploaded_on::text as on from export_items i join exports e on e.id = i.export_id
     where e.client_id = $1 and e.account_id = $2 and e.kind = 'changes' and e.uploaded_on is not null
       and not exists (select 1 from exports u where u.undoes = e.id and u.uploaded_on is not null)`,
    [clientId, accountId],
  );
  return { world: worldFor(client, account), last: row.last, changes };
}

/** The report the platform would offer a week later, reacting to whatever has been uploaded. */
export async function nextReport(
  tx: Sql,
  clientId: string,
  accountId: string,
): Promise<SampleFile> {
  const { world, last, changes } = await sampleWorld(tx, clientId, accountId);
  return reportFile(
    world,
    simulate(world, { from: addDays(last, 1), days: 7, seed: SEED, changes }),
  );
}

export async function currentSetup(
  tx: Sql,
  clientId: string,
  accountId: string,
): Promise<SampleFile> {
  const { world, changes } = await sampleWorld(tx, clientId, accountId);
  return setupFile(
    world,
    changes.map((c) => c.action),
  );
}
