import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const require = createRequire(import.meta.url)

function load(file, mocks = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, console,
    require(name) {
      if (name in mocks) return mocks[name]
      return require(name)
    },
  })
  return loadedModule.exports
}

function find(node, type) {
  if (Array.isArray(node)) return node.flatMap((child) => find(child, type))
  if (!node || typeof node !== 'object') return []
  return [...(node.type === type ? [node] : []), ...find(node.props?.children, type)]
}

const pagination = load('src/lib/directory-pagination.ts')
const Pager = () => null
const component = () => null
const records = Array.from({ length: 23 }, (_, id) => ({
  id: String(id), name: `Clinic ${id}`, address: 'Address', is_verified: id < 8,
  full_name: `User ${id}`, email: 'user@example.test', phone: null, role: 'patient',
  created_at: '2026-01-01T00:00:00Z',
}))

for (const directory of ['users', 'clinics']) {
  test(`admin ${directory} retrieves a database page while keeping global counts`, async () => {
    const calls = []
    let failed = false
    const admin = {
      from(table) {
        let head = false
        let start = 0
        let end = records.length - 1
        let filter = false
        const q = {
          select(columns, options) { head = !!options?.head; return q },
          order() { return q },
          range(first, last) { start = first; end = last; calls.push([table, first, last]); return q },
          eq(column, value) { if (column === 'is_verified') filter = value; return q },
          in(column, ids) { calls.push([table, column, ...ids]); return q },
          then(resolve, reject) {
            const data = table === 'user_identity_verifications' ? [] : head ? null : records.slice(start, end + 1)
            const count = head && filter ? 8 : records.length
            return Promise.resolve({ data: failed ? null : data, count, error: failed ? { message: 'unavailable' } : null }).then(resolve, reject)
          },
        }
        return q
      },
    }
    const page = load(`src/app/(dashboard)/admin/${directory}/page.tsx`, {
      '@/lib/supabase/admin-access': { requireAdminClient: async () => admin },
      '@/lib/privacy-masking': { maskEmail: () => 'masked', maskPhone: () => null },
      '@/lib/account-role-label': { accountRoleLabel: (role) => role },
      '@/lib/directory-pagination': pagination,
      '@/components/ui/dashboard/directory-pagination': { DirectoryPagination: Pager },
      '@/components/ui/clinic-verification-button': { ClinicVerificationButton: component },
    }).default
    const tree = await page({ searchParams: Promise.resolve({ page: '2' }) })
    assert.deepEqual(calls[0], [directory === 'users' ? 'profiles' : 'clinics', 10, 19])
    assert.equal(find(tree, Pager)[0].props.total, 23)
    assert.equal(find(tree, Pager)[0].props.page, 2)
    if (directory === 'users') {
      const reviewLookup = calls.find(([table]) => table === 'user_identity_verifications')
      assert.deepEqual(reviewLookup.slice(2), records.slice(10, 20).map((record) => record.id))
    }
    failed = true
    const error = await page({ searchParams: Promise.resolve({ page: '1' }) })
    assert.equal(error.props.role, 'alert')
  })
}

test('directory page numbers reject invalid and unreasonable values', () => {
  for (const value of ['0', '-1', 'abc', '100001', ['2'], undefined]) assert.equal(pagination.directoryPage(value), 1)
  assert.equal(pagination.directoryPage('2'), 2)
})
