import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const patient = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const clinic = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const otherClinic = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

test('rating migration restricts access and enforces completed patient visits and one editable rating', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create schema auth;
      create table auth.users (id uuid primary key);
      create table public.profiles (id uuid primary key, role text);
      create table public.clinics (id uuid primary key);
      create table public.appointments (patient_id uuid, clinic_id uuid, status text);
      insert into auth.users values ('${patient}'), ('${other}');
      insert into public.profiles values ('${patient}', 'patient'), ('${other}', 'clinic');
      insert into public.clinics values ('${clinic}'), ('${otherClinic}');
      insert into public.appointments values
        ('${patient}', '${clinic}', 'completed'),
        ('${patient}', '${otherClinic}', 'pending'),
        ('${other}', '${clinic}', 'completed');
    `)
    const migration = await fs.readFile(path.join(root, 'scripts', 'migrations', '20261202060000_clinic_ratings.sql'), 'utf8')
    await db.exec(migration)
    await db.exec(migration)
    await db.exec(`set role authenticated`)
    await assert.rejects(db.query('select * from public.clinic_ratings'), /permission denied/i)
    await assert.rejects(db.query(`select * from public.clinic_rating_summary('${clinic}')`), /permission denied/i)
    await db.exec('reset role; set role service_role')
    await assert.rejects(db.query(`insert into public.clinic_ratings (patient_id, clinic_id, stars) values ('${patient}', '${otherClinic}', 5)`), /completed appointment/)
    await assert.rejects(db.query(`insert into public.clinic_ratings (patient_id, clinic_id, stars) values ('${other}', '${clinic}', 5)`), /completed appointment/)
    await assert.rejects(db.query(`insert into public.clinic_ratings (patient_id, clinic_id, stars) values ('${patient}', '${clinic}', 6)`), /check constraint/)
    await db.exec(`insert into public.clinic_ratings (patient_id, clinic_id, stars, review) values ('${patient}', '${clinic}', 2, 'First review')`)
    await assert.rejects(db.query(`insert into public.clinic_ratings (patient_id, clinic_id, stars) values ('${patient}', '${clinic}', 3)`), /duplicate key/)
    await db.exec(`update public.clinic_ratings set stars = 5, review = 'Updated review' where patient_id = '${patient}' and clinic_id = '${clinic}'`)
    const summary = await db.query(`select * from public.clinic_rating_summary('${clinic}')`)
    assert.equal(Number(summary.rows[0].rating_count), 1)
    assert.equal(Number(summary.rows[0].average_rating), 5)
    await assert.rejects(db.query(`update public.clinic_ratings set clinic_id = '${otherClinic}'`), /ownership cannot be changed/)
    await db.exec('reset role')
    await db.exec(`delete from auth.users where id = '${patient}'`)
    const remaining = await db.query('select * from public.clinic_ratings')
    assert.equal(remaining.rows.length, 0)
  } finally {
    await db.close()
  }
})

async function loadRoute({ user = { id: patient }, role = 'patient', completed = true, saveError = null } = {}) {
  const source = await fs.readFile(path.join(root, 'src', 'app', 'api', 'clinics', 'ratings', 'route.ts'), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const state = { writes: [], reads: [] }
  function query(table) {
    const q = {
      select(columns) { state.reads.push({ table, columns }); return q },
      eq() { return q },
      order() { return q },
      range() { return q },
      limit() { return q },
      upsert(values) { state.writes.push(values); return Promise.resolve({ error: saveError }) },
      maybeSingle() {
        return Promise.resolve({ data: table === 'clinics' ? { id: clinic } : table === 'profiles' ? { role } : null, error: null })
      },
      then(resolve, reject) {
        return Promise.resolve({ data: table === 'appointments' ? (completed ? [{ id: 'visit' }] : []) : [{ stars: 4, review: 'Good', updated_at: '2026-01-01' }], error: null }).then(resolve, reject)
      },
    }
    return q
  }
  const loadedModule = { exports: {} }
  const admin = { from: query, rpc: () => ({ single: async () => ({ data: { rating_count: 1, average_rating: 4 }, error: null }) }) }
  vm.runInNewContext(compiled, {
    module: loadedModule, exports: loadedModule.exports, URL, console,
    require(name) {
      if (name === 'next/server') return { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200, headers: options.headers || {} }) } }
      if (name === '@/lib/supabase/admin') return { createAdminClient: () => admin }
      if (name === '@/lib/supabase/server') return { createClient: async () => ({ auth: { getUser: async () => ({ data: { user }, error: null }) } }) }
      throw new Error(`Unexpected import: ${name}`)
    },
  })
  return { ...loadedModule.exports, state }
}

test('ratings API requires authentication, hides reviewer identity, and limits editing to eligible patients', async () => {
  const unauthenticated = await loadRoute({ user: null })
  assert.equal((await unauthenticated.GET(new Request(`https://example.test/api/clinics/ratings?clinicId=${clinic}`))).status, 401)
  assert.equal((await unauthenticated.POST(new Request('https://example.test', { method: 'POST', body: '{}' }))).status, 401)

  const api = await loadRoute()
  const result = await api.GET(new Request(`https://example.test/api/clinics/ratings?clinicId=${clinic}&page=1`))
  assert.equal(result.status, 200)
  assert.equal(result.body.eligible, true)
  assert.equal(result.headers['Cache-Control'], 'private, no-store')
  assert.equal(result.body.ratings[0].review, 'Good')
  assert.ok(api.state.reads.some(({ table, columns }) => table === 'clinic_ratings' && columns === 'stars, review, updated_at'))
  assert.equal('patient_id' in result.body.ratings[0], false)
  assert.equal((await api.GET(new Request(`https://example.test/api/clinics/ratings?clinicId=${clinic}&page=0`))).status, 400)
  const noVisit = await loadRoute({ completed: false })
  assert.equal((await noVisit.GET(new Request(`https://example.test/api/clinics/ratings?clinicId=${clinic}`))).body.eligible, false)
  const clinicUser = await loadRoute({ role: 'clinic' })
  assert.equal((await clinicUser.GET(new Request(`https://example.test/api/clinics/ratings?clinicId=${clinic}`))).body.eligible, false)

  const request = (body) => new Request('https://example.test/api/clinics/ratings', { method: 'POST', body: JSON.stringify(body) })
  assert.equal((await api.POST(request({ clinicId: clinic, stars: 0 }))).status, 400)
  assert.equal((await api.POST(request({ clinicId: clinic, stars: 3, review: 'x'.repeat(1001) }))).status, 400)
  assert.equal((await api.POST(request({ clinicId: clinic, stars: 5, review: ' Good ', patient_id: other }))).status, 200)
  assert.equal(api.state.writes[0].patient_id, patient)
  assert.equal(api.state.writes[0].review, 'Good')
  const forbidden = await loadRoute({ saveError: { code: 'P0001', message: 'A completed appointment is required' } })
  assert.equal((await forbidden.POST(request({ clinicId: clinic, stars: 5 }))).status, 403)
})
