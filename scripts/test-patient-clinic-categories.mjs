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

function load(file, mocks = {}, globals = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, console, URLSearchParams, ...globals,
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
  for (const child of [element.props?.children].flat(Infinity)) {
    const result = find(child, predicate)
    if (result) return result
  }
  return null
}

function text(element) {
  if (typeof element === 'string' || typeof element === 'number') return String(element)
  if (!element || typeof element !== 'object') return ''
  return [element.props?.children].flat(Infinity).map(text).join(' ')
}

const rows = [
  { id: 'dental', name: 'Dental Clinic', clinic_type: 'Dental', address: 'Address', doctors: [{ id: 'd', is_available: true }] },
  { id: 'general', name: 'General Clinic', clinic_type: 'General Medicine', address: 'Address', doctors: [{ id: 'g', is_available: true }] },
  { id: 'old', name: 'Older Clinic', clinic_type: null, address: 'Address', doctors: [] },
]
const clinicTypes = load('src/lib/clinic-types.ts')

function fixture(search = '') {
  const states = []
  let index = 0
  let effectStarted = false
  const component = () => null
  const mocks = {
    react: {
      useState(initial) {
        const slot = index++
        if (!(slot in states)) states[slot] = initial
        return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value }]
      },
      useEffect(effect) { if (!effectStarted) { effectStarted = true; effect() } },
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'next/navigation': { useRouter: () => ({ push() {} }) },
    '@/lib/supabase/client': { createClient: () => ({}) },
    '@/lib/services': { getServicesBySpecialization: () => [] },
    '@/lib/doctor-calendar': {},
    '@/lib/appointment-session': { APPOINTMENT_SESSIONS: [] },
    '@/lib/clinic-types': clinicTypes,
    'lucide-react': new Proxy({}, { get: () => component }),
  }
  for (const name of ['card', 'button', 'calendar', 'dialog']) {
    mocks[`@/components/ui/${name}`] = new Proxy({}, { get: () => component })
  }
  const page = load('src/components/ui/dashboard/patient/clinics/page.tsx', mocks, {
    window: { location: { search } },
    fetch: async () => ({ ok: true, json: async () => ({ clinics: rows }) }),
  }).default
  return { render: () => { index = 0; return page() } }
}

test('category navigation shows only matching verified-directory clinics and preserves unclassified clinics', async () => {
  const { render } = fixture()
  render()
  await new Promise(resolve => setImmediate(resolve))
  let page = render()
  assert.ok(find(page, node => node.type === 'button' && text(node).includes('Dental')))
  assert.ok(find(page, node => node.type === 'button' && text(node).includes('Unclassified')))
  assert.doesNotMatch(text(page), /Dental Clinic|General Clinic|Older Clinic/)

  find(page, node => node.type === 'button' && text(node).includes('Pediatrics')).props.onClick()
  page = render()
  assert.match(text(page), /No verified clinics are available in this category yet/)
  find(page, node => text(node).includes('Back to clinic types') && typeof node.props.onClick === 'function').props.onClick()
  page = render()
  find(page, node => node.type === 'button' && text(node).includes('Dental')).props.onClick()
  page = render()
  assert.match(text(page), /Dental Clinic/)
  assert.doesNotMatch(text(page), /General Clinic|Older Clinic/)
  find(page, node => text(node) === 'View clinic' && typeof node.props.onClick === 'function').props.onClick()
  page = render()
  assert.match(text(page), /Choose a doctor/)
  find(page, node => text(node).includes('Back to clinics') && typeof node.props.onClick === 'function').props.onClick()
  page = render()
  find(page, node => text(node).includes('Back to clinic types') && typeof node.props.onClick === 'function').props.onClick()
  page = render()
  find(page, node => node.type === 'button' && text(node).includes('Unclassified')).props.onClick()
  page = render()
  assert.match(text(page), /Older Clinic/)
  assert.doesNotMatch(text(page), /Dental Clinic|General Clinic/)
})

test('a direct clinic link opens that clinic and returns to its category', async () => {
  const { render } = fixture('?clinic=dental')
  render()
  await new Promise(resolve => setImmediate(resolve))
  let page = render()
  assert.match(text(page), /Clinic information/)
  assert.match(text(page), /Dental Clinic/)
  find(page, node => text(node).includes('Back to clinics') && typeof node.props.onClick === 'function').props.onClick()
  page = render()
  assert.match(text(page), /Dental Clinic/)
  assert.doesNotMatch(text(page), /General Clinic|Older Clinic/)
})

test('clinic directory requests clinic type and continues to restrict results to verified clinics', async () => {
  let columns = ''
  let filter = null
  const query = {
    select(value) { columns = value; return this },
    eq(column, value) { filter = [column, value]; return this },
    async order() { return { data: rows, error: null } },
  }
  const route = load('src/app/api/clinics/route.ts', {
    '@supabase/supabase-js': { createClient: () => ({ from: () => query }) },
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
  }, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'test' } } })
  const result = await route.GET()
  assert.equal(result.status, 200)
  assert.match(columns, /\bclinic_type\b/)
  assert.deepEqual(filter, ['is_verified', true])
  assert.equal(result.body.clinics[0].clinic_type, 'Dental')
})
