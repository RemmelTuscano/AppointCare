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
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const loaded = { exports: {} }
  vm.runInNewContext(output, {
    module: loaded, exports: loaded.exports, console,
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
    window: mocks.window,
  })
  return loaded.exports
}

function find(node, predicate) {
  if (Array.isArray(node)) return node.map((child) => find(child, predicate)).find(Boolean)
  if (!node || typeof node !== 'object') return null
  return predicate(node) ? node : find(node.props?.children, predicate)
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join('')
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  return node && typeof node === 'object' ? text(node.props?.children) : ''
}

async function fixture(clinicType = null, phone = '09123456789') {
  const state = []
  let index = 0
  let start
  let effects = []
  let clinic = {
    id: 'clinic', name: 'Clinic', address: 'Address', phone, email: null,
    description: null, is_verified: true, daily_capacity: 10, permit_url: null, clinic_type: clinicType,
  }
  const calls = []
  let updateError = null
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: { ...clinic }, error: null }),
    update: (values) => { calls.push(values); return query },
    single: async () => {
      if (updateError) return { data: null, error: updateError }
      clinic = { ...clinic, ...calls.at(-1) }
      return { data: { ...clinic }, error: null }
    },
  }
  const supabase = { auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) }, from: () => query }
  const Button = () => null
  const Dialog = () => null
  const part = () => null
  const page = load('src/app/(dashboard)/clinic/account/page.tsx', {
    react: {
      useState(initial) {
        const key = index++
        if (!(key in state)) state[key] = initial
        return [state[key], (value) => { state[key] = typeof value === 'function' ? value(state[key]) : value }]
      },
      useEffect: (callback) => { effects.push(callback) },
      useEffectEvent: (callback) => callback,
    },
    window: { setTimeout: (callback) => { start = callback; return 1 }, clearTimeout() {} },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@/lib/supabase/client': { createClient: () => supabase },
    '@/lib/clinic-types': load('src/lib/clinic-types.ts'),
    '@/components/ui/card': { Card: part, CardContent: part, CardDescription: part, CardHeader: part, CardTitle: part },
    '@/components/ui/button': { Button },
    '@/components/ui/dialog': { Dialog, DialogContent: part, DialogHeader: part, DialogTitle: part, DialogTrigger: part },
    '@/components/ui/input': { Input: part },
    '@/components/ui/label': { Label: part },
    '@/components/ui/change-password-dialog': { ChangePasswordDialog: part },
    '@/components/ui/clinic-supporting-documents': { ClinicSupportingDocuments: part },
    'lucide-react': new Proxy({}, { get: () => part }),
  }).default
  const render = () => { index = 0; effects = []; return page() }
  render()
  effects[0]()
  start()
  await new Promise((resolve) => setImmediate(resolve))
  const open = () => find(render(), (node) => node.type === Dialog).props.onOpenChange(true)
  const select = (value) => find(render(), (node) => node.type === 'select' && node.props.id === 'clinic-category').props.onChange({ target: { value } })
  const save = () => find(render(), (node) => node.type === Button && text(node).includes('Save clinic details')).props.onClick()
  const saveCategory = () => find(render(), (node) => node.type === Button && text(node).includes('Save category only')).props.onClick()
  return { render, open, select, save, saveCategory, calls, setError: (error) => { updateError = error } }
}

test('unclassified clinics can save a category without changing verification', async () => {
  const app = await fixture()
  assert.match(text(app.render()), /Unclassified/)
  app.open()
  const select = find(app.render(), (node) => node.type === 'select' && node.props.id === 'clinic-category')
  assert.equal(select.props.value, '')
  assert.equal(select.props.children[1].length, 8)
  app.select('Dental')
  await app.save()
  assert.equal(app.calls[0].clinic_type, 'Dental')
  assert.equal('is_verified' in app.calls[0], false)
  assert.match(text(app.render()), /Dental/)
})

test('a clinic can save its category without completing other missing profile fields', async () => {
  const app = await fixture(null, null)
  app.open()
  app.select('Dental')
  await app.saveCategory()
  assert.deepEqual(Object.keys(app.calls[0]), ['clinic_type'])
  assert.equal(app.calls[0].clinic_type, 'Dental')
  assert.match(text(app.render()), /Dental/)
})

test('existing categories can be changed, cancelled, or left unchanged', async () => {
  const app = await fixture('Dental')
  app.open()
  app.select('Pediatrics')
  app.open()
  assert.equal(find(app.render(), (node) => node.type === 'select').props.value, 'Dental')
  await app.save()
  assert.equal('clinic_type' in app.calls[0], false)
  app.open()
  app.select('Pediatrics')
  await app.save()
  assert.equal(app.calls[1].clinic_type, 'Pediatrics')
})

test('invalid categories and database failures are shown without claiming success', async () => {
  const app = await fixture()
  app.open()
  app.select('Invalid category')
  await app.save()
  assert.equal(app.calls.length, 0)
  assert.match(text(app.render()), /Select a valid clinic category/)
  app.select('Dental')
  app.setError({ code: 'PGRST204' })
  await app.save()
  assert.match(text(app.render()), /clinic-type migrations/)
  assert.doesNotMatch(text(app.render()), /Clinic details saved/)
})
