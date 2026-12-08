import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const nodeRequire = createRequire(import.meta.url)
function load(file, mocks = {}, globals = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, Date, console: { error() {}, warn() {} }, ...globals,
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  })
  return loadedModule.exports
}

const calendar = load('src/lib/doctor-calendar.ts')
const sessions = load('src/lib/appointment-session.ts', { './doctor-calendar': calendar })
const services = load('src/lib/services.ts')
const recommendations = load('src/lib/doctor-recommendations.ts', { '@/lib/doctor-calendar': calendar, '@/lib/services': services })
const { recommendDoctors } = recommendations
const clinicId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const originalId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const alternativeId = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const appointmentId = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
const preferredAt = '2099-12-01T00:00:00.000Z'
const doctors = () => [
  { id: originalId, name: 'Original', specialization: 'Dentistry', is_available: false, doctor_unavailable_dates: [] },
  { id: alternativeId, name: 'Alternative', specialization: ' dentistry ', is_available: true, doctor_unavailable_dates: [] },
  { id: 'other', name: 'Other', specialization: 'Cardiology', is_available: true, doctor_unavailable_dates: [] },
]
function inputs(overrides = {}) {
  return { doctors: doctors(), unavailableDates: [], appointments: [], originalDoctorId: originalId, preferredAt, service: 'Root Canal', now: new Date('2099-11-30T00:00:00Z'), ...overrides }
}

test('matches current specialization and service, and accommodates changes without stale recommendations', () => {
  const list = doctors()
  assert.equal(recommendDoctors(inputs({ doctors: list }))[0].doctorId, alternativeId)
  list[1].specialization = 'Cardiology'
  assert.equal(recommendDoctors(inputs({ doctors: list })).length, 0)
  list[1].specialization = 'Dentistry'
  list[1].is_available = false
  assert.equal(recommendDoctors(inputs({ doctors: list })).length, 0)
  list[0].specialization = null
  assert.equal(recommendDoctors(inputs({ doctors: list })).length, 0)
  list[0].specialization = 'Dentistry'
  list[1].is_available = true
  assert.equal(recommendDoctors(inputs({ doctors: list, service: 'Cardiac Checkup' })).length, 0)
})

test('skips unavailable dates and full sessions, including the original doctor only at a different session', () => {
  const list = doctors()
  list[0].is_available = true
  const appointments = Array.from({ length: 10 }, (_, index) => ({ id: String(index), scheduled_at: preferredAt }))
  const result = recommendDoctors(inputs({ doctors: list, appointments, unavailableDates: [{ doctor_id: alternativeId, unavailable_date: '2099-12-01' }] }))
  assert.equal(result.find((item) => item.doctorId === originalId).scheduledAt, '2099-12-01T05:00:00.000Z')
  assert.equal(result.find((item) => item.doctorId === alternativeId).scheduledAt, '2099-12-02T00:00:00.000Z')
  const reassignment = recommendDoctors(inputs({ doctors: list, appointments, excludeAppointmentId: '0' }))
  assert.equal(reassignment.find((item) => item.doctorId === alternativeId).scheduledAt, preferredAt)
  assert.notEqual(reassignment.find((item) => item.doctorId === originalId).scheduledAt, preferredAt)
})

function fixture() {
  const state = {
    user: { id: 'user' }, role: 'patient', verified: true, owner: true, appointmentClinic: clinicId,
    status: 'pending', cancellation: null, doctors: doctors(), appointments: [], calls: [], failPage: false, pageSize: 1,
  }
  const admin = {
    from(table) {
      const filters = []
      let start = 0
      let single = false
      let columns = ''
      const query = {
        select(value) { columns = value; return query },
        eq(column, value) { filters.push([column, value]); state.calls.push([table, column, value]); return query },
        in(column, value) { filters.push([column, value]); return query },
        gte() { return query }, lt() { return query }, order() { return query },
        range(value) { start = value; return query },
        maybeSingle() { single = true; return query },
        overrideTypes() { return query },
        then(resolve) {
          if (table === 'profiles') return resolve({ data: { role: state.role }, error: null })
          if (table === 'clinics') return resolve({ data: filters.some(([column]) => column === 'user_id') && !state.owner ? null : { id: clinicId, is_verified: state.verified }, error: null })
          if (table === 'appointments' && single) {
            const requestedClinic = filters.find(([column]) => column === 'clinic_id')?.[1]
            return resolve({ data: requestedClinic === state.appointmentClinic ? { id: appointmentId, doctor_id: originalId, service: 'Root Canal', status: state.status, cancellation_request_status: state.cancellation } : null, error: null })
          }
          if (state.failPage && start > 0) return resolve({ data: [], count: 10, error: null })
          const rows = table === 'doctors' ? state.doctors : state.appointments.filter((item) => ['pending', 'confirmed'].includes(item.status))
          state.calls.push([table, 'columns', columns])
          return resolve({ data: rows.slice(start, start + state.pageSize), count: rows.length, error: null })
        },
      }
      return query
    },
  }
  const { POST } = load('src/app/api/appointments/recommendations/route.ts', {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200, headers: options.headers || {} }) } },
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }) },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/doctor-calendar': calendar,
    '@/lib/appointment-session': sessions,
    '@/lib/doctor-recommendations': recommendations,
    '@/lib/identity-verification': load('src/lib/identity-verification.ts'),
  })
  const request = (body) => POST({ json: async () => body })
  return { state, request }
}
const booking = { clinicId, doctorId: originalId, service: 'Root Canal', preferredAt }
const appointment = { appointmentId, preferredAt }

test('endpoint enforces patient access and clinic appointment ownership', async () => {
  const { state, request } = fixture()
  state.user = null
  assert.equal((await request(booking)).status, 401)
  state.user = { id: 'user' }
  state.role = 'clinic'
  assert.equal((await request(booking)).status, 403)
  state.role = 'patient'
  state.verified = false
  assert.equal((await request(booking)).status, 404)
  state.owner = false
  assert.equal((await request(appointment)).status, 403)
  state.owner = true
  state.appointmentClinic = 'another-clinic'
  assert.equal((await request(appointment)).status, 404)
  state.appointmentClinic = clinicId
  state.cancellation = 'pending'
  assert.equal((await request(appointment)).status, 409)
  state.cancellation = null
  state.status = 'cancelled'
  assert.equal((await request(appointment)).status, 409)
  assert.equal((await request({ ...booking, preferredAt: 'bad' })).status, 400)
})

test('endpoint loads all pages, excludes cancelled capacity, and returns no patient fields', async () => {
  const { state, request } = fixture()
  state.appointments = Array.from({ length: 10 }, (_, index) => ({ id: String(index), status: index === 9 ? 'cancelled' : 'confirmed', scheduled_at: preferredAt }))
  const response = await request(booking)
  assert.equal(response.status, 200)
  assert.equal(response.headers['Cache-Control'], 'private, no-store')
  assert.equal(response.body.recommendations[0].doctorId, alternativeId)
  assert.equal(response.body.recommendations[0].scheduledAt, preferredAt)
  assert.ok(state.calls.filter(([table, kind]) => table === 'doctors' && kind === 'columns').length > 1)
  assert.ok(state.calls.some(([table, column, value]) => table === 'doctors' && column === 'clinic_id' && value === clinicId))
  assert.ok(state.calls.some(([table, column, value]) => table === 'appointments' && column === 'clinic_id' && value === clinicId))
  assert.ok(state.calls.filter(([, kind]) => kind === 'columns').every(([, , columns]) => !/patient|notes/i.test(columns)))
  state.failPage = true
  assert.equal((await request(booking)).status, 503)
})

test('clinic reassignment excludes its own appointment from capacity', async () => {
  const { state, request } = fixture()
  state.appointments = Array.from({ length: 10 }, (_, index) => ({ id: index === 0 ? appointmentId : String(index), status: 'confirmed', scheduled_at: preferredAt }))
  const response = await request(appointment)
  assert.equal(response.status, 200)
  assert.equal(response.body.recommendations[0].doctorId, alternativeId)
  assert.equal(response.body.recommendations[0].scheduledAt, preferredAt)
})

function find(node, predicate) {
  if (Array.isArray(node)) return node.map((item) => find(item, predicate)).find(Boolean)
  if (!node || typeof node !== 'object') return null
  if (predicate(node)) return node
  return find(node.props?.children, predicate)
}

test('clinic follow-up and reassignment suggestions refresh doctor details before selection', async () => {
  for (const status of ['confirmed', 'completed']) {
    const state = []
    let index = 0
    const appointmentRow = { id: appointmentId, clinic_id: clinicId, doctor_id: originalId, status, scheduled_at: preferredAt, service: 'Root Canal', patient: null, doctor: null, clinic: null }
    const currentDoctors = doctors()
    currentDoctors[0].is_available = true
    const Recommendations = () => null
    const component = () => null
    const mocks = {
      react: {
        useState(initial) {
          const slot = index++
          const values = { 0: [appointmentRow], 1: currentDoctors, 2: false, 13: appointmentRow, 14: new Date(2099, 11, 1), 16: 'morning', 17: originalId }
          if (!(slot in state)) state[slot] = slot in values ? values[slot] : initial
          return [state[slot], (value) => { state[slot] = typeof value === 'function' ? value(state[slot]) : value }]
        },
        useEffect() {}, useEffectEvent: (callback) => callback,
      },
      'react/jsx-runtime': nodeRequire('react/jsx-runtime'),
      'next/link': { default: component },
      '@base-ui/react/tabs': { Tabs: { Root: component, List: component, Tab: component, Panel: component } },
      'lucide-react': new Proxy({}, { get: () => component }),
      '@/lib/supabase/client': { createClient: () => ({
        from() {
          const query = { select: () => query, eq: async () => ({ data: currentDoctors, error: null }) }
          return query
        },
      }) },
      '@/components/ui/doctor-recommendations': { DoctorRecommendations: Recommendations },
      '@/components/ui/dashboard/appointment-pagination': { AppointmentPagination: component },
      '@/lib/appointment-pagination': load('src/lib/appointment-pagination.ts'),
      '@/lib/schedule-id': load('src/lib/schedule-id.ts'),
      '@/lib/doctor-name': load('src/lib/doctor-name.ts'),
      '@/lib/doctor-calendar': calendar,
      '@/lib/appointment-session': sessions,
      '@/lib/clinic-appointment-filters': load('src/lib/clinic-appointment-filters.ts', {
        '@/lib/schedule-id': load('src/lib/schedule-id.ts'), '@/lib/doctor-calendar': calendar, '@/lib/appointment-session': sessions,
      }),
      '@/lib/doctor-recommendations': recommendations,
      '@/lib/services': services,
      '@/lib/notification-status': {},
    }
    for (const name of ['card', 'button', 'badge', 'input', 'label', 'calendar', 'dialog']) {
      mocks[`@/components/ui/${name}`] = new Proxy({}, { get: () => component })
    }
    const page = load('src/components/ui/dashboard/clinic/appointments/page.tsx', mocks).default
    const render = () => { index = 0; return page() }
    const control = find(render(), (node) => node.type === Recommendations)
    assert.equal(control.props.context.appointmentId, appointmentId)
    const suggestion = { doctorId: alternativeId, specialization: 'Dentistry', scheduledAt: '2099-12-02T05:00:00.000Z' }
    currentDoctors[1].is_available = false
    await assert.rejects(control.props.onChoose(suggestion, new AbortController().signal), /changed/)
    currentDoctors[1].is_available = true
    await control.props.onChoose(suggestion, new AbortController().signal)
    assert.equal(state[17], alternativeId)
    assert.equal(calendar.calendarDateKey(state[14]), '2099-12-02')
    assert.equal(state[16], 'afternoon')
  }
})

test('recommendation control sends the right context, handles errors, and applies a selection', async () => {
  const states = []
  let index = 0
  let response = { ok: false, error: 'Availability check failed' }
  let sent
  let selected
  const Button = () => null
  const { DoctorRecommendations } = load('src/components/ui/doctor-recommendations.tsx', {
    react: {
      useState(initial) {
        const slot = index++
        if (!(slot in states)) states[slot] = initial
        return [states[slot], (value) => { states[slot] = typeof value === 'function' ? value(states[slot]) : value }]
      },
      useRef(initial) {
        const slot = index++
        if (!(slot in states)) states[slot] = { current: initial }
        return states[slot]
      },
      useEffect() {},
    },
    'react/jsx-runtime': nodeRequire('react/jsx-runtime'),
    '@/components/ui/button': { Button },
    '@/lib/appointment-session': sessions,
    '@/lib/doctor-name': load('src/lib/doctor-name.ts'),
  }, {
    AbortController,
    fetch: async (_url, options) => { sent = JSON.parse(options.body); return { ok: response.ok, json: async () => response } },
  })
  const props = { context: { kind: 'appointment', appointmentId }, preferredAt, onChoose: async (item) => { selected = item } }
  const render = () => { index = 0; return DoctorRecommendations(props) }
  const button = (label) => find(render(), (node) => node.type === Button && node.props.children === label)
  button('Find alternatives').props.onClick()
  await new Promise(setImmediate)
  assert.equal(find(render(), (node) => node.props?.role === 'alert').props.children, 'Availability check failed')
  assert.equal(sent.appointmentId, appointmentId)
  assert.equal(sent.preferredAt, preferredAt)
  response = { ok: true, recommendations: [{ doctorId: alternativeId, doctorName: 'Alternative', specialization: 'Dentistry', scheduledAt: preferredAt }] }
  button('Find alternatives').props.onClick()
  await new Promise(setImmediate)
  response = { ok: true, recommendations: [] }
  button('Select').props.onClick()
  await new Promise(setImmediate)
  assert.equal(selected, undefined)
  assert.match(find(render(), (node) => node.props?.role === 'alert').props.children, /changed/)
  response = { ok: true, recommendations: [{ doctorId: alternativeId, doctorName: 'Alternative', specialization: 'Dentistry', scheduledAt: preferredAt }] }
  button('Refresh alternatives').props.onClick()
  await new Promise(setImmediate)
  button('Select').props.onClick()
  await new Promise(setImmediate)
  assert.equal(selected.doctorId, alternativeId)
})

if (process.env.RECOMMENDATION_BENCHMARK === '1') {
  test('local in-memory recommendation benchmark (not endpoint latency)', () => {
    const sampleDoctors = Array.from({ length: 100 }, (_, index) => ({
      id: String(index), name: `Doctor ${index}`, specialization: 'Dentistry', is_available: true,
    }))
    const sampleAppointments = Array.from({ length: 280 }, (_, index) => ({
      id: String(index), scheduled_at: new Date(new Date(preferredAt).getTime() + Math.floor(index / 20) * 86400000 + (index % 20 >= 10 ? 18000000 : 0)).toISOString(),
    }))
    const sample = inputs({ doctors: sampleDoctors, appointments: sampleAppointments, originalDoctorId: '0' })
    for (let index = 0; index < 20; index++) recommendDoctors(sample)
    const durations = []
    for (let index = 0; index < 200; index++) {
      const start = performance.now()
      recommendDoctors(sample)
      durations.push(performance.now() - start)
    }
    durations.sort((a, b) => a - b)
    console.log(`In-memory p95: ${durations[189].toFixed(2)} ms (200 sequential samples, 100 doctors, 280 appointments; excludes database/network)`)
  })
}
