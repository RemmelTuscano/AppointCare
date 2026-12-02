import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const otherId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const reviewerId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

test('identity migration enforces access boundaries and invalidates identity on name changes', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create schema auth;
      create schema storage;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create table public.profiles (id uuid primary key references auth.users(id) on delete cascade, full_name text);
      alter table public.profiles enable row level security;
      grant usage on schema public, auth, storage to authenticated, service_role;
      grant execute on function auth.uid() to authenticated;
      grant select, update on public.profiles to authenticated;
      create policy own_profile on public.profiles for all to authenticated
        using (id = auth.uid()) with check (id = auth.uid());
      create table storage.buckets (id text primary key, name text, public boolean);
      create table storage.objects (bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant select, insert, update, delete on storage.objects to authenticated, service_role;
      create policy permissive_storage on storage.objects for all to authenticated
        using (true) with check (true);
      insert into auth.users (id) values ('${userId}'), ('${otherId}'), ('${reviewerId}');
      insert into public.profiles (id, full_name) values ('${userId}', 'Original Name'), ('${otherId}', 'Other');
    `)
    const migration = await fs.readFile(path.join(root, 'scripts', 'migrations', '20261202040000_user_identity_verification.sql'), 'utf8')
    await db.exec(migration)
    await db.exec(`
      insert into public.user_identity_verifications (user_id, status, document_path, reviewed_at, reviewed_by)
      values ('${userId}', 'approved', '${userId}/11111111-1111-4111-8111-111111111111.png', '2026-01-01T00:00:00Z', '${reviewerId}'),
             ('${otherId}', 'pending', '${otherId}/22222222-2222-4222-8222-222222222222.png', null, null);
      insert into storage.objects (bucket_id, name) values ('user_identity_documents', 'private-id'), ('other', 'ordinary-file');
      select set_config('request.jwt.claim.sub', '${userId}', false);
      set role authenticated;
    `)

    const own = await db.query('select user_id, status from public.user_identity_verifications')
    assert.deepEqual(own.rows.map((row) => row.user_id), [userId])
    await assert.rejects(db.query('select document_path from public.user_identity_verifications'), /permission denied/i)
    await assert.rejects(db.query("update public.user_identity_verifications set status = 'approved'"), /permission denied/i)
    await assert.rejects(db.query('select * from public.identity_cleanup_state'), /permission denied/i)
    const visibleStorage = await db.query('select bucket_id from storage.objects')
    assert.deepEqual(visibleStorage.rows.map((row) => row.bucket_id), ['other'])
    await assert.rejects(db.query("insert into storage.objects values ('user_identity_documents', 'unauthorized')"), /row-level security/i)

    await db.exec(`update public.profiles set full_name = 'Changed Name' where id = '${userId}'; reset role;`)
    const changed = await db.query(`select status, reviewed_at from public.user_identity_verifications where user_id = '${userId}'`)
    assert.equal(changed.rows[0].status, 'rejected')
    assert.equal(new Date(changed.rows[0].reviewed_at).toISOString(), '2026-01-01T00:00:00.000Z')
    await assert.rejects(db.query(`update public.user_identity_verifications set upload_path = 'incomplete' where user_id = '${userId}'`), /check constraint/i)
    await db.exec(`delete from auth.users where id = '${userId}';`)
    const remaining = await db.query(`select user_id from public.user_identity_verifications where user_id = '${userId}'`)
    assert.equal(remaining.rows.length, 0)
  } finally {
    await db.close()
  }
})
