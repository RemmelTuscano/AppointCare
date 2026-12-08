import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))

function loadModule(relativePath, mocks) {
  const source = fs.readFileSync(path.join(scriptDir, '..', relativePath), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule,
    exports: loadedModule.exports,
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
    URL,
    console,
    process,
  }, { filename: relativePath })
  return loadedModule.exports
}

function session(user, error = null) {
  return { auth: { getUser: async () => ({ data: { user }, error }) } }
}

const privacyMasking = loadModule('src/lib/privacy-masking.ts', {})

test('follow-ups require clinic ownership and create a separate appointment only for completed visits', async () => {
  let user = null
  let clinic = null
  let doctor = null
  let blocked = null
  let insertError = null
  let notificationFails = false
  let inserted = null
  let notifications = 0
  const original = {
    id: 'original', clinic_id: 'clinic-a', patient_id: 'patient', status: 'completed', service: 'Checkup',
    patient: { full_name: 'Patient', email: 'patient@example.test', phone: null },
    clinic: { user_id: 'owner', name: 'Clinic', address: 'Address' },
  }
  const admin = {
    from(table) {
      if (table === 'clinics') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: clinic, error: null }) }) }) }
      if (table === 'doctors') return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: doctor, error: null }) }) }) }) }
      if (table === 'doctor_unavailable_dates') return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: blocked, error: null }) }) }) }) }
      assert.equal(table, 'appointments')
      return {
        select: () => ({ eq: () => ({ eq: (column, clinicId) => ({ maybeSingle: () => ({
          overrideTypes: async () => ({ data: clinicId === original.clinic_id ? { ...original } : null, error: null }),
        }) }) }) }),
        insert: values => ({ select: () => ({ single: async () => {
          if (insertError) return { data: null, error: insertError }
          inserted = { id: 'follow-up', ...values }
          return { data: inserted, error: null }
        } }) }),
      }
    },
  }
  const sessions = loadModule('src/lib/appointment-session.ts', {
    './doctor-calendar': loadModule('src/lib/doctor-calendar.ts', {}),
  })
  const { POST } = loadModule('src/app/api/appointments/follow-up/route.ts', {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
    '@/lib/supabase/server': { createClient: async () => session(user) },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/doctor-calendar': { clinicDateKey: () => '2099-01-03' },
    '@/lib/appointment-session': sessions,
    '@/lib/services': { getServicesBySpecialization: specialty => specialty === 'General' ? ['Checkup'] : [] },
    '@/lib/activity': { recordActivity: async () => {} },
    '@/lib/notifications': {
      dispatchAutomatedNotifications: async payload => {
        notifications++
        assert.equal(payload.type, 'follow_up')
        assert.equal(payload.appointmentId, 'follow-up')
        if (notificationFails) throw new Error('provider failure')
        return { inAppNotifications: [] }
      },
      storeInAppNotifications: async () => {},
    },
  })
  const request = (date = '2099-01-03T00:00:00Z') => ({ json: async () => ({
    appointmentId: 'original', newScheduledAt: date, newDoctorId: 'doctor',
  }) })
  assert.equal((await POST(request())).status, 401)
  user = { id: 'owner' }
  assert.equal((await POST(request())).status, 403)
  clinic = { id: 'other-clinic' }
  assert.equal((await POST(request())).status, 404)
  clinic = { id: 'clinic-a' }
  original.status = 'confirmed'
  assert.equal((await POST(request())).status, 409)
  original.status = 'completed'
  assert.equal((await POST(request('2000-01-03T00:00:00Z'))).status, 400)
  assert.equal((await POST(request())).status, 409)
  doctor = { id: 'doctor', name: 'Doctor', specialization: 'Other', is_available: true }
  assert.equal((await POST(request())).status, 409)
  doctor.specialization = 'General'
  blocked = { doctor_id: 'doctor' }
  assert.equal((await POST(request())).status, 409)
  blocked = null
  insertError = { code: 'P0001', message: 'Appointment session is full' }
  assert.equal((await POST(request())).status, 409)
  insertError = { code: 'P0001', message: 'Follow-up requires a completed appointment' }
  assert.equal((await POST(request())).status, 409)
  insertError = { code: 'PGRST204', message: "Could not find the 'follow_up_of' column of 'appointments' in the schema cache" }
  const missingSchema = await POST(request())
  assert.equal(missingSchema.status, 503)
  assert.match(missingSchema.body.error, /administrator.*database/)
  insertError = { code: '42703', message: 'column appointments.follow_up_of does not exist' }
  assert.equal((await POST(request())).status, 503)
  insertError = { code: 'PGRST204', message: "Could not find the 'notes' column of 'appointments' in the schema cache" }
  assert.equal((await POST(request())).status, 500)
  assert.equal(inserted, null)
  assert.equal(notifications, 0)
  insertError = null
  const result = await POST(request())
  assert.equal(result.status, 200)
  assert.equal(result.body.appointment.id, 'follow-up')
  assert.equal(inserted.follow_up_of, original.id)
  assert.equal(inserted.status, 'confirmed')
  assert.equal(original.status, 'completed')
  notificationFails = true
  const warning = await POST(request())
  assert.equal(warning.status, 200)
  assert.match(warning.body.notificationError, /created/)
})

test('admin access requires verified server-controlled metadata', async () => {
  const admin = { privileged: true }
  let user = null
  let calls = 0
  const { requireAdminClient } = loadModule('src/lib/supabase/admin-access.ts', {
    'server-only': {},
    'next/navigation': { redirect: (url) => { throw new Error(`redirect:${url}`) } },
    '@/lib/supabase/server': { createClient: async () => session(user) },
    '@/lib/supabase/admin': { createAdminClient: () => { calls++; return admin } },
  })

  await assert.rejects(requireAdminClient(), /redirect:\/login/)
  user = { app_metadata: {}, user_metadata: { role: 'admin' } }
  await assert.rejects(requireAdminClient(), /redirect:\/$/)
  assert.equal(calls, 0)
  user = { app_metadata: { role: 'admin' } }
  assert.equal(await requireAdminClient(), admin)
  assert.equal(calls, 1)
})

test('clinic appointments require authentication and ownership before querying data', async () => {
  let user = null
  let clinic = null
  let clinicError = null
  let appointmentError = null
  let appointmentQueries = 0
  let queriedClinic = null
  const admin = {
    from(table) {
      if (table === 'clinics') {
        return { select: () => ({ eq: (column, value) => {
          assert.equal(column, 'user_id')
          assert.equal(value, user.id)
          return { maybeSingle: async () => ({ data: clinic, error: clinicError }) }
        } }) }
      }
      assert.equal(table, 'appointments')
      appointmentQueries++
      return { select: (columns) => ({ eq: (column, value) => {
        assert.equal(column, 'clinic_id')
        queriedClinic = value
        return { order: () => ({ overrideTypes: async () => ({
          data: [
            { id: 'appointment', patient: { full_name: 'Patient', email: 'patient@example.test', phone: '09123456789' } },
            { id: 'missing-patient', patient: null },
            { id: 'missing-contact', patient: { full_name: 'Patient', email: null, phone: null } },
          ],
          error: columns.includes('location') ? { message: 'column profiles.location does not exist' } : appointmentError,
        }) }) }
      } }) }
    },
  }
  const { GET } = loadModule('src/app/api/clinic/appointments/route.ts', {
    '@/lib/supabase/server': { createClient: async () => session(user) },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/privacy-masking': privacyMasking,
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200, headers: options.headers }) } },
  })
  const request = (id) => ({ url: `https://example.test/api/clinic/appointments${id ? `?clinicId=${id}` : ''}` })

  assert.equal((await GET(request())).status, 400)
  assert.equal((await GET(request('clinic-a'))).status, 401)
  user = { id: 'user-a' }
  assert.equal((await GET(request('clinic-a'))).status, 403)
  clinic = { id: 'clinic-b' }
  assert.equal((await GET(request('clinic-a'))).status, 403)
  assert.equal(appointmentQueries, 0)
  clinicError = { message: 'database failure' }
  assert.equal((await GET(request('clinic-a'))).status, 500)
  assert.equal(appointmentQueries, 0)
  clinicError = null
  clinic = { id: 'clinic-a' }
  const response = await GET(request('clinic-a'))
  assert.equal(response.status, 200)
  assert.equal(response.body.appointments[0].id, 'appointment')
  assert.equal(response.body.appointments[0].patient.full_name, 'Patient')
  assert.equal(response.body.appointments[0].patient.email, 'pat****@example.test')
  assert.equal(response.body.appointments[0].patient.phone, '0912*******')
  assert.equal(response.body.appointments[1].patient, null)
  assert.equal(response.body.appointments[2].patient.email, null)
  assert.equal(response.body.appointments[2].patient.phone, null)
  assert.equal(response.headers['Cache-Control'], 'private, no-store')
  assert.equal(queriedClinic, 'clinic-a')
  appointmentError = { message: 'database failure' }
  assert.equal((await GET(request('clinic-a'))).status, 500)
})

test('backup rejects forged admin roles and allows trusted administrators', async () => {
  let user = null
  let adminCalls = 0
  const admin = {
    from: () => ({ select: async () => ({ data: [], error: null }) }),
  }
  class Response {
    constructor(body, options) { this.body = body; this.status = options.status; this.headers = options.headers }
    static json(body, options) { return new Response(body, options) }
  }
  const { GET } = loadModule('src/app/api/admin/backup/route.ts', {
    'next/server': { NextResponse: Response },
    'node:crypto': crypto,
    '@/lib/supabase/admin': { createAdminClient: () => { adminCalls++; return admin } },
    '@/lib/supabase/server': { createClient: async () => session(user) },
    '@/lib/activity': { recordActivity: async () => {} },
    '@/lib/admin-backup': {
      ADMIN_BACKUP_BUCKET: 'admin_backups',
      ADMIN_BACKUP_CONTENT_TYPE: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ADMIN_BACKUP_RETENTION_DAYS: 30,
      createAdminBackupFilename: () => 'appointcare-backup-2026-01-01T00-00-00-000Z.xlsx',
      createAdminBackupWorkbook: async () => ({
        buffer: new Uint8Array(),
        exportedAt: '2026-01-01T00:00:00.000Z',
        tables: ['profiles'],
      }),
      isAdminBackupFilename: () => true,
    },
    '@/lib/admin-backup-automation': { runAutomatedAdminBackup: async () => ({}) },
  })

  assert.equal((await GET()).status, 401)
  user = { id: 'user-a', app_metadata: {}, user_metadata: { role: 'admin' } }
  assert.equal((await GET()).status, 403)
  assert.equal(adminCalls, 0)
  user.app_metadata.role = 'admin'
  assert.equal((await GET()).status, 200)
  assert.equal(adminCalls, 1)
})

test('backup workbooks paginate tables without dropping rows', async () => {
  const state = { ranges: [], worksheets: [] }
  class Workbook {
    xlsx = { writeBuffer: async () => new Uint8Array([1]) }
    addWorksheet(name) {
      const worksheet = {
        name,
        addedRows: [],
        addRows(rows) { this.addedRows.push(...rows) },
        addRow(row) { this.addedRows.push(row) },
        getRow: () => ({}),
        getColumn: () => ({ letter: 'A' }),
      }
      state.worksheets.push(worksheet)
      return worksheet
    }
  }
  const { createAdminBackupWorkbook, createAdminBackupFilename, isAdminBackupFilename } = loadModule('src/lib/admin-backup.ts', {
    'server-only': {},
    exceljs: { default: { Workbook } },
    '@/lib/supabase/admin': {},
    '@/lib/privacy-masking': privacyMasking,
  })
  const admin = {
    from(table) {
      const query = {
        select: () => query,
        order: (column, options) => {
          assert.ok(table === 'clinic_ratings' ? ['clinic_id', 'patient_id'].includes(column) : column === 'id')
          assert.equal(options.ascending, true)
          return query
        },
        range: async (start, end) => {
          state.ranges.push({ table, start, end })
          if (table === 'profiles' && start === 0) {
            return { data: Array.from({ length: 1000 }, (_, id) => ({ id: String(id), email: 'private@example.test', phone: '09123456789', address: 'secret address' })), error: null }
          }
          if (table === 'appointments' && start === 0) return { data: [{ id: 'a', patient_id: 'p', notes: 'private care note', status: 'confirmed' }], error: null }
          return { data: [], error: null }
        },
      }
      return query
    },
  }

  const backup = await createAdminBackupWorkbook(admin)
  assert.equal(backup.buffer[0], 1)
  assert.equal(backup.tables.length, 8)
  assert.equal(state.ranges.length, 9)
  assert.ok(state.ranges.some(({ table }) => table === 'clinic_ratings'))
  assert.deepEqual(state.ranges.slice(0, 2), [
    { table: 'profiles', start: 0, end: 999 },
    { table: 'profiles', start: 1000, end: 1999 },
  ])
  assert.equal(state.worksheets[0].addedRows.length, 1000)
  assert.equal(state.worksheets[0].addedRows[0].address, undefined)
  assert.notEqual(state.worksheets[0].addedRows[0].email, 'private@example.test')
  assert.notEqual(state.worksheets[0].addedRows[0].phone, '09123456789')
  const appointmentSheet = state.worksheets.find((worksheet) => worksheet.name === 'Appointments')
  assert.equal(appointmentSheet.addedRows[0].notes, undefined)
  assert.equal(appointmentSheet.addedRows[0].patient_id, undefined)
  assert.ok(isAdminBackupFilename(createAdminBackupFilename(new Date('2026-01-02T03:04:05.006Z'))))
  assert.equal(isAdminBackupFilename('appointcare-backup-2026-01-02T03-04-05-006Z.xlsx'), false)
})

test('automated backups require the cron secret, upload privately, and prune expired files', async () => {
  const previousSecret = process.env.CRON_SECRET
  process.env.CRON_SECRET = 'backup-test-secret-that-is-at-least-32-chars'
  let uploadedFilename = null
  let removed = []
  let adminCalls = 0
  const admin = {
    storage: {
      from(bucket) {
        assert.equal(bucket, 'admin_backups')
        return {
          upload: async (filename, buffer, options) => {
            uploadedFilename = filename
            assert.ok(buffer instanceof Uint8Array)
            assert.equal(options.upsert, false)
            return { error: null }
          },
          list: async () => ({
            data: [{
              id: 'expired-backup',
              name: 'appointcare-backup-2024-01-01T00-00-00-000Z.xlsx',
              created_at: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString(),
            }],
            error: null,
          }),
          remove: async (filenames) => {
            removed = filenames
            return { error: null }
          },
        }
      },
    },
  }
  const { runAutomatedAdminBackup } = loadModule('src/lib/admin-backup-automation.ts', {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200, headers: options.headers || {} }) } },
    'node:crypto': crypto,
    'server-only': {},
    '@/lib/supabase/admin': { createAdminClient: () => { adminCalls++; return admin } },
    '@/lib/admin-backup': {
      ADMIN_BACKUP_BUCKET: 'admin_backups',
      ADMIN_BACKUP_CONTENT_TYPE: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ADMIN_BACKUP_RETENTION_DAYS: 30,
      createAdminBackupFilename: () => 'appointcare-backup-2026-01-01T00-00-00-000Z.xlsx',
      createAdminBackupWorkbook: async () => ({
        buffer: new Uint8Array([1]),
        exportedAt: new Date().toISOString(),
        tables: ['profiles'],
      }),
      isRetainedBackupFilename: (filename) => filename.startsWith('appointcare-backup-'),
    },
  })

  try {
    const unauthorized = await runAutomatedAdminBackup({ headers: { get: () => 'Bearer wrong-secret' } })
    assert.equal(unauthorized.status, 401)
    assert.equal(adminCalls, 0)

    const authorized = await runAutomatedAdminBackup({
      headers: { get: () => `Bearer ${process.env.CRON_SECRET}` },
    })
    assert.equal(authorized.status, 200)
    assert.match(uploadedFilename, /^appointcare-backup-/)
    assert.deepEqual(removed, ['appointcare-backup-2024-01-01T00-00-00-000Z.xlsx'])
    assert.equal(authorized.body.deletedBackups, 1)
  } finally {
    if (previousSecret === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = previousSecret
  }
})

test('Vercel cron GET delegates to the protected automated backup runner', async () => {
  const expectedResponse = { status: 200 }
  let receivedRequest = null
  const { GET } = loadModule('src/app/api/admin/backup/automated/route.ts', {
    '@/lib/admin-backup-automation': {
      runAutomatedAdminBackup: async (request) => {
        receivedRequest = request
        return expectedResponse
      },
    },
  })
  const request = { headers: { get: () => 'Bearer test' } }

  assert.equal(await GET(request), expectedResponse)
  assert.equal(receivedRequest, request)
})

test('automated backup downloads require admin access and a generated filename', async () => {
  let user = null
  let signedFilename = null
  const signedUrl = 'https://storage.example.test/signed-backup'
  const { GET } = loadModule('src/app/api/admin/backup/download/route.ts', {
    'next/server': {
      NextResponse: {
        json: (body, options = {}) => ({ body, status: options.status || 200 }),
        redirect: (url, options) => ({ url, status: options.status, headers: options.headers }),
      },
    },
    '@/lib/supabase/admin': {
      createAdminClient: () => ({
        storage: {
          from: (bucket) => {
            assert.equal(bucket, 'admin_backups')
            return {
              createSignedUrl: async (filename, expiresIn, options) => {
                signedFilename = filename
                assert.equal(expiresIn, 60)
                assert.equal(options.download, filename)
                return { data: { signedUrl }, error: null }
              },
            }
          },
        },
      }),
    },
    '@/lib/supabase/server': { createClient: async () => session(user) },
    '@/lib/admin-backup': {
      ADMIN_BACKUP_BUCKET: 'admin_backups',
      isAdminBackupFilename: (filename) => /^appointcare-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.xlsx$/.test(filename),
    },
  })
  const request = (name) => ({ url: `https://app.example.test/api/admin/backup/download?name=${encodeURIComponent(name)}` })

  assert.equal((await GET(request('appointcare-backup-2026-01-01T00-00-00-000Z.xlsx'))).status, 401)
  user = { id: 'user-a', app_metadata: { role: 'patient' } }
  assert.equal((await GET(request('appointcare-backup-2026-01-01T00-00-00-000Z.xlsx'))).status, 403)
  user.app_metadata.role = 'admin'
  assert.equal((await GET(request('../private.xlsx'))).status, 400)

  const response = await GET(request('appointcare-backup-2026-01-01T00-00-00-000Z.xlsx'))
  assert.equal(response.status, 302)
  assert.equal(response.url, signedUrl)
  assert.equal(signedFilename, 'appointcare-backup-2026-01-01T00-00-00-000Z.xlsx')
  assert.equal(response.headers['Cache-Control'], 'private, no-store')
})

test('direct message endpoints cannot send arbitrary content', async () => {
  const mocks = {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
    '@/lib/email-templates': {},
  }
  for (const route of [
    'src/app/api/notifications/email/route.ts',
    'src/app/api/notifications/sms/route.ts',
    'src/app/api/ai/chat/notifications/email/route.ts',
  ]) {
    const { POST } = loadModule(route, mocks)
    assert.equal((await POST()).status, 410)
  }
})

test('notification dispatch uses trusted appointment data and checks ownership and event state', async () => {
  let user = null
  let sent
  let appointment = {
    id: 'a', patient_id: 'patient', scheduled_at: new Date(Date.now() + 60_000).toISOString(), status: 'pending', notes: null,
    patient: { full_name: 'Patient', email: 'real@example.test', phone: null },
    clinic: { user_id: 'clinic-owner', name: 'Clinic', address: 'Address', phone: null },
    doctor: { name: 'Doctor', specialization: null, is_available: true },
  }
  const admin = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => ({
    overrideTypes: async () => ({ data: appointment, error: null }),
  }) }) }) }) }
  const { POST } = loadModule('src/app/api/notifications/dispatch/route.ts', {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
    '@/lib/supabase/server': { createClient: async () => session(user) },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/notifications': {
      dispatchAutomatedNotifications: async (payload) => {
        sent = payload
        return { scheduleId: 'schedule', email: {}, sms: {}, inAppNotifications: [] }
      },
      storeInAppNotifications: async () => {},
    },
  })
  const request = (body) => ({ json: async () => body })
  assert.equal((await POST(request({ appointmentId: 'a', type: 'created' }))).status, 401)
  user = { id: 'stranger' }
  assert.equal((await POST(request({ appointmentId: 'a', type: 'created' }))).status, 403)
  assert.equal((await POST(request({ appointmentId: 'a', type: 'confirmed' }))).status, 403)
  assert.equal(sent, undefined)
  user.id = 'patient'
  assert.equal((await POST(request({ appointmentId: 'a', type: 'confirmed' }))).status, 403)
  const result = await POST(request({ appointmentId: 'a', type: 'created', patientEmail: 'attacker@example.test', patientUserId: 'other' }))
  assert.equal(result.status, 200)
  assert.equal(sent.patientEmail, 'real@example.test')
  assert.equal(sent.patientUserId, 'patient')
  user.id = 'clinic-owner'
  assert.equal((await POST(request({ appointmentId: 'a', type: 'confirmed' }))).status, 403)
  appointment.status = 'confirmed'
  assert.equal((await POST(request({ appointmentId: 'a', type: 'confirmed' }))).status, 200)
  assert.equal((await POST(request({ appointmentId: 'a', type: 'doctor_unavailable' }))).status, 403)
  appointment.doctor.is_available = false
  appointment.scheduled_at = '2026-01-01T10:00:00Z'
  assert.equal((await POST(request({ appointmentId: 'a', type: 'doctor_unavailable' }))).status, 403)
  appointment.scheduled_at = new Date(Date.now() + 60_000).toISOString()
  assert.equal((await POST(request({ appointmentId: 'a', type: 'doctor_unavailable' }))).status, 200)
  appointment.status = 'cancelled'
  appointment.cancellation_request_status = 'approved'
  assert.equal((await POST(request({ appointmentId: 'a', type: 'cancelled' }))).status, 200)
  assert.equal(sent.cancellationRequestApproved, true)
  assert.equal(sent.reason, undefined)
  appointment.cancellation_request_status = null
  assert.equal((await POST(request({ appointmentId: 'a', type: 'cancelled', cancellationRequestApproved: true }))).status, 200)
  assert.equal(sent.cancellationRequestApproved, false)
  assert.match(sent.reason, /could not accommodate/)
  appointment = null
  assert.equal((await POST(request({ appointmentId: 'missing', type: 'created' }))).status, 404)
})

test('reminders require configured secret and never return patient details', async () => {
  const previous = process.env.REMINDER_CRON_SECRET
  let queries = 0
  const admin = { from: () => { queries++; return { select: () => ({ in: () => ({ is: () => ({ gte: () => ({
    lte: async () => ({ data: [{ id: 'a', patient_id: 'p', scheduled_at: '2026-01-01', patient: { email: 'private@example.test' } }], error: null }),
  }) }) }) }) } } }
  const { POST } = loadModule('src/app/api/notifications/reminders/route.ts', {
    'node:crypto': crypto,
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    '@/lib/notifications': { dispatchAutomatedNotifications: async () => ({ email: { sent: true }, sms: { skipped: true } }) },
    '@/lib/follow-up-reminders': { processFollowUpReminders: async () => ({ processed: 0, needsAttention: 0, backlog: false }) },
  })

  await test('rescheduling is limited to the owning clinic and its doctors', async () => {
    let user = null
    let ownedClinic = null
    let doctor = null
    let updates = 0
    let dispatched = 0
    let lastNotification = null
    let cancellationPending = false
    let statusBeforeUpdate = null
    let unavailableDate = null
    let calendarError = null
    let updateError = null
    const appointment = {
      id: 'a', clinic_id: 'clinic-a', patient_id: 'patient', scheduled_at: '2026-01-01T10:00:00Z',
      status: 'confirmed',
      patient: { full_name: 'Patient', email: 'patient@example.test', phone: '09123456789' }, clinic: { user_id: 'owner', name: 'Clinic' }, doctor: { name: 'Doctor' },
    }
    const admin = {
      from(table) {
        if (table === 'clinics') return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: ownedClinic, error: null }) }) }) }
        if (table === 'doctors') return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: doctor, error: null }) }) }) }) }
        if (table === 'doctor_unavailable_dates') return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: unavailableDate, error: calendarError }) }) }) }) }
        assert.equal(table, 'appointments')
        return {
          select: () => ({ eq: () => ({ eq: (column, clinicId) => ({
            single: async () => ({ data: clinicId === appointment.clinic_id ? { ...appointment } : null, error: null }),
          }) }) }),
          update: (values) => {
            updates++
            return { eq: () => ({ eq: (column, clinicId) => {
              assert.equal(clinicId, 'clinic-a')
              return { eq: (statusColumn, expectedStatus) => {
                assert.equal(statusColumn, 'status')
                return { or: (filter) => {
                  assert.equal(filter, 'cancellation_request_status.is.null,cancellation_request_status.neq.pending')
                  return { select: () => ({ maybeSingle: async () => {
                    if (updateError) return { data: null, error: updateError }
                    if (statusBeforeUpdate) appointment.status = statusBeforeUpdate
                    if (cancellationPending || appointment.status !== expectedStatus) return { data: null, error: null }
                    Object.assign(appointment, values)
                    return { data: { ...appointment }, error: null }
                  } }) }
                } }
              } }
            } }) }
          },
        }
      },
    }
    const { POST } = loadModule('src/app/api/appointments/reschedule/route.ts', {
      'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
      '@/lib/supabase/server': { createClient: async () => session(user) },
      '@/lib/supabase/admin': { createAdminClient: () => admin },
      '@/lib/activity': { recordActivity: async () => {} },
      '@/lib/doctor-calendar': { clinicDateKey: () => '2026-01-02' },
      '@/lib/privacy-masking': privacyMasking,
      '@/lib/appointment-session': loadModule('src/lib/appointment-session.ts', {
        './doctor-calendar': loadModule('src/lib/doctor-calendar.ts', {}),
      }),
      '@/lib/notifications': { dispatchAutomatedNotifications: async (payload) => {
        dispatched++
        lastNotification = payload
        assert.equal(payload.patientEmail, 'patient@example.test')
        assert.equal(payload.patientPhone, '09123456789')
        return { scheduleId: 'schedule', inAppNotifications: [] }
      } },
    })
    const request = (doctorId, newScheduledAt = '2099-01-02T00:00:00Z') => ({ json: async () => ({ appointmentId: 'a', newScheduledAt, newDoctorId: doctorId }) })
    assert.equal((await POST(request())).status, 401)
    user = { id: 'patient' }
    assert.equal((await POST(request())).status, 403)
    ownedClinic = { id: 'clinic-b' }
    assert.equal((await POST(request())).status, 404)
    ownedClinic = { id: 'clinic-a' }
    assert.equal((await POST(request('other-clinic-doctor'))).status, 400)
    assert.equal(updates, 0)
    assert.equal(dispatched, 0)
    doctor = { id: 'doctor-a', is_available: true }
    unavailableDate = { doctor_id: 'doctor-a' }
    assert.equal((await POST(request('doctor-a'))).status, 409)
    assert.equal(updates, 0)
    unavailableDate = null
    calendarError = { message: 'database unavailable' }
    assert.equal((await POST(request('doctor-a'))).status, 500)
    assert.equal(updates, 0)
    calendarError = null
    const success = await POST(request('doctor-a'))
    assert.equal(success.status, 200)
    assert.equal(success.body.appointment.patient.email, 'pat****@example.test')
    assert.equal(success.body.appointment.patient.phone, '0912*******')
    assert.equal(lastNotification.type, 'rescheduled')
    assert.equal(updates, 1)
    assert.equal(dispatched, 1)
    updateError = { code: 'P0001', message: 'Appointment session is full' }
    assert.equal((await POST(request('doctor-a'))).status, 409)
    assert.equal(dispatched, 1)
    updateError = null
    unavailableDate = { doctor_id: 'doctor-a' }
    assert.equal((await POST(request())).status, 409)
    assert.equal(updates, 2)
    unavailableDate = null
    cancellationPending = true
    assert.equal((await POST(request('doctor-a'))).status, 409)
    assert.equal(dispatched, 1)
    cancellationPending = false
    appointment.status = 'completed'
    assert.equal((await POST(request('doctor-a', '2000-01-02T00:00:00Z'))).status, 400)
    const future = '2099-01-03T00:00:00.000Z'
    assert.equal((await POST(request('doctor-a', future))).status, 409)
    assert.equal(appointment.id, 'a')
    assert.equal(appointment.status, 'completed')
    assert.notEqual(appointment.scheduled_at, future)
    assert.equal(dispatched, 1)
    appointment.status = 'confirmed'
    statusBeforeUpdate = 'cancelled'
    assert.equal((await POST(request('doctor-a', future))).status, 409)
    assert.equal(appointment.status, 'cancelled')
    assert.equal(dispatched, 1)
  })
  const request = (token) => ({ headers: { get: () => token } })
  try {
    delete process.env.REMINDER_CRON_SECRET
    assert.equal((await POST(request(null))).status, 500)
    process.env.REMINDER_CRON_SECRET = 'test-secret-with-at-least-32-characters'
    assert.equal((await POST(request('Bearer incorrect'))).status, 401)
    assert.equal(queries, 0)
    const result = await POST(request(`Bearer ${process.env.REMINDER_CRON_SECRET}`))
    assert.equal(result.status, 200)
    assert.equal(result.body.count, 1)
    assert.equal(JSON.stringify(result.body).includes('private@example.test'), false)
  } finally {
    if (previous === undefined) delete process.env.REMINDER_CRON_SECRET
    else process.env.REMINDER_CRON_SECRET = previous
  }
})
