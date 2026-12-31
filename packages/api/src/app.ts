import { addDays, DEFAULT_SETTINGS, formatDay, previewRule, ruleProblem } from '@negsift/engine';
import type { Fact } from '@negsift/engine';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { eachFact, evidenceStart, getRules, load, runAnalysis } from './analysis.ts';
import { fixList, getAudit } from './audit.ts';
import { getChecks, removeExtra, saveExtra } from './checks.ts';
import { asAgency } from './db.ts';
import type { Db, Role, Scope, Sql } from './db.ts';
import { decide, edit, getQueue, sourceRows, STATUS } from './decisions.ts';
import type { Status } from './decisions.ts';
import { ApiError, notFound } from './errors.ts';
import {
  createExport,
  createUndo,
  discardExport,
  fromBase64,
  getExport,
  listExports,
  markUploaded,
  previewExport,
} from './exports.ts';
import {
  addRows,
  beginImport,
  finishImport,
  listImports,
  removeImport,
  saveSetup,
} from './imports.ts';
import { checkLog, readLog, record } from './log.ts';
import { createReport, getReport, listReports, updateReport } from './reports.ts';
import { getResults } from './results.ts';
import { getScorecard, markScore } from './scorecard.ts';
import { createSample, currentSetup, nextReport } from './sample.ts';
import { plantSeed } from './seed.ts';
import type { Seed } from './seed.ts';
import {
  allow,
  can,
  checkPassword,
  hashPassword,
  newToken,
  RateLimiter,
  sha256,
} from './security.ts';
import type { Right } from './security.ts';
import * as check from './validate.ts';

const SESSION_DAYS = 14;
/** Room for the sample itself and a large file or two. */
const SAMPLE_ROWS = 400_000;

/** How the session travels. Cookies on a server; a plain header when the API runs inside the visitor's browser. */
export interface SessionTransport {
  read(c: Context): string | null;
  write(c: Context, token: string | null, maxAgeSeconds: number): void;
}

export interface AppOptions {
  readonly db: Db;
  readonly session: SessionTransport;
  /** The caller's address, for rate limits. */
  readonly address?: (c: Context) => string;
  /** Off when the API only serves one visitor in their own browser. */
  readonly limits?: boolean;
  /** The most report lines the store can hold, when it has such a limit. */
  readonly rowLimit?: number;
  readonly accounts?: boolean;
  readonly passwordIterations?: number;
  readonly onSampleProgress?: (done: number, total: number, label: string) => void;
  /** A demo workspace worked out earlier. Without one, it is built on the spot. */
  readonly seed?: () => Promise<Seed | null>;
  readonly onError?: (error: unknown) => void;
}

interface Person extends Scope {
  readonly agency: {
    readonly name: string;
    readonly logo: string | null;
    readonly is_sample: boolean;
  };
}

type Env = { Variables: { person: Person } };

export function createApp(options: AppOptions): Hono<Env> {
  const { db } = options;
  const app = new Hono<Env>();
  const signIns = new RateLimiter(10, 15 * 60_000);
  const samples = new RateLimiter(6, 60 * 60_000);
  const requests = new RateLimiter(600, 60_000);
  const address = (c: Context): string => options.address?.(c) ?? 'local';
  const limit = (limiter: RateLimiter, key: string): void => {
    if (options.limits !== false) limiter.check(key);
  };

  app.use(
    secureHeaders({
      strictTransportSecurity: false,
      crossOriginResourcePolicy: 'same-origin',
      referrerPolicy: 'same-origin',
      xFrameOptions: 'DENY',
    }),
  );
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    limit(requests, address(c));
    // A browser always says where a request comes from. Another site can't make one that changes anything.
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const site = c.req.header('sec-fetch-site');
      const origin = c.req.header('origin');
      const foreign = site
        ? site !== 'same-origin' && site !== 'none'
        : origin
          ? new URL(origin).host !== (c.req.header('host') ?? new URL(c.req.url).host)
          : false;
      if (foreign) throw new ApiError(403, 'other_site', 'This request came from another website.');
    }
    await next();
  });
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 40_000_000,
      onError: () => {
        throw new ApiError(413, 'too_big', 'That is too much data for one request.');
      },
    }),
  );

  app.onError((error, c) => {
    if (error instanceof ApiError)
      return c.json(
        { error: { code: error.code, message: error.message, ...error.extra } },
        error.status,
      );
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      return c.json(
        {
          error: {
            code: 'invalid',
            message: issue?.message ?? 'Something in the request is not right.',
            field: issue?.path.join('.'),
          },
        },
        422,
      );
    }
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      return c.json(
        { error: { code: 'exists', message: 'There is already one with that name.' } },
        409,
      );
    }
    options.onError?.(error);
    return c.json(
      {
        error: {
          code: 'server',
          message: 'Something went wrong on our side. Nothing was changed.',
        },
      },
      500,
    );
  });
  app.notFound((c) =>
    c.json({ error: { code: 'not_found', message: 'There is nothing at this address.' } }, 404),
  );

  const body = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> => {
    let data: unknown;
    try {
      data = await c.req.json();
    } catch {
      throw new ApiError(400, 'not_json', 'The request could not be read.');
    }
    return schema.parse(data);
  };

  async function startSession(c: Context, userId: string, agencyId: string): Promise<void> {
    const token = newToken();
    await db.query(
      'insert into sessions (token_hash, user_id, agency_id, expires_at) values ($1, $2, $3, now() + make_interval(days => $4))',
      [await sha256(token), userId, agencyId, SESSION_DAYS],
    );
    options.session.write(c, token, SESSION_DAYS * 86_400);
  }

  /** Adds a person. Someone who was removed from their agency has nothing left to sign in to, so they start again. */
  async function addUser(
    tx: Sql,
    email: string,
    name: string,
    hash: string,
  ): Promise<{ id: string }> {
    const [user] = await tx.query<{ id: string }>(
      `insert into users as u (email, name, password_hash) values ($1, $2, $3)
       on conflict (email) do update set name = excluded.name, password_hash = excluded.password_hash
         where not exists (select 1 from memberships m where m.user_id = u.id)
       returning id`,
      [email, name, hash],
    );
    if (!user)
      throw new ApiError(
        409,
        'email_taken',
        'That email address already has an account. Sign in instead.',
      );
    return user;
  }

  async function whoIs(c: Context): Promise<Person | null> {
    const token = options.session.read(c);
    if (!token) return null;
    const [row] = await db.query<{
      user_id: string;
      user_name: string;
      agency_id: string;
      role: Role;
      client_ids: string[];
      name: string;
      logo: string | null;
      is_sample: boolean;
    }>(
      `select s.user_id, u.name as user_name, s.agency_id, m.role, m.client_ids, a.name, a.logo, a.is_sample
       from sessions s join users u on u.id = s.user_id join agencies a on a.id = s.agency_id
       join memberships m on m.user_id = s.user_id and m.agency_id = s.agency_id
       where s.token_hash = $1 and s.expires_at > now() and (a.expires_at is null or a.expires_at > now())`,
      [await sha256(token)],
    );
    if (!row) return null;
    return {
      agencyId: row.agency_id,
      userId: row.user_id,
      userName: row.user_name,
      role: row.role,
      clientIds: row.client_ids,
      agency: { name: row.name, logo: row.logo, is_sample: row.is_sample },
    };
  }

  // Signing in

  app.get('/api/me', async (c) => {
    const p = await whoIs(c);
    return c.json({
      accounts: options.accounts !== false,
      person: p && {
        name: p.userName,
        role: p.role,
        agency: p.agency.name,
        logo: p.agency.logo,
        sample: p.agency.is_sample,
        clientIds: p.clientIds,
      },
    });
  });
  if (options.accounts !== false) {
    app.post('/api/auth/signup', async (c) => {
      limit(signIns, `signup:${address(c)}`);
      const input = await body(c, check.signup);
      const hash = await hashPassword(input.password, options.passwordIterations);
      const made = await db.transaction(async (tx) => {
        const user = await addUser(tx, input.email, input.name, hash);
        const [agency] = await tx.query<{ id: string }>(
          'insert into agencies (name) values ($1) returning id',
          [input.agency],
        );
        if (!agency) throw new Error('signup failed');
        await tx.query(
          `insert into memberships (agency_id, user_id, role) values ($1, $2, 'owner')`,
          [agency.id, user.id],
        );
        return { user: user.id, agency: agency.id };
      });
      await startSession(c, made.user, made.agency);
      return c.json({ ok: true }, 201);
    });
    app.post('/api/auth/login', async (c) => {
      const input = await body(c, check.login);
      limit(signIns, `login:${address(c)}`);
      limit(signIns, `login:${input.email}`);
      const [user] = await db.query<{ id: string; password_hash: string; agency_id: string }>(
        `select u.id, u.password_hash, m.agency_id from users u join memberships m on m.user_id = u.id where u.email = $1 order by m.created_at limit 1`,
        [input.email],
      );
      // The same work is done for an unknown address, so timing doesn't reveal who has an account.
      const right = await checkPassword(
        input.password,
        user?.password_hash ??
          `pbkdf2$${options.passwordIterations ?? 600_000}$${'00'.repeat(16)}$${'00'.repeat(32)}`,
      );
      if (!user || !right)
        throw new ApiError(401, 'wrong_login', "That email and password don't match.");
      await startSession(c, user.id, user.agency_id);
      return c.json({ ok: true });
    });
    app.get('/api/auth/invite/:token', async (c) => {
      const [row] = await db.query<{ email: string; agency: string }>(
        `select i.email, a.name as agency from invites i join agencies a on a.id = i.agency_id where token_hash = $1 and used_at is null and i.expires_at > now()`,
        [await sha256(c.req.param('token'))],
      );
      if (!row)
        throw new ApiError(
          404,
          'bad_invite',
          'This invitation has expired or was already used. Ask for a new one.',
        );
      return c.json(row);
    });
    app.post('/api/auth/join', async (c) => {
      limit(signIns, `join:${address(c)}`);
      const input = await body(c, check.join);
      const hash = await hashPassword(input.password, options.passwordIterations);
      const tokenHash = await sha256(input.token);
      const made = await db.transaction(async (tx) => {
        const [i] = await tx.query<{
          agency_id: string;
          email: string;
          role: Role;
          client_ids: string[];
        }>(
          'update invites set used_at = now() where token_hash = $1 and used_at is null and expires_at > now() returning agency_id, email, role, client_ids',
          [tokenHash],
        );
        if (!i)
          throw new ApiError(
            404,
            'bad_invite',
            'This invitation has expired or was already used. Ask for a new one.',
          );
        const user = await addUser(tx, i.email, input.name, hash);
        await tx.query(
          'insert into memberships (agency_id, user_id, role, client_ids) values ($1, $2, $3, $4)',
          [i.agency_id, user.id, i.role, i.client_ids],
        );
        return { user: user.id, agency: i.agency_id };
      });
      await startSession(c, made.user, made.agency);
      return c.json({ ok: true }, 201);
    });
  }
  app.post('/api/auth/logout', async (c) => {
    const token = options.session.read(c);
    if (token) await db.query('delete from sessions where token_hash = $1', [await sha256(token)]);
    options.session.write(c, null, 0);
    return c.json({ ok: true });
  });

  // The sample workspace

  app.post('/api/sample', async (c) => {
    limit(samples, `sample:${address(c)}`);
    const { today, fresh } = await body(
      c,
      z.object({ today: check.day, fresh: z.boolean().optional() }),
    );
    if (options.limits !== false)
      await db.query('delete from agencies where is_sample and expires_at < now()');
    const expiresAt =
      options.limits === false ? null : new Date(Date.now() + 24 * 3_600_000).toISOString();
    const seed = await options.seed?.();
    const made = seed
      ? await plantSeed(db, seed, fresh)
      : await createSample(db, { today, expiresAt, onProgress: options.onSampleProgress });
    await startSession(c, made.userId, made.agencyId);
    return c.json({ ok: true }, 201);
  });

  // Everything below needs a signed-in person

  app.use('/api/*', async (c, next) => {
    const person = await whoIs(c);
    if (!person) throw new ApiError(401, 'signed_out', 'Sign in to continue.');
    c.set('person', person);
    await next();
  });

  /** Runs a handler inside the person's own agency, after checking their role. */
  const as = async <T>(
    c: Context<Env>,
    right: Right,
    work: (tx: Sql, person: Person) => Promise<T>,
  ): Promise<T> => {
    const person = c.get('person');
    allow(person.role, right);
    // Read the body first. A slow upload must not hold a database connection open while it arrives.
    if (c.req.method !== 'GET') await c.req.text();
    return asAgency(db, person, (tx) => work(tx, person));
  };
  const clientOf = async (tx: Sql, c: Context): Promise<string> => {
    const id = check.id.safeParse(c.req.param('client'));
    if (!id.success) throw notFound('The client');
    const [row] = await tx.query('select 1 from clients where id = $1', [id.data]);
    if (!row) throw notFound('The client');
    // One change at a time for each client. Two people pressing buttons together then act on what is really there.
    if (c.req.method !== 'GET')
      await tx.query('select pg_advisory_xact_lock(hashtext($1))', [`client:${id.data}`]);
    return id.data;
  };
  const idOf = (c: Context, what: string): string => {
    const id = check.id.safeParse(c.req.param('id'));
    if (!id.success) throw notFound(what);
    return id.data;
  };
  /** A sample workspace on a public server needs no sign-up, so what it can store is limited. */
  const checkRoom = async (tx: Sql, p: Person, adding: number): Promise<void> => {
    const open = p.agency.is_sample && options.limits !== false;
    const most = options.rowLimit ?? (open ? SAMPLE_ROWS : null);
    if (most === null) return;
    const [now] = await tx.query<{ n: number }>(
      'select (select count(*) from facts) + (select count(*) from entities) + (select count(*) from import_rejects) as n',
    );
    if (Number(now?.n ?? 0) + adding > most) {
      throw new ApiError(
        422,
        'full',
        options.rowLimit
          ? `This browser can hold about ${most.toLocaleString('en-US')} lines. Remove old imports, or use Chrome, Edge or Firefox in a normal window.`
          : 'The demo workspace is full. Make an account to work with files this large.',
      );
    }
  };
  const today = (): string => new Date().toISOString().slice(0, 10);

  app.post('/api/sample/as', async (c) => {
    const person = c.get('person');
    if (!person.agency.is_sample)
      throw new ApiError(403, 'not_sample', 'This only works in the demo workspace.');
    const { role } = await body(c, z.object({ role: check.role }));
    const [other] = await db.query<{ user_id: string }>(
      'select user_id from memberships where agency_id = $1 and role = $2 limit 1',
      [person.agencyId, role],
    );
    if (!other) throw notFound('That person');
    await db.query('update sessions set user_id = $2 where token_hash = $1', [
      await sha256(options.session.read(c) ?? ''),
      other.user_id,
    ]);
    return c.json({ ok: true });
  });
  app.get('/api/clients/:client/sample/:which/:id', (c) =>
    as(c, 'import', async (tx, p) => {
      if (!p.agency.is_sample)
        throw new ApiError(403, 'not_sample', 'This only works in the demo workspace.');
      const client = await clientOf(tx, c);
      const file = await (c.req.param('which') === 'setup' ? currentSetup : nextReport)(
        tx,
        client,
        idOf(c, 'The ad account'),
      );
      return download(file.name, file.type, file.bytes as Uint8Array<ArrayBuffer>);
    }),
  );

  // Clients

  app.get('/api/clients', (c) =>
    as(c, 'readReports', async (tx, p) => {
      const rows = await tx.query<
        {
          id: string;
          run: { accounts: unknown[]; drift: unknown[]; watch: unknown[] } | null;
        } & Record<string, unknown>
      >(
        `select c.id, c.name, c.sells, c.settings,
           (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'platform', a.platform, 'label', a.label, 'currency', a.currency, 'timeZone', a.time_zone,
              'lastDay', (select max(range_to)::text from imports i where i.account_id = a.id and i.kind = 'report' and i.status = 'ready'),
              'setupAt', (select max(created_at) from imports i where i.account_id = a.id and i.kind = 'setup')) order by a.created_at, a.label), '[]')
            from accounts a where a.client_id = c.id) as accounts,
           (select coalesce(jsonb_object_agg(status, n), '{}') from (select ${STATUS} as status, count(*)::int as n from suggestions s where s.client_id = c.id group by 1) q) as counts,
           (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'micros', micros)), '[]') from
              (select a.currency, sum(s.weekly_micros)::bigint as micros from suggestions s join accounts a on a.id = s.account_id
               where s.client_id = c.id and ${STATUS} in ('open', 'recommended') and s.kind in ('block', 'block_phrase') group by a.currency) w) as waste,
           (select jsonb_build_object('accounts', r.result->'accounts', 'drift', r.result->'drift', 'at', r.created_at) from runs r where r.client_id = c.id order by r.seq desc limit 1) as run
         from clients c where archived_at is null order by lower(c.name)`,
      );
      if (can(p.role, 'read'))
        return c.json({
          clients: rows.map((r) => ({
            ...r,
            settings: { ...DEFAULT_SETTINGS, ...(r.settings as object) },
          })),
        });
      // A client's own login gets reports, not the agency's working view.
      return c.json({
        clients: rows.map((r) => ({
          id: r.id,
          name: r.name,
          sells: r.sells,
          accounts: [],
          counts: {},
          waste: [],
          run: null,
          settings: null,
        })),
      });
    }),
  );
  app.post('/api/clients', (c) =>
    as(c, 'configure', async (tx, p) => {
      if (p.clientIds.length > 0)
        throw new ApiError(
          403,
          'not_allowed',
          'You can only work on the clients you were added to.',
        );
      const input = await body(c, check.newClient);
      const [row] = await tx.query<{ id: string }>(
        'insert into clients (agency_id, name, sells, settings) values ($1, $2, $3, $4) returning id',
        [
          p.agencyId,
          input.name,
          input.sells,
          JSON.stringify({ ...DEFAULT_SETTINGS, ...input.settings }),
        ],
      );
      if (row)
        await record(tx, p, [
          { clientId: row.id, type: 'client', summary: `Added the client ${input.name}` },
        ]);
      return c.json(row, 201);
    }),
  );
  app.patch('/api/clients/:client', (c) =>
    as(c, 'configure', async (tx, p) => {
      const client = await clientOf(tx, c);
      const input = await body(c, check.patchClient);
      const [before] = await tx.query<{ name: string; settings: Record<string, unknown> }>(
        'select name, settings from clients where id = $1 for update',
        [client],
      );
      if (input.archived !== undefined) allow(p.role, 'manage');
      await tx.query(
        `update clients set name = coalesce($2, name), sells = coalesce($3, sells), settings = coalesce($4, settings), archived_at = case when $5 then now() else archived_at end where id = $1`,
        [
          client,
          input.name ?? null,
          input.sells ?? null,
          input.settings ? JSON.stringify(input.settings) : null,
          input.archived ?? false,
        ],
      );
      if (input.settings) {
        await record(tx, p, [
          {
            clientId: client,
            type: 'settings',
            summary: 'Changed the goals or protected searches',
            detail: { from: before?.settings ?? {}, to: input.settings },
          },
        ]);
        const limits = (s: Record<string, unknown> | undefined): string =>
          JSON.stringify([s?.goal, s?.margin ?? null, s?.campaignTargets ?? []]);
        const [now] = await tx.query<{ settings: Record<string, unknown> }>(
          'select settings from clients where id = $1',
          [client],
        );
        await runAnalysis(
          tx,
          p,
          client,
          undefined,
          limits(before?.settings) !== limits(now?.settings),
        );
      }
      return c.json({ ok: true });
    }),
  );
  app.post('/api/clients/:client/accounts', (c) =>
    as(c, 'configure', async (tx, p) => {
      const client = await clientOf(tx, c);
      const input = await body(c, check.newAccount);
      const [row] = await tx.query<{ id: string }>(
        'insert into accounts (agency_id, client_id, platform, label, currency, time_zone) values ($1, $2, $3, $4, $5, $6) returning id',
        [p.agencyId, client, input.platform, input.label, input.currency, input.timeZone],
      );
      return c.json(row, 201);
    }),
  );

  // Imports

  app.get('/api/clients/:client/imports', (c) =>
    as(c, 'read', async (tx) => c.json({ imports: await listImports(tx, await clientOf(tx, c)) })),
  );
  app.get('/api/clients/:client/mappings', (c) =>
    as(c, 'import', async (tx) =>
      c.json({
        mappings: await tx.query(
          'select signature, format_id as "formatId", mapping from mappings where client_id = $1',
          [await clientOf(tx, c)],
        ),
      }),
    ),
  );
  app.put('/api/clients/:client/mappings', (c) =>
    as(c, 'import', async (tx, p) => {
      const client = await clientOf(tx, c);
      const input = await body(c, check.mapping);
      await tx.query(
        `insert into mappings (agency_id, client_id, signature, format_id, mapping) values ($1, $2, $3, $4, $5)
         on conflict (client_id, signature) do update set format_id = excluded.format_id, mapping = excluded.mapping`,
        [p.agencyId, client, input.signature, input.formatId, JSON.stringify(input.mapping)],
      );
      return c.json({ ok: true });
    }),
  );
  app.post('/api/clients/:client/imports', (c) =>
    as(c, 'import', async (tx, p) =>
      c.json(await beginImport(tx, p, await clientOf(tx, c), await body(c, check.begin)), 201),
    ),
  );
  app.post('/api/clients/:client/imports/:id/rows', (c) =>
    as(c, 'import', async (tx, p) => {
      const input = await body(c, check.rows);
      await checkRoom(tx, p, input.rows.length + input.rejects.length);
      await addRows(tx, p, await clientOf(tx, c), idOf(c, 'The import'), input.rows, input.rejects);
      return c.json({ ok: true });
    }),
  );
  app.post('/api/clients/:client/imports/:id/finish', (c) =>
    as(c, 'import', async (tx, p) => {
      const client = await clientOf(tx, c);
      const done = await finishImport(
        tx,
        p,
        client,
        idOf(c, 'The import'),
        await body(c, check.finish),
      );
      const run = await runAnalysis(tx, p, client);
      return c.json({
        ...done,
        suggested: run?.suggestions.filter((s) => !s.coveredBy).length ?? 0,
      });
    }),
  );
  app.get('/api/clients/:client/imports/:id/rejects', (c) =>
    as(c, 'read', async (tx) =>
      c.json({
        rejects: await tx.query(
          'select row, reason, text from import_rejects where client_id = $1 and import_id = $2 order by row limit 1000',
          [await clientOf(tx, c), idOf(c, 'The import')],
        ),
      }),
    ),
  );
  app.delete('/api/clients/:client/imports/:id', (c) =>
    as(c, 'import', async (tx, p) => {
      const client = await clientOf(tx, c);
      await removeImport(tx, p, client, idOf(c, 'The import'));
      await runAnalysis(tx, p, client);
      return c.json({ ok: true });
    }),
  );
  app.post('/api/clients/:client/setup', (c) =>
    as(c, 'import', async (tx, p) => {
      const client = await clientOf(tx, c);
      const input = await body(c, check.setup);
      await checkRoom(tx, p, input.entities.length);
      const made = await saveSetup(tx, p, client, input);
      await runAnalysis(tx, p, client);
      return c.json(made, 201);
    }),
  );

  // The checks

  app.get('/api/clients/:client/checks', (c) =>
    as(c, 'read', async (tx) => c.json(await getChecks(tx, await clientOf(tx, c)))),
  );
  app.post('/api/clients/:client/extras', (c) =>
    as(c, 'import', async (tx, p) =>
      c.json(await saveExtra(tx, p, await clientOf(tx, c), await body(c, check.extra)), 201),
    ),
  );
  app.delete('/api/clients/:client/extras/:id', (c) =>
    as(c, 'import', async (tx, p) => {
      await removeExtra(tx, p, await clientOf(tx, c), idOf(c, 'The file'));
      return c.json({ ok: true });
    }),
  );

  app.get('/api/clients/:client/scorecard', (c) =>
    as(c, 'read', async (tx) => c.json(await getScorecard(tx, await clientOf(tx, c)))),
  );
  app.post('/api/clients/:client/scorecard', (c) =>
    as(c, 'approve', async (tx, p) => {
      await markScore(tx, p, await clientOf(tx, c), await body(c, check.score));
      return c.json({ ok: true });
    }),
  );
  app.get('/api/clients/:client/audit', (c) =>
    as(c, 'read', async (tx) => c.json(await getAudit(tx, await clientOf(tx, c)))),
  );
  app.get('/api/clients/:client/audit/fix-list', (c) =>
    as(c, 'read', async (tx) => {
      const audit = await getAudit(tx, await clientOf(tx, c));
      return download(
        `${audit.client.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-fix-list-${audit.to}.xlsx`,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fixList(audit) as Uint8Array<ArrayBuffer>,
      );
    }),
  );

  // The queue

  const STATUSES = [
    'open',
    'recommended',
    'approved',
    'rejected',
    'snoozed',
    'exported',
    'uploaded',
    'gone',
  ] as const;
  app.get('/api/clients/:client/queue', (c) =>
    as(c, 'read', async (tx) => {
      const wanted = (c.req.query('status') ?? 'open,recommended')
        .split(',')
        .filter((s): s is Status => (STATUSES as readonly string[]).includes(s));
      return c.json({ rows: await getQueue(tx, await clientOf(tx, c), wanted) });
    }),
  );
  app.post('/api/clients/:client/decide', (c) =>
    as(c, 'recommend', async (tx, p) => {
      const input = await body(c, check.decision);
      return c.json({
        before: await decide(
          tx,
          p,
          await clientOf(tx, c),
          input.ids,
          input.decision,
          input.versions,
        ),
      });
    }),
  );
  app.patch('/api/clients/:client/suggestions/:id', (c) =>
    as(c, 'recommend', async (tx, p) =>
      c.json(
        await edit(
          tx,
          p,
          await clientOf(tx, c),
          idOf(c, 'The suggestion'),
          await body(c, check.action),
        ),
      ),
    ),
  );
  app.get('/api/clients/:client/suggestions/:id/rows', (c) =>
    as(c, 'read', async (tx) =>
      c.json(await sourceRows(tx, await clientOf(tx, c), idOf(c, 'The suggestion'))),
    ),
  );
  app.get('/api/clients/:client/suggestions/:id/log', (c) =>
    as(c, 'read', async (tx) =>
      c.json({
        events: await readLog(tx, await clientOf(tx, c), {
          suggestionId: idOf(c, 'The suggestion'),
        }),
      }),
    ),
  );
  app.get('/api/clients/:client/findings', (c) =>
    as(c, 'read', async (tx) => {
      const [run] = await tx.query<{ result: Record<string, unknown>; at: string }>(
        'select result, created_at as at from runs where client_id = $1 order by seq desc limit 1',
        [await clientOf(tx, c)],
      );
      return c.json(
        run
          ? { ...run.result, at: run.at }
          : { accounts: [], watch: [], drift: [], overlaps: [], protectedItems: [], at: null },
      );
    }),
  );

  // Rules

  app.get('/api/clients/:client/rules', (c) =>
    as(c, 'read', async (tx) => c.json({ rules: await getRules(tx, await clientOf(tx, c)) })),
  );
  app.post('/api/clients/:client/rules', (c) =>
    as(c, 'configure', async (tx, p) => {
      const client = await clientOf(tx, c);
      const input = await body(c, check.rule);
      const problem = ruleProblem({ ...input, id: input.id ?? '' });
      if (problem) throw new ApiError(422, 'bad_rule', problem);
      const values = [input.name, input.effect, JSON.stringify(input.when), input.enabled];
      const [row] = input.id
        ? await tx.query<{ id: string }>(
            'update rules set name = $3, effect = $4, conditions = $5, enabled = $6 where client_id = $1 and id = $2 returning id',
            [client, input.id, ...values],
          )
        : await tx.query<{ id: string }>(
            'insert into rules (agency_id, client_id, name, effect, conditions, enabled) values ($1, $2, $3, $4, $5, $6) returning id',
            [p.agencyId, client, ...values],
          );
      if (!row) throw notFound('The rule');
      await record(tx, p, [
        {
          clientId: client,
          type: 'rule',
          summary: `${input.id ? 'Changed' : 'Added'} the rule "${input.name}"`,
          detail: { rule: input },
        },
      ]);
      await runAnalysis(tx, p, client);
      return c.json(row, input.id ? 200 : 201);
    }),
  );
  app.delete('/api/clients/:client/rules/:id', (c) =>
    as(c, 'configure', async (tx, p) => {
      const client = await clientOf(tx, c);
      const [row] = await tx.query<{ name: string }>(
        'delete from rules where client_id = $1 and id = $2 returning name',
        [client, idOf(c, 'The rule')],
      );
      if (!row) throw notFound('The rule');
      await record(tx, p, [
        { clientId: client, type: 'rule', summary: `Removed the rule "${row.name}"` },
      ]);
      await runAnalysis(tx, p, client);
      return c.json({ ok: true });
    }),
  );
  app.post('/api/clients/:client/rules/preview', (c) =>
    as(c, 'configure', async (tx) => {
      const client = await clientOf(tx, c);
      const input = await body(c, check.rule);
      const rule = { ...input, id: input.id ?? 'new' };
      const problem = ruleProblem(rule);
      if (problem) throw new ApiError(422, 'bad_rule', problem);
      const { accounts, structures, settings } = await load(tx, client);
      const start = await evidenceStart(tx, client);
      const facts: Fact[] = [];
      if (start)
        await eachFact(tx, client, accounts, { from: addDays(start, -28), structures }, (f) =>
          facts.push(f),
        );
      const rules = (await getRules(tx, client)).filter((r) => r.enabled);
      return c.json({ preview: previewRule(facts, settings, rule, { rules }) });
    }),
  );

  // Files to upload

  app.get('/api/clients/:client/exports', (c) =>
    as(c, 'read', async (tx) => c.json({ exports: await listExports(tx, await clientOf(tx, c)) })),
  );
  app.get('/api/clients/:client/exports/preview/:id', (c) =>
    as(c, 'read', async (tx) =>
      c.json(await previewExport(tx, await clientOf(tx, c), idOf(c, 'The ad account'), today())),
    ),
  );
  app.post('/api/clients/:client/exports/create/:id', (c) =>
    as(c, 'export', async (tx, p) =>
      c.json(
        await createExport(tx, p, await clientOf(tx, c), idOf(c, 'The ad account'), today()),
        201,
      ),
    ),
  );
  app.post('/api/clients/:client/exports/:id/uploaded', (c) =>
    as(c, 'export', async (tx, p) => {
      const client = await clientOf(tx, c);
      const { on } = await body(c, z.object({ on: check.day }));
      if (on > addDays(today(), 1))
        throw new ApiError(422, 'future', "The upload day can't be in the future.");
      const file = idOf(c, 'The export');
      // The sample's reports end last week, so its uploads may be dated back to show what happens next.
      if (!p.agency.is_sample) {
        const [made] = await tx.query<{ day: string }>(
          "select (created_at at time zone 'UTC')::date::text as day from exports where client_id = $1 and id = $2",
          [client, file],
        );
        if (made && on < addDays(made.day, -1))
          throw new ApiError(
            422,
            'too_early',
            `This file was made on ${formatDay(made.day)}, so it can't have been uploaded before that.`,
          );
      }
      await markUploaded(tx, p, client, file, on);
      await runAnalysis(tx, p, client);
      return c.json({ ok: true });
    }),
  );
  app.post('/api/clients/:client/exports/:id/undo', (c) =>
    as(c, 'export', async (tx, p) =>
      c.json(await createUndo(tx, p, await clientOf(tx, c), idOf(c, 'The export'), today()), 201),
    ),
  );
  app.delete('/api/clients/:client/exports/:id', (c) =>
    as(c, 'export', async (tx, p) => {
      await discardExport(tx, p, await clientOf(tx, c), idOf(c, 'The export'));
      return c.json({ ok: true });
    }),
  );
  app.get('/api/clients/:client/exports/:id/:part/:n', (c) =>
    as(c, 'read', async (tx) => {
      const row = await getExport(tx, await clientOf(tx, c), idOf(c, 'The export'));
      const file = (c.req.param('part') === 'undo' ? row.result.undo : row.result.files)[
        Number(c.req.param('n'))
      ];
      if (!file) throw notFound('The file');
      return download(file.name, file.type, fromBase64(file.base64));
    }),
  );
  app.get('/api/clients/:client/results', (c) =>
    as(c, 'read', async (tx) => c.json({ results: await getResults(tx, await clientOf(tx, c)) })),
  );

  // Reports and the log

  app.get('/api/clients/:client/reports', (c) =>
    as(c, 'readReports', async (tx, p) =>
      c.json({ reports: await listReports(tx, await clientOf(tx, c), !can(p.role, 'read')) }),
    ),
  );
  app.post('/api/clients/:client/reports', (c) =>
    as(c, 'publish', async (tx, p) => {
      const { from, to } = await body(c, check.report);
      return c.json(await createReport(tx, p, await clientOf(tx, c), from, to, p.agency), 201);
    }),
  );
  app.get('/api/clients/:client/reports/:id', (c) =>
    as(c, 'readReports', async (tx, p) =>
      c.json(
        await getReport(tx, await clientOf(tx, c), idOf(c, 'The report'), !can(p.role, 'read')),
      ),
    ),
  );
  app.patch('/api/clients/:client/reports/:id', (c) =>
    as(c, 'publish', async (tx, p) => {
      await updateReport(
        tx,
        p,
        await clientOf(tx, c),
        idOf(c, 'The report'),
        await body(c, check.reportChange),
      );
      return c.json({ ok: true });
    }),
  );
  app.get('/api/clients/:client/log', (c) =>
    as(c, 'read', async (tx) => {
      const before = Number(c.req.query('before'));
      return c.json({
        events: await readLog(
          tx,
          await clientOf(tx, c),
          Number.isSafeInteger(before) && before > 0 ? { before } : {},
        ),
      });
    }),
  );
  app.get('/api/clients/:client/log/check', (c) =>
    as(c, 'read', async (tx) => c.json(await checkLog(tx, await clientOf(tx, c)))),
  );

  // The agency. These tables sit outside the tenant role, so every statement names the agency.

  app.patch('/api/agency', async (c) => {
    const p = c.get('person');
    allow(p.role, 'manage');
    const input = await body(c, check.agency);
    await db.query(
      'update agencies set name = coalesce($2, name), logo = case when $3 then $4 else logo end where id = $1',
      [p.agencyId, input.name ?? null, input.logo !== undefined, input.logo ?? null],
    );
    return c.json({ ok: true });
  });
  app.get('/api/team', async (c) => {
    const p = c.get('person');
    allow(p.role, 'manage');
    return c.json({
      people: await db.query(
        'select u.id, u.name, u.email, m.role, m.client_ids as "clientIds" from memberships m join users u on u.id = m.user_id where m.agency_id = $1 order by m.created_at',
        [p.agencyId],
      ),
      invites: await db.query(
        'select email, role, expires_at as "expiresAt" from invites where agency_id = $1 and used_at is null and expires_at > now() order by created_at',
        [p.agencyId],
      ),
    });
  });
  app.post('/api/team/invites', async (c) => {
    const p = c.get('person');
    allow(p.role, 'manage');
    if (p.agency.is_sample)
      throw new ApiError(
        403,
        'sample',
        'The demo workspace is thrown away after a day, so nobody can be invited to it.',
      );
    const input = await body(c, check.invite);
    if (input.clientIds.length > 0) {
      const mine = await db.query(
        'select id from clients where agency_id = $1 and id = any ($2::uuid[])',
        [p.agencyId, input.clientIds],
      );
      if (mine.length !== new Set(input.clientIds).size) throw notFound('One of the clients');
    }
    const token = newToken();
    await db.query(
      `insert into invites (token_hash, agency_id, email, role, client_ids, expires_at) values ($1, $2, $3, $4, $5, now() + interval '7 days')`,
      [await sha256(token), p.agencyId, input.email, input.role, input.clientIds],
    );
    // There is no mail server. The owner passes the link on, and it is only ever shown once.
    return c.json({ token }, 201);
  });
  app.delete('/api/team/:id', async (c) => {
    const p = c.get('person');
    allow(p.role, 'manage');
    const id = idOf(c, 'That person');
    if (id === p.userId) throw new ApiError(422, 'yourself', "You can't remove yourself.");
    await db.transaction(async (tx) => {
      const gone = await tx.query(
        'delete from memberships where agency_id = $1 and user_id = $2 returning 1',
        [p.agencyId, id],
      );
      if (gone.length === 0) throw notFound('That person');
      await tx.query('delete from sessions where agency_id = $1 and user_id = $2', [
        p.agencyId,
        id,
      ]);
    });
    return c.json({ ok: true });
  });

  return app;
}

function download(name: string, type: string, bytes: Uint8Array<ArrayBuffer>): Response {
  return new Response(bytes, {
    headers: {
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="${name.replace(/[^\w.-]/g, '_')}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
