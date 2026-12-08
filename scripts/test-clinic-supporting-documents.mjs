import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import vm from 'node:vm'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

test('verification requires unchanged, existing evidence and denies direct user verification', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create schema auth;
      create function auth.role() returns text language sql as $$ select current_setting('request.jwt.claim.role', true) $$;
      create schema storage;
      create table storage.buckets (id text primary key, name text, public boolean);
      create table storage.objects (bucket_id text, name text);
      alter table storage.objects enable row level security;
      create table public.clinics (id uuid primary key, name text, user_id uuid, is_verified boolean, permit_url text);
      create function public.log_activity() returns trigger language plpgsql as $$ begin return coalesce(new, old); end $$;
      insert into public.clinics values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Clinic', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', false, 'permit.pdf');
    `)
    const migration = await fs.readFile(path.join(root, 'scripts', 'migrations', '20261202090000_clinic_supporting_documents.sql'), 'utf8')
    await db.exec(migration)
    await db.exec(migration)
    const clinic = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const document = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', false)")
    await assert.rejects(db.query(`update public.clinics set is_verified = true where id = $1`, [clinic]), /only administrators/i)
    await assert.rejects(db.query(`insert into public.clinics (id, is_verified) values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', true)`), /only administrators/i)
    await db.query("select set_config('request.jwt.claim.role', 'service_role', false)")
    await assert.rejects(db.query('select * from public.verify_clinic_with_documents($1, $2, $3)', [clinic, 'permit.pdf', document]), /required/i)
    await db.query(`insert into public.clinic_supporting_documents (id, clinic_id, document_path, description, status) values ($1, $2, 'support.pdf', 'License', 'ready')`, [document, clinic])
    await db.exec("insert into storage.objects values ('clinic_permits', 'permit.pdf'), ('clinic_supporting_documents', 'support.pdf')")
    await assert.rejects(db.query('select * from public.verify_clinic_with_documents($1, $2, $3)', [clinic, 'old.pdf', document]), /changed/i)
    assert.equal((await db.query('select * from public.verify_clinic_with_documents($1, $2, $3)', [clinic, 'permit.pdf', document])).rows.length, 1)
    await db.query("update public.clinic_supporting_documents set status = 'deleting' where id = $1", [document])
    assert.equal((await db.query('select is_verified from public.clinics where id = $1', [clinic])).rows[0].is_verified, true)
    await db.query('update public.clinics set is_verified = false where id = $1', [clinic])
    await assert.rejects(db.query('select * from public.verify_clinic_with_documents($1, $2, $3)', [clinic, 'permit.pdf', document]), /required/i)
    await db.exec('set role authenticated')
    await assert.rejects(db.query('select * from public.clinic_supporting_documents'), /permission denied/i)
    await assert.rejects(db.query('select * from public.verify_clinic_with_documents($1, $2, $3)', [clinic, 'permit.pdf', document]), /permission denied/i)
  } finally {
    await db.close()
  }
})

test('supporting document access is scoped to the verified clinic owner', async () => {
  const source = await fs.readFile(path.join(root, 'src', 'app', 'api', 'clinics', 'supporting-documents', 'route.ts'), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const loadedModule = { exports: {} }
  const state = { user: null, clinic: null, filteredClinic: null }
  const admin = {
    from(table) {
      if (table === 'clinics') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.clinic, error: null }) }) }) }
      assert.equal(table, 'clinic_supporting_documents')
      return { select: () => ({ eq: (column, value) => {
        assert.equal(column, 'clinic_id')
        state.filteredClinic = value
        return { order: async () => ({ data: [{ id: 'd', description: 'License', status: 'ready', document_path: 'private' }], error: null }) }
      } }) }
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'signed-url' }, error: null }) }) },
  }
  const mocks = {
    'node:crypto': { randomUUID: () => 'unused' },
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }) },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
  }
  vm.runInNewContext(compiled, { module: loadedModule, exports: loadedModule.exports, console, require(name) { if (!(name in mocks)) throw Error(name); return mocks[name] } })
  assert.equal((await loadedModule.exports.GET()).status, 401)
  state.user = { id: 'patient' }
  assert.equal((await loadedModule.exports.GET()).status, 403)
  state.clinic = { id: 'owned-clinic' }
  const response = await loadedModule.exports.GET()
  assert.equal(state.filteredClinic, 'owned-clinic')
  assert.equal(response.body.documents[0].url, 'signed-url')
  assert.equal('document_path' in response.body.documents[0], false)
})
