import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
function load(relativePath, mocks = {}) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, URL, Date,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.test', SUPABASE_SERVICE_ROLE_KEY: 'test-key' } },
    console: { error() {}, warn() {} },
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  })
  return loadedModule.exports
}

function fixture() {
  const state = { user: { id: 'patient' }, appointment: null, clinicId: 'clinic', clinicVerified: true, clinicError: null, doctor: { id: 'doctor', name: 'Doctor', specialization: 'Dentistry', is_available: true }, bookingError: null, unavailableDate: null, calendarError: null, queriedDate: null }
  const admin = {
    from(table) {
      if (table === 'clinics') return { select: () => ({ eq: () => ({
        single: async () => ({ data: { id: state.clinicId, is_verified: state.clinicVerified }, error: state.clinicError }),
        maybeSingle: async () => ({ data: { id: state.clinicId, is_verified: state.clinicVerified }, error: state.clinicError }),
      }) }) }
      if (table === 'doctors') {
        const query = { select: () => query, eq: () => query, single: async () => ({ data: state.doctor, error: null }) }
        return query
      }
      if (table === 'doctor_unavailable_dates') {
        const query = { select: () => query, eq: (column, value) => {
          if (column === 'unavailable_date') state.queriedDate = value
          return query
        }, maybeSingle: async () => ({ data: state.unavailableDate === state.queriedDate ? { doctor_id: 'doctor' } : null, error: state.calendarError }) }
        return query
      }
      assert.equal(table, 'appointments')
      return {
        select() {
          const query = {
            eq: () => query, in: () => query, gte: () => query,
            lt: async () => ({ count: 0, error: null }),
            order: () => ({ overrideTypes: async () => ({ data: state.appointment ? [state.appointment] : [], error: null }) }),
          }
          return query
        },
        insert(values) {
          if (!state.bookingError) state.appointment = { id: 'appointment', ...values }
          return { select: () => ({ single: async () => ({ data: state.appointment, error: state.bookingError }) }) }
        },
      }
    },
  }
  const session = { auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }
  const response = { json: (body, options = {}) => ({ body, status: options.status || 200 }) }
  const common = {
    'next/server': { NextResponse: response },
    '@/lib/supabase/server': { createClient: async () => session },
  }
  const calendar = load('src/lib/doctor-calendar.ts')
  const sessions = load('src/lib/appointment-session.ts', { './doctor-calendar': calendar })
  const { POST } = load('src/app/api/appointments/book/route.ts', {
    ...common,
    '@/lib/supabase/admin': { createAdminClient: (actor) => { assert.equal(actor, state.user.id); return admin } },
    '@/lib/services': load('src/lib/services.ts'),
    '@/lib/doctor-calendar': calendar,
    '@/lib/appointment-session': sessions,
  })
  const { GET } = load('src/app/api/clinic/appointments/route.ts', {
    ...common,
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/privacy-masking': load('src/lib/privacy-masking.ts'),
  })
  return { state, POST, GET }
}

const valid = { clinicId: 'clinic', doctorId: 'doctor', scheduledAt: '2099-12-01T00:00:00Z', service: 'Root Canal', notes: 'Patient note' }
const request = (body) => ({ json: async () => body })

test('selected service is saved separately from notes and returned to the owning clinic', async () => {
  const { state, POST, GET } = fixture()
  const booked = await POST(request(valid))
  assert.equal(booked.status, 200)
  assert.equal(state.appointment.service, 'Root Canal')
  assert.equal(state.appointment.notes, 'Patient note')
  state.user = { id: 'clinic-owner' }
  const response = await GET({ url: 'https://example.test/api/clinic/appointments?clinicId=clinic' })
  assert.equal(response.status, 200)
  assert.equal(response.body.appointments[0].service, 'Root Canal')
})

test('missing or inappropriate services are rejected without creating an appointment', async () => {
  const { state, POST } = fixture()
  for (const service of [undefined, '', '   ', 123, 'Cardiac Checkup']) {
    const response = await POST(request({ ...valid, service }))
    assert.equal(response.status, 400)
    assert.equal(state.appointment, null)
  }
})

test('unverified or revoked clinics cannot receive patient booking requests', async () => {
  const { state, POST } = fixture()
  for (const verified of [false, null]) {
    state.clinicVerified = verified
    const response = await POST(request(valid))
    assert.equal(response.status, 409)
    assert.equal(response.body.code, 'CLINIC_UNAVAILABLE')
    assert.equal(state.appointment, null)
  }
})

test('verification lookup errors and verification changes during booking are reported', async () => {
  const { state, POST } = fixture()
  state.clinicError = { message: 'database unavailable' }
  assert.equal((await POST(request(valid))).status, 500)
  state.clinicError = null
  state.bookingError = { code: 'P0001', message: 'Clinic is not verified for booking' }
  const response = await POST(request(valid))
  assert.equal(response.status, 409)
  assert.equal(response.body.code, 'CLINIC_UNAVAILABLE')
  assert.equal(state.appointment, null)
})

test('database errors do not report a successful booking', async () => {
  const { state, POST } = fixture()
  state.bookingError = { message: 'database unavailable' }
  assert.equal((await POST(request(valid))).status, 500)
})

test('doctor calendar blocks the Manila date, while other dates remain bookable', async () => {
  const { state, POST } = fixture()
  state.unavailableDate = '2099-12-02'
  const body = { ...valid, scheduledAt: '2099-12-02T00:00:00Z' }
  const blocked = await POST(request(body))
  assert.equal(state.queriedDate, '2099-12-02')
  assert.equal(blocked.status, 409)
  assert.equal(blocked.body.code, 'DOCTOR_DATE_UNAVAILABLE')
  assert.equal(state.appointment, null)
  assert.equal((await POST(request(valid))).status, 200)
})

test('only future session starts are accepted and a full session returns a conflict', async () => {
  const { state, POST } = fixture()
  assert.equal((await POST(request({ ...valid, scheduledAt: '2099-12-01T01:00:00Z' }))).status, 400)
  assert.equal((await POST(request({ ...valid, scheduledAt: '2000-12-01T00:00:00Z' }))).status, 400)
  state.bookingError = { code: 'P0001', message: 'Appointment session is full' }
  const response = await POST(request(valid))
  assert.equal(response.status, 409)
  assert.equal(response.body.code, 'SESSION_FULL')
  assert.equal(state.appointment, null)
})

test('sessions use Philippine dates and convert noon and later to afternoon', () => {
  const calendar = load('src/lib/doctor-calendar.ts')
  const sessions = load('src/lib/appointment-session.ts', { './doctor-calendar': calendar })
  assert.equal(sessions.sessionForDate(new Date('2099-12-01T03:59:59Z')), 'morning')
  assert.equal(sessions.sessionForDate(new Date('2099-12-01T04:00:00Z')), 'afternoon')
  assert.equal(sessions.isSessionStart(new Date('2099-12-01T00:00:00Z')), true)
  assert.equal(sessions.isSessionStart(new Date('2099-12-01T05:00:00Z')), true)
  assert.equal(sessions.isSessionStart(new Date('2099-12-01T05:00:01Z')), false)
  assert.match(sessions.formatAppointmentSession('2099-12-01T05:00:00Z'), /Afternoon session/)
})

test('calendar errors and database calendar conflicts are not reported as bookings', async () => {
  const { state, POST } = fixture()
  state.calendarError = { message: 'database unavailable' }
  assert.equal((await POST(request(valid))).status, 500)
  state.calendarError = null
  state.bookingError = { code: 'P0001', message: 'Doctor is unavailable on the selected date' }
  const response = await POST(request(valid))
  assert.equal(response.status, 409)
  assert.equal(response.body.code, 'DOCTOR_DATE_UNAVAILABLE')
})
