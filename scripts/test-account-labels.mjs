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

function load(file, mocks) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, console,
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  })
  return loadedModule.exports
}

function find(element, predicate) {
  if (!element || typeof element !== 'object') return null
  if (predicate(element)) return element
  const children = typeof element.type === 'function' ? element.type(element.props) : element.props?.children
  for (const child of [children].flat(Infinity)) {
    const result = find(child, predicate)
    if (result) return result
  }
  return null
}

const labels = load(path.join('src', 'lib', 'account-role-label.ts'), {})
const baseMocks = {
  'react/jsx-runtime': require('react/jsx-runtime'),
  '@/lib/account-role-label': labels,
  'lucide-react': new Proxy({}, { get: (_, name) => String(name) }),
}

test('admin directory and profiles display account roles without calling users patients', async () => {
  const rows = ['patient', 'clinic', 'admin'].map((role, i) => ({ id: String(i), role, full_name: 'Example' }))
  const query = {
    select() { return this },
    order() { return this },
    async range() { return { data: rows, error: null, count: rows.length } },
    eq(_column, id) { this.id = id; return this },
    async single() { return { data: rows[Number(this.id)] } },
    async maybeSingle() { return { data: null, error: null } },
    async in() { return { data: [], error: null } },
  }
  const mocks = {
    ...baseMocks,
    'next/link': { default: 'link' },
    'next/navigation': { notFound: () => { throw new Error('not found') } },
    '@/lib/supabase/admin-access': { requireAdminClient: async () => ({ from: () => query }) },
    '@/lib/privacy-masking': { maskEmail: () => '', maskPhone: () => '' },
    '@/lib/directory-pagination': { DIRECTORY_PAGE_SIZE: 10, directoryPage: () => 1 },
    '@/components/ui/dashboard/directory-pagination': { DirectoryPagination: () => null },
    '@/lib/identity-verification': {
      IDENTITY_BUCKET: 'identity-documents',
      identityDocumentUrlLifetime: () => 0,
      isIdentityDocumentPath: () => false,
    },
    '@/components/ui/document-ocr': { DocumentOcr: () => null },
    '@/components/ui/identity-review': { IdentityReview: () => null },
  }
  const directory = load(path.join('src', 'app', '(dashboard)', 'admin', 'users', 'page.tsx'), mocks).default
  const profile = load(path.join('src', 'app', '(dashboard)', 'admin', 'users', '[id]', 'page.tsx'), mocks).default
  const page = await directory({ searchParams: Promise.resolve({}) })
  for (const label of ['user', 'clinic', 'admin']) {
    assert.ok(find(page, node => node.type === 'span' && node.props.children === label))
  }
  assert.equal(find(page, node => node.type === 'span' && node.props.children === 'patient'), null)
  const userProfile = await profile({ params: Promise.resolve({ id: '0' }) })
  assert.ok(find(userProfile, node => node.type === 'span' && node.props.children === 'user'))
})

test('sign-in keeps the existing patient role but displays User and gives a matching error', async () => {
  const states = []
  let index = 0
  let signedOut = false
  const mocks = {
    ...baseMocks,
    react: {
      useState(initial) {
        const slot = index++
        if (!(slot in states)) states[slot] = initial
        return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value }]
      },
      useEffect() {},
    },
    'next/navigation': { useRouter: () => ({ replace() {}, refresh() {} }) },
    '@/lib/supabase/client': { createClient: () => ({
      auth: {
        signInWithPassword: async () => ({ data: { user: { id: '1', user_metadata: { role: 'patient' } } }, error: null }),
        signOut: async () => { signedOut = true },
      },
      from: () => ({ select() { return this }, eq() { return this }, single: async () => ({ data: { role: 'patient' } }) }),
    }) },
    '@/lib/utils': { getSiteUrl: () => 'https://example.test' },
    '@/components/ui/brand-mark': { BrandMark: 'brand' },
  }
  for (const name of ['button', 'input', 'label', 'card']) {
    mocks[`@/components/ui/${name}`] = new Proxy({}, { get: (_, key) => String(key) })
  }
  const login = load(path.join('src', 'app', '(auth)', 'login', 'page.tsx'), mocks).default
  const render = () => { index = 0; return login() }
  let page = render()
  const option = find(page, node => node.type === 'option' && node.props.value === 'patient')
  assert.equal(option.props.children, 'User')
  find(page, node => node.type === 'select').props.onChange({ target: { value: 'clinic' } })
  page = render()
  await find(page, node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  page = render()
  assert.equal(signedOut, true)
  assert.match(find(page, node => node.props?.role === 'alert').props.children, /user account type.*user sign-in/)
})
