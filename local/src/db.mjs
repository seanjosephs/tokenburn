// Tokenburn local store — Postgres (PGlite/WASM) against a single on-disk directory.
//
// The schema is the SAME schema the hosted Supabase project runs; migrations are
// applied unmodified. A differential test (PGlite 18.3 vs Postgres 17.6, 14 relations,
// interleaved runs) found no semantic divergence, so nothing here forks the SQL.
//
// Single user, single connection: there is no auth server and no tenancy. The auth
// shim exists only because the schema's columns default to auth.uid(); it always
// resolves to LOCAL_USER.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { readFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..', '..')
const MIGRATIONS = join(REPO, 'supabase', 'migrations')
const SEED = join(REPO, 'supabase', 'seed.sql')

export const LOCAL_USER = '00000000-0000-4000-8000-000000000001'

export function defaultDataDir() {
  return process.env.TOKENBURN_DATA_DIR
    || join(homedir(), 'Library', 'Application Support', 'Tokenburn', 'pgdata')
}

// auth.uid() is what every user_id column defaults to. Locally it is a constant.
const AUTH_SHIM = `
set time zone 'UTC';
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable
  as $$ select '${LOCAL_USER}'::uuid $$;
create or replace function auth.role() returns text language sql stable
  as $$ select 'authenticated' $$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end $$;
`

// Postgres 18 refuses UPDATE on a published table whose replica identity includes an
// unpublished STORED generated column (transactions.total_cost). PG 17 allowed it.
// Realtime is unused locally, but the publication is created by migration 4, so make
// it legal rather than leaving `transactions` permanently un-updatable.
const PG18_FIX = `
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime set (publish_generated_columns = stored);
  end if;
end $$;
`

function migrationFiles() {
  return readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()
}

export async function openDb({ dataDir = defaultDataDir(), fresh = false } = {}) {
  if (!fresh && !existsSync(dataDir)) mkdirSync(dataDir, { recursive: true })
  const db = await PGlite.create({
    dataDir: fresh ? undefined : dataDir,
    extensions: { pgcrypto },
  })
  await db.exec("set time zone 'UTC';")

  // schema_version tracks which migrations this store has seen, so reopening an
  // existing data dir is cheap and re-running is idempotent.
  await db.exec(AUTH_SHIM)
  await db.exec(`
    create table if not exists tokenburn_schema_version (
      filename text primary key,
      applied_at timestamptz not null default now()
    );`)

  const applied = new Set(
    (await db.query('select filename from tokenburn_schema_version')).rows.map(r => r.filename))

  let ran = 0
  for (const f of migrationFiles()) {
    if (applied.has(f)) continue
    await db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'))
    await db.query('insert into tokenburn_schema_version(filename) values ($1)', [f])
    ran++
  }

  await db.exec(PG18_FIX)

  // Catalog rows are reference data, not user data: seed once per store.
  // Tracked by sentinel, NOT by "is tool_catalog empty" — migrations that add
  // catalog presets (40) run before this point, so a row-count guard would see a
  // non-empty table and silently skip the seed, losing every preset the seed owns.
  const SEED_SENTINEL = 'seed.sql'
  const seedApplied = applied.has(SEED_SENTINEL) ||
    (await db.query('select 1 from tokenburn_schema_version where filename = $1', [SEED_SENTINEL])).rows.length > 0
  if (!seedApplied && existsSync(SEED)) {
    await db.exec(readFileSync(SEED, 'utf8'))
    await db.query('insert into tokenburn_schema_version(filename) values ($1)', [SEED_SENTINEL])
  }

  await db.query(
    `insert into auth.users(id,email) values ($1,'local@tokenburn') on conflict do nothing`,
    [LOCAL_USER])

  return { db, migrationsRun: ran, dataDir: fresh ? '(ephemeral)' : dataDir }
}
