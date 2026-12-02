import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const adminId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const firstPath = `${userId}/11111111-1111-4111-8111-111111111111.png`
const secondPath = `${userId}/22222222-2222-4222-8222-222222222222.pdf`
const secret = 'test-secret-with-more-than-32-characters'

function load(file, mocks = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loaded = { exports: {} }
  vm.runInNewContext(output, {
    module: loaded, exports: loaded.exports, Response, Request, File, FormData, Uint8Array, Date,
    process: { env: { IDENTITY_CLEANUP_SECRET: secret } },
    console: { error() {} },
    require(name) {
      if (name === 'node:crypto') return crypto
      if (name === 'next/server') return { NextResponse: Response }
      if (name === 'next/cache') return { revalidatePath() {} }
      if (name in mocks) return mocks[name]
      throw new Error(`Unexpected import: ${name}`)
    },
  })
  return loaded.exports
}

const identity = load('src/lib/identity-verification.ts')

function fixture(initial = {}) {
  const state = {
    rows: [], files: new Set(), user: { id: userId, app_metadata: {} }, profileRole: 'patient',
    emailConfirmed: true, removeError: false, authDeleted: false, onUpload: null,
    cleanupState: { id: true, last_success_at: new Date().toISOString() }, ...initial,
  }
  function from(table) {
    let operation = 'select'
    let values
    let filters = []
    let limit = Infinity
    const query = {
      select() { return query },
      eq(key, value) { filters.push((row) => row[key] === value); return query },
      is(key, value) { filters.push((row) => row[key] === value); return query },
      not(key, operator, value) {
        assert.equal(operator, 'is')
        filters.push((row) => row[key] !== value && row[key] !== undefined)
        return query
      },
      lte(key, value) { filters.push((row) => row[key] != null && row[key] <= value); return query },
      order() { return query },
      limit(value) { limit = value; return query },
      update(value) { operation = 'update'; values = value; return query },
      insert(value) { operation = 'insert'; values = value; return query },
      delete() { operation = 'delete'; return query },
      async execute() {
        if (table === 'profiles') return { data: [{ id: userId, role: state.profileRole }], error: null }
        if (table === 'identity_cleanup_state') {
          if (operation === 'update') Object.assign(state.cleanupState, values)
          return { data: [{ ...state.cleanupState }], error: null }
        }
        assert.equal(table, 'user_identity_verifications')
        if (operation === 'insert') {
          if (state.rows.some((row) => row.user_id === values.user_id)) return { data: null, error: { code: '23505', message: 'duplicate' } }
          const row = { document_path: null, previous_document_path: null, upload_path: null, reviewed_at: null, ...values }
          state.rows.push(row)
          return { data: [{ ...row }], error: null }
        }
        const selected = state.rows.filter((row) => filters.every((filter) => filter(row))).slice(0, limit)
        if (operation === 'update') for (const row of selected) Object.assign(row, values)
        if (operation === 'delete') state.rows = state.rows.filter((row) => !selected.includes(row))
        return { data: selected.map((row) => ({ ...row })), error: null }
      },
      async maybeSingle() {
        const result = await query.execute()
        return { data: result.data?.[0] ?? null, error: result.error }
      },
      async single() { return query.maybeSingle() },
      then(resolve, reject) { return query.execute().then(resolve, reject) },
    }
    return query
  }
  const admin = {
    from,
    storage: {
      from(bucket) {
        assert.equal(bucket, 'user_identity_documents')
        return {
          async upload(filePath) {
            state.files.add(filePath)
            await state.onUpload?.()
            return { error: null }
          },
          async remove(paths) {
            if (state.removeError) return { error: { message: 'storage unavailable' } }
            for (const filePath of paths) state.files.delete(filePath)
            return { error: null }
          },
        }
      },
    },
    auth: { admin: {
      async getUserById() {
        return { data: { user: { id: userId, email_confirmed_at: state.emailConfirmed ? '2026-01-01' : null } }, error: null }
      },
      async deleteUser() { state.authDeleted = true; return { error: null } },
    } },
  }
  const session = {
    from,
    auth: {
      async getUser() { return { data: { user: state.user }, error: null } },
      async signOut() {},
    },
  }
  const mocks = {
    '@/lib/supabase/server': { createClient: async () => session },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/identity-verification': identity,
  }
  return {
    state,
    upload: load('src/app/api/patient/identity/route.ts', mocks).POST,
    review: load('src/app/(dashboard)/admin/users/identity-actions.ts', mocks).reviewIdentity,
    cleanup: load('src/app/api/admin/identity/cleanup/route.ts', mocks).POST,
    deleteAccount: load('src/app/api/patient/delete-account/route.ts', mocks).DELETE,
  }
}

function uploadRequest(consent = 'yes') {
  const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'id.png', { type: 'image/png' })
  return { formData: async () => ({ get: (name) => name === 'document' ? file : consent }) }
}

test('validates document signatures, scoped paths and the 90-day access cutoff', () => {
  assert.equal(identity.identityDocumentType(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])).type, 'application/pdf')
  assert.equal(identity.identityDocumentType(new Uint8Array([1, 2, 3])), null)
  assert.equal(identity.isIdentityDocumentPath(firstPath, userId), true)
  assert.equal(identity.isIdentityDocumentPath(firstPath, adminId), false)
  const reviewed = Date.parse('2026-01-01T00:00:00Z')
  assert.equal(identity.identityDocumentUrlLifetime('2026-01-01T00:00:00Z', reviewed + identity.IDENTITY_RETENTION_MS), 0)
  assert.equal(identity.identityDocumentUrlLifetime('2026-01-01T00:00:00Z', reviewed + identity.IDENTITY_RETENTION_MS - 30000), 30)
})

test('requires consent and creates a pending submission without granting verification', async () => {
  const { state, upload } = fixture()
  assert.equal((await upload(uploadRequest('no'))).status, 400)
  assert.equal(state.rows.length, 0)
  assert.equal((await upload(uploadRequest())).status, 200)
  assert.equal(state.rows[0].status, 'pending')
  assert.equal(state.rows[0].upload_path, null)
  assert.ok(state.files.has(state.rows[0].document_path))
})

test('disables ID uploads when scheduled retention cleanup is unhealthy', async () => {
  const f = fixture({ cleanupState: { id: true, last_success_at: '2020-01-01T00:00:00.000Z' } })
  assert.equal((await f.upload(uploadRequest())).status, 503)
  assert.equal(f.state.rows.length, 0)
  assert.equal(f.state.files.size, 0)
})

test('a concurrent account deletion prevents upload finalization and cleans its file', async () => {
  const f = fixture()
  f.state.onUpload = async () => {
    assert.equal((await f.deleteAccount()).status, 409)
  }
  const response = await f.upload(uploadRequest())
  assert.equal(response.status, 409)
  assert.equal(f.state.rows[0].status, 'deleting')
  assert.equal(f.state.rows[0].upload_path, null)
  assert.equal(f.state.files.size, 0)
  assert.equal((await f.deleteAccount()).status, 200)
})

test('replacement retains cleanup tracking if removing the previous ID fails', async () => {
  const row = { user_id: userId, status: 'pending', document_path: firstPath, previous_document_path: null, upload_path: null }
  const f = fixture({ rows: [row], files: new Set([firstPath]), removeError: true })
  const response = await f.upload(uploadRequest())
  assert.equal(response.status, 200)
  assert.match((await response.json()).warning, /previous document/)
  assert.equal(row.previous_document_path, firstPath)
  assert.notEqual(row.document_path, firstPath)
  assert.equal(f.state.files.size, 2)
})

test('an approval during replacement prevents the new file from replacing the reviewed ID', async () => {
  const row = { user_id: userId, status: 'pending', document_path: firstPath, previous_document_path: null, upload_path: null }
  const f = fixture({ rows: [row], files: new Set([firstPath]) })
  f.state.onUpload = () => { row.status = 'approved'; row.reviewed_at = new Date().toISOString() }
  assert.equal((await f.upload(uploadRequest())).status, 409)
  assert.equal(row.document_path, firstPath)
  assert.equal(row.status, 'approved')
  assert.deepEqual([...f.state.files], [firstPath])
})

test('only an admin can approve the current ID of an email-confirmed user', async () => {
  const row = { user_id: userId, status: 'pending', document_path: firstPath }
  const f = fixture({ rows: [row] })
  assert.match((await f.review(userId, firstPath, 'approved')).error, /administrators/)
  f.state.user = { id: adminId, app_metadata: { role: 'admin' } }
  f.state.emailConfirmed = false
  assert.match((await f.review(userId, firstPath, 'approved')).error, /email/)
  f.state.emailConfirmed = true
  assert.match((await f.review(userId, secondPath, 'approved')).error, /changed/)
  assert.equal(row.status, 'pending')
  assert.equal((await f.review(userId, firstPath, 'approved')).success, true)
  assert.equal(row.status, 'approved')
  assert.ok(row.reviewed_at)
})

test('account deletion waits for in-flight upload and never deletes the account if storage removal fails', async () => {
  const row = { user_id: userId, status: 'pending', document_path: firstPath, upload_path: secondPath }
  const f = fixture({ rows: [row], files: new Set([firstPath]), removeError: true })
  assert.equal((await f.deleteAccount()).status, 409)
  assert.equal(row.status, 'deleting')
  assert.equal(f.state.authDeleted, false)
  row.upload_path = null
  assert.equal((await f.deleteAccount()).status, 500)
  assert.equal(f.state.authDeleted, false)
  f.state.removeError = false
  assert.equal((await f.deleteAccount()).status, 200)
  assert.equal(f.state.files.size, 0)
  assert.equal(f.state.authDeleted, true)
})

test('cleanup requires the secret and removes only expired, previous, or abandoned documents', async () => {
  const now = Date.now()
  const old = { user_id: userId, status: 'approved', document_path: firstPath, previous_document_path: null, upload_path: null, reviewed_at: new Date(now - identity.IDENTITY_RETENTION_MS - 1000).toISOString() }
  const freshId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const freshPath = `${freshId}/33333333-3333-4333-8333-333333333333.png`
  const previous = `${freshId}/44444444-4444-4444-8444-444444444444.png`
  const abandoned = `${freshId}/55555555-5555-4555-8555-555555555555.pdf`
  const fresh = {
    user_id: freshId, status: 'approved', document_path: freshPath, previous_document_path: previous,
    upload_path: abandoned, upload_reserved_at: new Date(now - 3600001).toISOString(),
    reviewed_at: new Date(now - identity.IDENTITY_RETENTION_MS + 60000).toISOString(),
  }
  const f = fixture({ rows: [old, fresh], files: new Set([firstPath, freshPath, previous, abandoned]) })
  assert.equal((await f.cleanup(new Request('https://example.test', { method: 'POST' }))).status, 401)
  const response = await f.cleanup(new Request('https://example.test', { method: 'POST', headers: { authorization: `Bearer ${secret}` } }))
  assert.equal(response.status, 200)
  assert.equal(old.document_path, null)
  assert.equal(old.status, 'approved')
  assert.equal(f.state.files.has(firstPath), false)
  assert.equal(f.state.files.has(freshPath), true)
  assert.equal(f.state.files.has(previous), false)
  assert.equal(f.state.files.has(abandoned), false)
  assert.equal(fresh.previous_document_path, null)
  assert.equal(fresh.upload_path, null)
})

test('cleanup reports storage failures and keeps tracking the document for retry', async () => {
  const row = { user_id: userId, status: 'approved', document_path: firstPath, previous_document_path: null, upload_path: null, reviewed_at: '2020-01-01T00:00:00.000Z' }
  const f = fixture({ rows: [row], files: new Set([firstPath]), removeError: true })
  const response = await f.cleanup(new Request('https://example.test', { method: 'POST', headers: { authorization: `Bearer ${secret}` } }))
  assert.equal(response.status, 500)
  assert.equal(row.document_path, firstPath)
  assert.equal(f.state.files.has(firstPath), true)
  assert.equal(f.state.cleanupState.last_success_at, null)
})
