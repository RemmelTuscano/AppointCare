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
  { id: 'dental', user_id: 'owner-d', name: 'Dental Clinic', clinic_type: 'Dental', is_verified: true, address: 'Address', doctors: [{ id: 'd', is_available: true }] },
  { id: 'pending', user_id: 'owner-p', name: 'Pending Clinic', clinic_type: 'Dental', is_verified: false, address: 'Address', doctors: [{ id: 'p', is_available: true }] },
  { id: 'general', name: 'General Clinic', clinic_type: 'General Medicine', is_verified: true, address: 'Address', doctors: [{ id: 'g', is_available: true }] },
  { id: 'old', name: 'Older Clinic', clinic_type: null, is_verified: null, address: 'Address', doctors: [] },
]
const clinicTypes = load('src/lib/clinic-types.ts')

function fixture(search = '', payload = { clinics: rows }) {
  const states = []
  let index = 0
  let effectStarted = false
  const component = () => null
  const Pager = () => null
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
    '@/components/ui/clinic-ratings': { ClinicRatings: component },
    '@/components/ui/dashboard/appointment-pagination': { AppointmentPagination: Pager },
    '@/lib/appointment-pagination': load('src/lib/appointment-pagination.ts'),
    'lucide-react': new Proxy({}, { get: () => component }),
  }
  for (const name of ['card', 'button', 'calendar', 'dialog']) {
    mocks[`@/components/ui/${name}`] = new Proxy({}, { get: () => component })
  }
  const page = load('src/components/ui/dashboard/patient/clinics/page.tsx', mocks, {
    window: { location: { search } },
    fetch: async () => ({ ok: true, json: async () => payload }),
  }).default
  return { render: () => { index = 0; return page() }, Pager }
}

test('clinic categories paginate and reset when another category is selected', async () => {
  const clinics = Array.from({ length: 12 }, (_, index) => ({
    id: `dental-${index}`, name: `Dental ${index}`, clinic_type: 'Dental', is_verified: true, address: 'Address', doctors: [],
  }))
  const { render, Pager } = fixture('', { clinics })
  render()
  await new Promise(resolve => setImmediate(resolve))
  let page = render()
  find(page, node => node.type === 'button' && text(node).includes('Dental')).props.onClick()
  page = render()
  assert.equal(find(page, node => node.type === Pager).props.items.length, 10)
  find(page, node => node.type === Pager).props.onPageChange(2)
  page = render()
  assert.equal(find(page, node => node.type === Pager).props.items.length, 2)
  find(page, node => text(node).includes('Back to clinic types') && typeof node.props.onClick === 'function').props.onClick()
  page = render()
  find(page, node => node.type === 'button' && text(node).includes('Dental')).props.onClick()
  assert.equal(find(render(), node => node.type === Pager).props.page, 1)
})

test('category navigation shows all matching clinics and preserves unclassified clinics', async () => {
  const { render } = fixture()
  render()
  await new Promise(resolve => setImmediate(resolve))
  let page = render()
  assert.ok(find(page, node => node.type === 'button' && text(node).includes('Dental')))
  assert.ok(find(page, node => node.type === 'button' && text(node).includes('Unclassified')))
  assert.doesNotMatch(text(page), /Dental Clinic|General Clinic|Older Clinic/)

  find(page, node => node.type === 'button' && text(node).includes('Pediatrics')).props.onClick()
  page = render()
  assert.match(text(page), /No clinics are available in this category yet/)
  find(page, node => text(node).includes('Back to clinic types') && typeof node.props.onClick === 'function').props.onClick()
  page = render()
  find(page, node => node.type === 'button' && text(node).includes('Dental')).props.onClick()
  page = render()
  assert.match(text(page), /Dental Clinic/)
  assert.match(text(page), /Pending Clinic/)
  assert.doesNotMatch(text(page), /General Clinic|Older Clinic/)
  const verifiedCard = find(page, node => node.props?.className === 'flex h-full flex-col' && text(node).includes('Dental Clinic'))
  const pendingCard = find(page, node => node.props?.className === 'flex h-full flex-col' && text(node).includes('Pending Clinic'))
  assert.ok(find(verifiedCard, node => node.props?.className === 'sr-only' && text(node).includes('verified')))
  assert.equal(find(pendingCard, node => node.props?.className === 'sr-only'), null)
  assert.equal(find(pendingCard, node => node.props?.children === 'Pending verification' && node.props?.disabled === true).props.disabled, true)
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

test('a direct link to an unverified clinic cannot start booking', async () => {
  const { render } = fixture('?clinic=pending')
  render()
  await new Promise(resolve => setImmediate(resolve))
  const page = render()
  assert.match(text(page), /Pending Clinic/)
  assert.match(text(page), /pending verification and cannot accept appointment requests/)
  assert.doesNotMatch(text(page), /Choose a doctor|Continue to booking/)
  assert.equal(find(page, node => node.props?.className === 'sr-only' && text(node).includes('verified')), null)
})

test('a partial directory displays a warning and keeps clinics accessible', async () => {
  const { render } = fixture('', {
    clinics: [{ ...rows[0], clinic_type: null }],
    warning: 'Clinic categories are temporarily unavailable. Clinics are shown under Unclassified.',
  })
  render()
  await new Promise(resolve => setImmediate(resolve))
  let page = render()
  assert.match(text(page), /Clinic categories are temporarily unavailable/)
  find(page, node => node.type === 'button' && text(node).includes('Unclassified')).props.onClick()
  page = render()
  assert.match(text(page), /Dental Clinic/)
})

test('clinic directory includes both verification statuses without exposing pending clinic doctor details', async () => {
  let columns = ''
  let filter = null
  const query = {
    select(value) { columns = value; return this },
    eq(column, value) { filter = [column, value]; return this },
    order() { return this },
    range() { return this },
    async overrideTypes() { return { data: rows, count: rows.length, error: null } },
  }
  const route = load('src/app/api/clinics/route.ts', {
    '@supabase/supabase-js': { createClient: () => ({ from: () => query }) },
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
  }, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'test' } } })
  const result = await route.GET()
  assert.equal(result.status, 200)
  assert.match(columns, /\bclinic_type\b/)
  assert.equal(filter, null)
  assert.match(columns, /\bis_verified\b/)
  assert.equal(result.body.clinics[0].clinic_type, 'Dental')
  assert.equal(result.body.clinics[0].user_id, 'owner-d')
  assert.equal(result.body.clinics[0].doctors.length, 1)
  assert.equal(result.body.clinics[1].user_id, null)
  assert.equal(result.body.clinics[1].doctors.length, 0)
})

test('missing clinic type returns a warned partial directory without hiding other database failures', async () => {
  let responses = []
  const queries = []
  const route = load('src/app/api/clinics/route.ts', {
    '@supabase/supabase-js': { createClient: () => ({ from: () => {
      const current = {}
      queries.push(current)
      return {
        select(value) { current.columns = value; return this },
        eq(column, value) { current.filter = [column, value]; return this },
        order() { return this },
        range() { return this },
        async overrideTypes() {
          const response = responses.shift()
          return { ...response, count: response.data?.length ?? null }
        },
      }
    } }) },
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
  }, {
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'test' } },
    console: { error() {} },
  })
  for (const error of [
    { code: '42703', message: 'column clinics.clinic_type does not exist' },
    { code: 'PGRST204', message: "Could not find the 'clinic_type' column of 'clinics' in the schema cache" },
  ]) {
    responses = [{ data: null, error }, { data: [{ id: 'legacy', name: 'Clinic', is_verified: false, user_id: 'owner', doctors: [{ id: 'doctor' }] }], error: null }]
    queries.length = 0
    const result = await route.GET()
    assert.equal(result.status, 206)
    assert.match(result.body.warning, /temporarily unavailable/)
    assert.equal(result.body.clinics[0].clinic_type, null)
    assert.equal(queries.length, 2)
    assert.equal(queries[1].filter, undefined)
    assert.match(queries[1].columns, /\bis_verified\b/)
    assert.equal(result.body.clinics[0].user_id, null)
    assert.equal(result.body.clinics[0].doctors.length, 0)
    assert.doesNotMatch(queries[1].columns, /\bclinic_type\b/)
  }
  queries.length = 0
  responses = [{ data: null, error: { code: '42703', message: 'column clinics.address does not exist' } }]
  assert.equal((await route.GET()).status, 500)
  assert.equal(queries.length, 1)
  responses = [
    { data: null, error: { code: '42703', message: 'column clinics.clinic_type does not exist' } },
    { data: null, error: { message: 'database unavailable' } },
  ]
  assert.equal((await route.GET()).status, 500)
})

test('clinic directory retrieves every page even when the database limits page size', async () => {
  const offsets = []
  let offset = 0
  const query = {
    select() { return this },
    order() { return this },
    range(from) { offset = from; offsets.push(from); return this },
    async overrideTypes() { return { data: rows.slice(offset, offset + 2), count: rows.length, error: null } },
  }
  const route = load('src/app/api/clinics/route.ts', {
    '@supabase/supabase-js': { createClient: () => ({ from: () => query }) },
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
  }, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'test' } } })
  const result = await route.GET()
  assert.equal(result.status, 200)
  assert.equal(result.body.clinics.length, rows.length)
  assert.deepEqual(offsets, [0, 2])
})

test('clinic directory reports an error instead of returning an incomplete result', async () => {
  const query = {
    select() { return this },
    order() { return this },
    range() { return this },
    async overrideTypes() { return { data: [], count: 2, error: null } },
  }
  const route = load('src/app/api/clinics/route.ts', {
    '@supabase/supabase-js': { createClient: () => ({ from: () => query }) },
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
  }, {
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'test' } },
    console: { error() {} },
  })
  const result = await route.GET()
  assert.equal(result.status, 500)
  assert.equal(result.body.error, 'Unable to load the clinic directory.')
})
