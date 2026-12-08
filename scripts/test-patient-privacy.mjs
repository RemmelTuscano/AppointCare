import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

test('database restricts profile and appointment access even with broad existing policies', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.role() returns text language sql as $$ select current_setting('request.jwt.claim.role', true) $$;
      create table public.profiles (id uuid primary key, email text);
      create table public.clinics (id uuid primary key, user_id uuid);
      create table public.appointments (id uuid primary key, patient_id uuid, clinic_id uuid, notes text);
      create table public.activity_logs (id uuid);
      grant usage on schema public, auth to authenticated;
      grant select, update on public.profiles, public.clinics, public.appointments, public.activity_logs to authenticated;
      grant insert on public.appointments to authenticated;
      alter table public.profiles enable row level security;
      alter table public.appointments enable row level security;
      create policy broad_profiles on public.profiles for all using (true) with check (true);
      create policy broad_appointments on public.appointments for all using (true) with check (true);
      insert into public.profiles values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','private'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','other');
      insert into public.clinics values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd');
      insert into public.appointments values
        ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc','private note'),
        ('ffffffff-ffff-4fff-8fff-ffffffffffff','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','11111111-1111-4111-8111-111111111111','other note');
    `)
    const migration = await fs.readFile(path.join(root, 'scripts', 'migrations', '20261202100000_patient_privacy.sql'), 'utf8')
    await db.exec(migration)
    await db.exec(migration)
    await db.exec("set role authenticated; select set_config('request.jwt.claim.role', 'authenticated', false); select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', false)")
    assert.equal((await db.query('select * from public.profiles')).rows.length, 1)
    assert.equal((await db.query('select * from public.appointments')).rows.length, 1)
    await assert.rejects(db.query("insert into public.appointments values ('22222222-2222-4222-8222-222222222222','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','cccccccc-cccc-4ccc-8ccc-cccccccccccc','')"), /row-level security/i)
    await assert.rejects(db.query("update public.appointments set patient_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'"), /participants cannot be changed/i)
    assert.equal((await db.query("update public.profiles set email = 'changed' where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' returning id")).rows.length, 0)
    await assert.rejects(db.query('select * from public.activity_logs'), /permission denied/i)
    await db.exec("select set_config('request.jwt.claim.sub', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', false)")
    assert.equal((await db.query('select * from public.profiles')).rows.length, 0)
    assert.equal((await db.query('select * from public.appointments')).rows.length, 1)
    await db.query("update public.appointments set notes = 'care note' where id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'")
    await db.exec("select set_config('request.jwt.claim.sub', '99999999-9999-4999-8999-999999999999', false)")
    assert.equal((await db.query('select * from public.appointments')).rows.length, 0)
  } finally {
    await db.close()
  }
})
