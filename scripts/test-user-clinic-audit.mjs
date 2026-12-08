import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const patient = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const clinicOwner = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const clinicId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const appointmentId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

test('audit triggers attribute trusted changes, reject forged headers, and expire old records', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create schema auth;
      create table auth.users (id uuid primary key, raw_app_meta_data jsonb default '{}');
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.role() returns text language sql stable
        as $$ select current_setting('request.jwt.claim.role', true) $$;
      create function auth.jwt() returns jsonb language sql stable
        as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
      create table public.profiles (id uuid primary key, role text);
      create table public.clinics (id uuid primary key);
      create table public.appointments (id uuid primary key);
      create table public.doctors (id uuid primary key);
      create table public.doctor_unavailable_dates (doctor_id uuid);
      create table public.clinic_ratings (clinic_id uuid);
      create table public.user_identity_verifications (user_id uuid);
      create table public.activity_logs (
        id uuid primary key default gen_random_uuid(), actor_id uuid references public.profiles(id) on delete set null,
        action text, entity_type text, entity_id uuid, summary text, metadata jsonb, created_at timestamptz default now(),
        actor_is_admin boolean not null default false
      );
      insert into auth.users (id) values ('${patient}'), ('${clinicOwner}');
      insert into public.profiles values ('${patient}', 'patient'), ('${clinicOwner}', 'clinic');
      insert into public.clinics values ('${clinicId}');
      grant usage on schema public, auth to authenticated, service_role;
      grant select, insert, update, delete on public.appointments to authenticated, service_role;
      grant select on public.activity_logs to authenticated, service_role;
    `)
    const migration = await fs.readFile(path.join(root, 'scripts', 'migrations', '20261202070000_user_clinic_audit.sql'), 'utf8')
    await db.exec(migration)
    await db.exec(migration)
    await db.exec(`
      select set_config('request.jwt.claim.role', 'authenticated', false);
      select set_config('request.jwt.claim.sub', '${patient}', false);
      select set_config('request.headers', '{"x-appointcare-actor-id":"${clinicOwner}"}', false);
      set role authenticated;
      insert into public.appointments values ('${appointmentId}');
    `)
    await assert.rejects(db.query(`insert into public.activity_logs (action) values ('forged')`), /permission denied/i)
    await assert.rejects(db.query('select public.cleanup_expired_activity()'), /permission denied/i)
    assert.equal((await db.query('select id from public.activity_logs')).rows.length, 0)
    await db.exec(`
      select set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', false);
    `)
    assert.equal((await db.query('select id from public.activity_logs')).rows.length, 1)
    await db.exec(`
      reset role;
      select set_config('request.jwt.claim.role', 'service_role', false);
      select set_config('request.jwt.claim.sub', '', false);
      set role service_role;
      update public.appointments set id = id where id = '${appointmentId}';
      select set_config('request.headers', '{}', false);
      update public.appointments set id = id where id = '${appointmentId}';
    `)
    let rows = await db.query('select actor_identifier, actor_role, entity_id from public.activity_logs order by created_at, id')
    assert.ok(rows.rows.some(row => row.actor_identifier === patient && row.actor_role === 'patient'))
    assert.ok(rows.rows.some(row => row.actor_identifier === clinicOwner && row.actor_role === 'clinic'))
    assert.ok(rows.rows.some(row => row.actor_identifier === null && row.actor_role === 'system'))
    assert.ok(rows.rows.every(row => row.entity_id === appointmentId))
    await db.exec('reset role')
    await db.exec(`update public.activity_logs set created_at = now() - interval '91 days' where actor_identifier = '${patient}'`)
    await db.exec('set role service_role')
    const result = await db.query('select public.cleanup_expired_activity() as removed')
    assert.equal(result.rows[0].removed, 1)
    rows = await db.query('select actor_identifier from public.activity_logs')
    assert.equal(rows.rows.length, 2)
    await db.exec('reset role')
    await db.exec(`delete from public.profiles where id = '${clinicOwner}'`)
    const deleted = await db.query(`select actor_id, actor_identifier from public.activity_logs where actor_identifier = '${clinicOwner}'`)
    assert.equal(deleted.rows[0].actor_id, null)
    assert.equal(deleted.rows[0].actor_identifier, clinicOwner)
  } finally {
    await db.close()
  }
})

test('audit cleanup requires a valid secret and reports backlog and failures', async () => {
  const source = await fs.readFile(path.join(root, 'src', 'app', 'api', 'admin', 'activity', 'cleanup', 'route.ts'), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const require = createRequire(import.meta.url)
  let result = { data: 5000, error: null }
  let calls = 0
  const loadedModule = { exports: {} }
  vm.runInNewContext(compiled, {
    module: loadedModule, exports: loadedModule.exports,
    process: { env: { CRON_SECRET: 'a'.repeat(32) } },
    console: { error() {} },
    require(name) {
      if (name === 'next/server') return { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } }
      if (name === '@/lib/supabase/admin') return { createAdminClient: () => ({ rpc: async () => { calls++; return result } }) }
      return require(name)
    },
  })
  const request = (secret) => new Request('https://example.test', { headers: { authorization: `Bearer ${secret}` } })
  assert.equal((await loadedModule.exports.GET(request('wrong'))).status, 401)
  assert.equal(calls, 0)
  const success = await loadedModule.exports.GET(request('a'.repeat(32)))
  assert.equal(success.body.backlog, true)
  assert.equal(success.body.removed, 5000)
  result = { data: null, error: { message: 'database unavailable' } }
  assert.equal((await loadedModule.exports.POST(request('a'.repeat(32)))).status, 500)
})
