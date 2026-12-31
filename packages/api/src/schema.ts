/**
 * The database, as one ordered list of steps. A step never changes once released; new ones are added after it.
 *
 * Every table that holds an agency's data has an agency_id and a row-level policy. Requests run as the
 * negsift_app role, which can't switch those policies off, so a forgotten WHERE clause returns nothing
 * instead of someone else's data.
 */

const TENANT_TABLES = [
  'clients',
  'accounts',
  'mappings',
  'imports',
  'import_rejects',
  'facts',
  'entities',
  'runs',
  'suggestions',
  'events',
  'rules',
  'exports',
  'export_items',
  'reports',
] as const;

const policies = TENANT_TABLES.map((t) => {
  const client = t === 'clients' ? 'id' : 'client_id';
  return `
    alter table ${t} enable row level security;
    alter table ${t} force row level security;
    create policy tenant on ${t}
      using (agency_id = app_agency() and app_client(${client}))
      with check (agency_id = app_agency() and app_client(${client}));`;
}).join('\n');

export const MIGRATIONS: readonly { readonly name: string; readonly sql: string }[] = [
  {
    name: '001-start',
    sql: `
    create table agencies (
      id uuid primary key default gen_random_uuid(),
      name text not null check (length(name) between 1 and 120),
      logo text check (length(logo) < 400000),
      is_sample boolean not null default false,
      created_at timestamptz not null default now(),
      expires_at timestamptz
    );
    create table users (
      id uuid primary key default gen_random_uuid(),
      email text not null unique check (email = lower(email)),
      name text not null,
      password_hash text not null,
      created_at timestamptz not null default now()
    );
    create table memberships (
      agency_id uuid not null references agencies on delete cascade,
      user_id uuid not null references users on delete cascade,
      role text not null check (role in ('owner', 'approver', 'analyst', 'client')),
      -- Empty means every client. The client role always has a list.
      client_ids uuid[] not null default '{}',
      created_at timestamptz not null default now(),
      primary key (agency_id, user_id),
      check (role <> 'client' or cardinality(client_ids) > 0)
    );
    create table invites (
      token_hash text primary key,
      agency_id uuid not null references agencies on delete cascade,
      email text not null,
      role text not null check (role in ('owner', 'approver', 'analyst', 'client')),
      client_ids uuid[] not null default '{}',
      created_at timestamptz not null default now(),
      expires_at timestamptz not null,
      used_at timestamptz
    );
    create table sessions (
      token_hash text primary key,
      user_id uuid not null references users on delete cascade,
      agency_id uuid not null references agencies on delete cascade,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null
    );
    create index on sessions (user_id);

    create table clients (
      id uuid primary key default gen_random_uuid(),
      agency_id uuid not null references agencies on delete cascade,
      name text not null check (length(name) between 1 and 120),
      sells text not null default '',
      settings jsonb not null,
      created_at timestamptz not null default now(),
      archived_at timestamptz,
      unique (agency_id, name),
      unique (agency_id, id)
    );
    create table accounts (
      id uuid primary key default gen_random_uuid(),
      agency_id uuid not null,
      client_id uuid not null,
      platform text not null check (platform in ('amazon', 'walmart', 'google', 'microsoft')),
      label text not null check (length(label) between 1 and 80),
      currency text not null check (currency ~ '^[A-Z]{3}$'),
      time_zone text not null default 'UTC',
      created_at timestamptz not null default now(),
      unique (client_id, platform, label),
      unique (client_id, id),
      foreign key (agency_id, client_id) references clients (agency_id, id) on delete cascade
    );
    create table mappings (
      agency_id uuid not null,
      client_id uuid not null,
      signature text not null,
      format_id text not null,
      mapping jsonb not null,
      primary key (client_id, signature),
      foreign key (agency_id, client_id) references clients (agency_id, id) on delete cascade
    );
    create table imports (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      agency_id uuid not null,
      client_id uuid not null,
      account_id uuid not null,
      kind text not null check (kind in ('report', 'setup')),
      status text not null default 'open' check (status in ('open', 'ready')),
      format_id text not null,
      file_name text not null,
      file_hash text not null,
      bytes bigint not null,
      grain text not null default 'day' check (grain in ('day', 'period')),
      range_from date,
      range_to date,
      products text[] not null default '{}',
      rows int not null default 0,
      accepted int not null default 0,
      rejected int not null default 0,
      cost_micros bigint not null default 0,
      stated_cost_micros bigint,
      warnings jsonb not null default '[]',
      created_by uuid not null,
      created_at timestamptz not null default now(),
      -- The order files were finished in. The newest one wins for the days it covers.
      finished_seq bigint,
      unique (client_id, id),
      foreign key (agency_id, client_id) references clients (agency_id, id) on delete cascade,
      foreign key (client_id, account_id) references accounts (client_id, id) on delete cascade
    );
    create sequence import_finish;
    create table import_rejects (
      agency_id uuid not null,
      client_id uuid not null,
      import_id uuid not null references imports on delete cascade,
      row int not null,
      reason text not null,
      text text not null
    );
    create index on import_rejects (import_id, row);
    create table facts (
      agency_id uuid not null,
      client_id uuid not null,
      account_id uuid not null,
      import_id uuid not null references imports on delete cascade,
      row int not null,
      day date not null,
      days int not null check (days between 1 and 4000),
      ad_product text not null,
      campaign text not null,
      ad_group text not null,
      target text not null,
      match_type text not null,
      term text not null,
      impressions bigint not null check (impressions >= 0),
      clicks bigint not null check (clicks >= 0),
      cost_micros bigint not null check (cost_micros >= 0),
      orders_milli bigint not null check (orders_milli >= 0),
      sales_micros bigint not null check (sales_micros >= 0),
      -- The import that replaced this line. Lines of an unfinished import are left out by its status.
      hidden_by uuid
    );
    create index on facts (import_id);
    create index facts_live on facts (client_id, account_id, day) where hidden_by is null;
    create index facts_term on facts (account_id, term) where hidden_by is null;
    create table entities (
      agency_id uuid not null,
      client_id uuid not null,
      account_id uuid not null,
      import_id uuid not null references imports on delete cascade,
      data jsonb not null
    );
    create index on entities (account_id);
    create table runs (
      id uuid primary key default gen_random_uuid(),
      seq bigint generated always as identity,
      agency_id uuid not null,
      client_id uuid not null,
      created_at timestamptz not null default now(),
      engine_version text not null,
      settings jsonb not null,
      result jsonb not null,
      foreign key (agency_id, client_id) references clients (agency_id, id) on delete cascade
    );
    create index on runs (client_id, seq desc);
    create table suggestions (
      id uuid primary key default gen_random_uuid(),
      agency_id uuid not null,
      client_id uuid not null,
      account_id uuid not null,
      key text not null,
      kind text not null,
      subject text not null,
      status text not null default 'open'
        check (status in ('open', 'recommended', 'approved', 'rejected', 'snoozed', 'exported', 'uploaded', 'gone')),
      weekly_micros bigint not null,
      cost_micros bigint not null,
      confidence double precision not null,
      data jsonb not null,
      -- What the reviewer changed before approving, if anything.
      edited jsonb,
      note text not null default '',
      snooze_until date,
      decided_cost_micros bigint,
      first_seen timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      unique (client_id, key),
      unique (client_id, id),
      foreign key (agency_id, client_id) references clients (agency_id, id) on delete cascade,
      foreign key (client_id, account_id) references accounts (client_id, id) on delete cascade
    );
    create index on suggestions (client_id, status);
    create table events (
      id bigint generated always as identity primary key,
      agency_id uuid not null references agencies on delete cascade,
      client_id uuid not null,
      at timestamptz not null default now(),
      user_id uuid not null,
      user_name text not null,
      type text not null,
      suggestion_id uuid,
      summary text not null,
      detail jsonb not null default '{}',
      previous_hash text not null,
      hash text not null
    );
    create index on events (client_id, id desc);
    create index on events (suggestion_id);
    create table rules (
      id uuid primary key default gen_random_uuid(),
      agency_id uuid not null,
      client_id uuid not null,
      name text not null check (length(name) between 1 and 80),
      effect text not null check (effect in ('block', 'leave', 'ready')),
      conditions jsonb not null,
      enabled boolean not null default true,
      created_at timestamptz not null default now(),
      foreign key (agency_id, client_id) references clients (agency_id, id) on delete cascade
    );
    create table exports (
      id uuid primary key default gen_random_uuid(),
      agency_id uuid not null,
      client_id uuid not null,
      account_id uuid not null,
      kind text not null default 'changes' check (kind in ('changes', 'undo')),
      undoes uuid references exports on delete set null,
      created_by uuid not null,
      created_by_name text not null,
      created_at timestamptz not null default now(),
      result jsonb not null,
      uploaded_on date,
      -- When it was marked. A setup file imported later already contains these changes.
      marked_at timestamptz,
      unique (client_id, id),
      foreign key (agency_id, client_id) references clients (agency_id, id) on delete cascade,
      foreign key (client_id, account_id) references accounts (client_id, id) on delete cascade
    );
    create table export_items (
      agency_id uuid not null,
      client_id uuid not null,
      export_id uuid not null references exports on delete cascade,
      suggestion_id uuid not null,
      action jsonb not null,
      primary key (export_id, suggestion_id),
      foreign key (client_id, suggestion_id) references suggestions (client_id, id) on delete cascade
    );
    create table reports (
      id uuid primary key default gen_random_uuid(),
      agency_id uuid not null,
      client_id uuid not null,
      range_from date not null,
      range_to date not null,
      data jsonb not null,
      notes jsonb not null default '{}',
      published_at timestamptz,
      created_at timestamptz not null default now(),
      foreign key (agency_id, client_id) references clients (agency_id, id) on delete cascade
    );

    create function app_agency() returns uuid language sql stable as
      $$ select nullif(current_setting('app.agency_id', true), '')::uuid $$;
    create function app_client(id uuid) returns boolean language sql stable as
      $$ select current_setting('app.clients', true) = '*' or id::text = any (string_to_array(current_setting('app.clients', true), ',')) $$;

    -- The log can only grow.
    create function refuse_change() returns trigger language plpgsql as
      $$ begin raise exception 'The decision log cannot be changed'; end $$;
    create trigger events_are_permanent before update on events for each row execute function refuse_change();

    -- Roles belong to the whole server, so another database may be creating this one right now.
    do $$ begin
      create role negsift_app nologin;
    exception when duplicate_object or unique_violation then null;
    end $$;
    do $$ begin
      if not (select rolsuper from pg_roles where rolname = current_user) then execute format('grant negsift_app to %I', current_user); end if;
    end $$;
    grant usage on schema public to negsift_app;
    grant select, insert, update, delete on ${TENANT_TABLES.filter((t) => t !== 'events').join(', ')} to negsift_app;
    grant select, insert on events to negsift_app;
    grant usage on all sequences in schema public to negsift_app;
    ${policies}
    `,
  },
  {
    name: '002-extras',
    sql: `
    create table extras (
      id uuid primary key default gen_random_uuid(),
      agency_id uuid not null,
      client_id uuid not null,
      -- Empty for files about the shop itself.
      account_id uuid,
      kind text not null check (kind in ('orders', 'analytics', 'conversions', 'campaigns', 'placement', 'products', 'purchased', 'share', 'budget')),
      file_name text not null,
      lines int not null,
      data jsonb not null,
      created_by uuid not null,
      created_at timestamptz not null default now(),
      foreign key (agency_id, client_id) references clients (agency_id, id) on delete cascade,
      foreign key (client_id, account_id) references accounts (client_id, id) on delete cascade
    );
    create index on extras (client_id);
    alter table extras enable row level security;
    alter table extras force row level security;
    create policy tenant on extras
      using (agency_id = app_agency() and app_client(client_id))
      with check (agency_id = app_agency() and app_client(client_id));
    grant select, insert, update, delete on extras to negsift_app;
    `,
  },
  {
    name: '003-scorecard',
    sql: `
    alter table extras drop constraint extras_kind_check;
    alter table extras add constraint extras_kind_check check (kind in
      ('orders', 'analytics', 'conversions', 'campaigns', 'placement', 'products', 'purchased', 'share', 'budget', 'meta', 'costs'));
    -- What somebody said they did about a campaign in a week. What was due is worked out again when it is needed.
    create table scores (
      agency_id uuid not null,
      client_id uuid not null,
      week date not null,
      source text not null,
      campaign text not null,
      step text not null check (step in ('raise', 'lower', 'stop')),
      done_by text not null,
      done_at timestamptz not null default now(),
      primary key (client_id, week, source, campaign),
      foreign key (agency_id, client_id) references clients (agency_id, id) on delete cascade
    );
    alter table scores enable row level security;
    alter table scores force row level security;
    create policy tenant on scores
      using (agency_id = app_agency() and app_client(client_id))
      with check (agency_id = app_agency() and app_client(client_id));
    grant select, insert, update, delete on scores to negsift_app;
    `,
  },
];
