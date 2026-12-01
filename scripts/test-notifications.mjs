import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const nodeRequire = createRequire(import.meta.url)

function load(relativePath, mocks, env, fetchMock) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule,
    exports: loadedModule.exports,
    process: { env },
    fetch: fetchMock,
    console: { warn() {}, log() {}, error() {} },
    require(name) {
      if (name in mocks) return mocks[name]
      if (name === 'date-fns') return nodeRequire(name)
      if (name === './appointment-session') {
        return load('src/lib/appointment-session.ts', {
          './doctor-calendar': load('src/lib/doctor-calendar.ts', {}, env),
        }, env)
      }
      throw new Error(`Unexpected import: ${name}`)
    },
  })
  return loadedModule.exports
}

const doctorName = load('src/lib/doctor-name.ts', {}, {})

const smsParams = {
  to: '+1 (202) 555-0123',
  scheduleId: 'SCH-123',
  type: 'confirmed',
  scheduledAt: '2026-01-02T10:00:00Z',
}

test('TextBee sends a normalized number to the documented endpoint and returns its real batch ID', async () => {
  let request
  const sms = load('src/lib/sms.ts', { './doctor-name': doctorName }, { TEXTBEE_API_KEY: 'test-key', TEXTBEE_DEVICE_ID: 'device-1' },
    async (url, options) => {
      request = { url, options }
      return { ok: true, json: async () => ({ data: { success: true, smsBatchId: 'batch-1' } }) }
    })
  const result = await sms.sendSmsNotification(smsParams)
  assert.equal(result.success, true)
  assert.equal(result.messageId, 'batch-1')
  assert.equal(request.url, 'https://api.textbee.dev/api/v1/gateway/send-sms')
  assert.equal(request.options.headers['x-api-key'], 'test-key')
  const body = JSON.parse(request.options.body)
  assert.equal(body.recipients[0], '+12025550123')
  assert.equal(body.deviceId, 'device-1')
  assert.match(body.message, /SCH-123/)
})

test('TextBee does not simulate or claim success for invalid inputs and failed responses', async () => {
  let requests = 0
  let response = { ok: false, status: 400, json: async () => ({ message: 'No enabled device' }) }
  const sms = load('src/lib/sms.ts', { './doctor-name': doctorName }, { TEXTBEE_API_KEY: 'test-key' },
    async () => { requests++; return response })
  assert.equal((await sms.sendSmsNotification({ ...smsParams, to: 'invalid' })).success, false)
  assert.equal(requests, 0)
  assert.equal((await sms.sendSmsNotification(smsParams)).error, 'No enabled device')
  response = { ok: true, json: async () => ({ data: { success: false } }) }
  assert.equal((await sms.sendSmsNotification(smsParams)).success, false)
  response = { ok: true, json: async () => ({ data: { success: true } }) }
  assert.equal((await sms.sendSmsNotification(smsParams)).success, false)
  response = { ok: true, json: async () => ({ data: { successCount: 1, failureCount: 0 } }) }
  assert.equal((await sms.sendSmsNotification(smsParams)).success, true)
  response = { ok: true, json: async () => ({ data: { successCount: 0, failureCount: 1 } }) }
  assert.equal((await sms.sendSmsNotification(smsParams)).success, false)
  response = { ok: true, json: async () => ({ data: { success: true, smsBatchId: 'batch-1', warning: { message: 'SMS permission missing' } } }) }
  assert.equal((await sms.sendSmsNotification(smsParams)).warning, 'SMS permission missing')
  const unconfigured = load('src/lib/sms.ts', { './doctor-name': doctorName }, {}, async () => { throw new Error('unexpected request') })
  const result = await unconfigured.sendSmsNotification(smsParams)
  assert.equal(result.success, false)
  assert.match(result.error, /TEXTBEE_API_KEY/)
})

function notificationFixture({ preferences = { email: true, sms: true }, profileError = null, authError = null, resendResponse = { data: { id: 'email-1' }, error: null }, env = {} } = {}) {
  const sent = { email: [], sms: [] }
  class Resend {
    emails = { send: async (message) => { sent.email.push(message); return resendResponse } }
  }
  const template = () => '<p>Appointment</p>'
  const emailTemplates = load('src/lib/email-templates.ts', { './doctor-name': doctorName, './schedule-id': { formatScheduleId: (id) => id } }, {})
  const sendEmail = load('src/lib/send-email.ts', { resend: { Resend }, 'server-only': {} }, {
    RESEND_API_KEY: 'test-resend-key',
    RESEND_FROM_EMAIL: 'AppointCare <appointments@example.test>',
    ...env,
  }).sendEmail
  const notifications = load('src/lib/notifications.ts', {
    './send-email': { sendEmail },
    './doctor-name': doctorName,
    './email-templates': {
      formatScheduleId: () => 'SCH-123',
      getConfirmationEmailHtml: template,
      getRescheduledEmailHtml: emailTemplates.getRescheduledEmailHtml,
      getDoctorUnavailableEmailHtml: template,
      getCancelledEmailHtml: template,
      getReminderEmailHtml: template,
    },
    './sms': { sendSmsNotification: async (params) => { sent.sms.push(params); return { success: true, messageId: 'batch-1' } } },
    '@supabase/supabase-js': { createClient: () => ({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: preferences ? { notification_preferences: preferences } : null, error: profileError }) }) }) }),
      auth: { admin: { getUserById: async () => ({ data: { user: null }, error: authError }) } },
    }) },
  }, {
    NEXT_PUBLIC_SUPABASE_URL: 'https://example.test',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-key',
    RESEND_API_KEY: 'test-resend-key',
    RESEND_FROM_EMAIL: 'AppointCare <appointments@example.test>',
    ...env,
  })
  const payload = {
    type: 'confirmed', appointmentId: 'appointment-1', patientUserId: 'patient-1',
    patientEmail: 'patient@example.test', patientPhone: '+12025550123', scheduledAt: '2026-01-02T10:00:00Z',
  }
  return {
    sent,
    dispatch: (overrides = {}) => notifications.dispatchAutomatedNotifications({ ...payload, ...overrides }),
    storeInAppNotifications: notifications.storeInAppNotifications,
  }
}

test('doctor names appear with one title in every email and SMS template', () => {
  const email = load('src/lib/email-templates.ts', { './doctor-name': doctorName, './schedule-id': { formatScheduleId: (id) => id } }, {})
  const sms = load('src/lib/sms.ts', { './doctor-name': doctorName }, {})
  const templates = [
    email.getConfirmationEmailHtml,
    (props) => email.getConfirmationEmailHtml({ ...props, isPending: true }),
    email.getRescheduledEmailHtml,
    email.getCancelledEmailHtml,
    email.getDoctorUnavailableEmailHtml,
    email.getReminderEmailHtml,
  ]
  const types = ['created', 'confirmed', 'doctor_unavailable', 'rescheduled', 'reminder']
  for (const name of ['Maria Santos', 'Dr. Maria Santos', 'dr Maria Santos', ' Dr. Dr. Maria Santos ', 'Dr.Maria Santos']) {
    for (const template of templates) {
      const message = template({ ...smsParams, doctorName: name })
      assert.match(message, /Dr\. Maria Santos/)
      assert.doesNotMatch(message, /Dr\.\s*Dr\.?/i)
    }
    for (const type of types) {
      const message = sms.generateSmsMessage({ ...smsParams, type, doctorName: name })
      assert.match(message, /Dr\. Maria Santos/)
      assert.doesNotMatch(message, /Dr\.\s*Dr\.?/i)
    }
  }
  assert.equal(doctorName.formatDoctorName('Drake Santos', 'Doctor'), 'Dr. Drake Santos')
  assert.equal(doctorName.formatDoctorName('  ', 'your doctor'), 'your doctor')
  assert.equal(doctorName.formatDoctorName('Dr.', 'your doctor'), 'your doctor')
  for (const template of templates) {
    assert.doesNotMatch(template({ ...smsParams, doctorName: null }), /Dr\. (?:Assigned|your)/)
  }
  for (const type of types) {
    assert.doesNotMatch(sms.generateSmsMessage({ ...smsParams, type, doctorName: null }), /Dr\. (?:Assigned|Doctor)/)
  }
})

test('email and SMS describe the appointment session rather than a specific time', () => {
  const email = load('src/lib/email-templates.ts', { './doctor-name': doctorName, './schedule-id': { formatScheduleId: (id) => id } }, {})
  const sms = load('src/lib/sms.ts', { './doctor-name': doctorName }, {})
  const props = { ...smsParams, scheduledAt: '2099-12-01T05:00:00Z' }
  const html = email.getConfirmationEmailHtml(props)
  const message = sms.generateSmsMessage(props)
  assert.match(html, /Afternoon session/)
  assert.match(message, /Afternoon session/)
  assert.doesNotMatch(html, /arrive 10-15 minutes prior/i)
  assert.doesNotMatch(message, /arrive 10 min early/i)
})

test('in-app appointment notifications also use one doctor title', async () => {
  const fixture = notificationFixture()
  for (const type of ['confirmed', 'doctor_unavailable', 'rescheduled']) {
    const result = await fixture.dispatch({ type, doctorName: 'Dr. Maria Santos' })
    assert.match(result.inAppNotifications[0].message, /Dr\. Maria Santos/)
    assert.doesNotMatch(result.inAppNotifications[0].message, /Dr\.\s*Dr\./)
  }
})

test('follow-up notifications describe the new session instead of rescheduling the previous visit', async () => {
  const fixture = notificationFixture()
  const result = await fixture.dispatch({
    type: 'follow_up', clinicUserId: 'clinic-1', clinicName: 'Example Clinic',
    doctorName: 'Dr. Santos', scheduledAt: '2099-12-01T05:00:00Z',
    oldScheduledAt: '2099-11-01T00:00:00Z', reason: 'Bring your documents <please>',
  })
  const email = fixture.sent.email[0]
  assert.match(email.subject, /Follow-up Appointment Confirmed/)
  assert.match(email.html, /Follow-up Appointment Is Confirmed/)
  assert.match(email.html, /Afternoon session/)
  assert.match(email.html, /SCH-123/)
  assert.match(email.html, /Dr\. Santos/)
  assert.match(email.html, /Example Clinic/)
  assert.match(email.html, /Bring your documents &lt;please&gt;/)
  assert.doesNotMatch(email.html, /Previous Schedule|Reschedule Reason|Successfully Rescheduled/)

  const sms = load('src/lib/sms.ts', { './doctor-name': doctorName }, {})
  const text = sms.generateSmsMessage(fixture.sent.sms[0])
  assert.match(text, /follow-up appointment/)
  assert.match(text, /Afternoon session/)
  assert.match(text, /SCH-123/)
  assert.match(text, /Dr\. Santos/)
  assert.match(text, /Example Clinic/)
  assert.match(text, /Bring your documents/)
  assert.doesNotMatch(text, /rescheduled/i)
  assert.match(result.inAppNotifications[0].title, /Follow-up/)

  const ordinary = notificationFixture()
  await ordinary.dispatch({ type: 'rescheduled', oldScheduledAt: '2099-11-01T00:00:00Z' })
  assert.match(ordinary.sent.email[0].subject, /Appointment Rescheduled/)
  assert.match(ordinary.sent.email[0].html, /Previous Schedule/)
})

test('follow-up notifications omit an absent note', async () => {
  const fixture = notificationFixture()
  await fixture.dispatch({ type: 'follow_up', reason: undefined })
  assert.doesNotMatch(fixture.sent.email[0].html, /Note from clinic/)
  const sms = load('src/lib/sms.ts', { './doctor-name': doctorName }, {})
  assert.doesNotMatch(sms.generateSmsMessage(fixture.sent.sms[0]), /Note from clinic/)
})

test('booking requests create in-app notifications without sending email or SMS', async () => {
  const fixture = notificationFixture()
  const result = await fixture.dispatch({ type: 'created', clinicUserId: 'clinic-1' })
  assert.equal(fixture.sent.email.length, 0)
  assert.equal(fixture.sent.sms.length, 0)
  assert.equal(result.email.skipped, true)
  assert.equal(result.sms.skipped, true)
  assert.equal(result.inAppNotifications.length, 2)
})

test('clinic notifications do not use a patient email as a name fallback', async () => {
  const fixture = notificationFixture()
  const result = await fixture.dispatch({ type: 'created', clinicUserId: 'clinic-1', patientName: null })
  const clinicNotification = result.inAppNotifications.find((item) => item.userId === 'clinic-1')
  assert.match(clinicNotification.message, /^A patient requested an appointment/)
  assert.doesNotMatch(clinicNotification.message, /patient@example\.test/)
})

test('approved cancellation emails say the cancellation was approved, not the booking declined', async () => {
  const fixture = notificationFixture()
  await fixture.dispatch({ type: 'cancelled', cancellationRequestApproved: true })
  assert.match(fixture.sent.email[0].subject, /Cancellation Approved/)
  assert.equal(fixture.sent.sms[0].type, 'cancelled')
  const email = load('src/lib/email-templates.ts', { './doctor-name': doctorName, './schedule-id': { formatScheduleId: (id) => id } }, {})
  const approved = email.getCancelledEmailHtml({ ...smsParams, cancellationRequestApproved: true })
  assert.match(approved, /cancellation request\. Your appointment has been cancelled/i)
  assert.doesNotMatch(approved, /request was declined|could not accommodate/i)
  assert.match(email.getCancelledEmailHtml(smsParams), /request was declined/i)
  const optedOut = notificationFixture({ preferences: { email: false, sms: false } })
  const skipped = await optedOut.dispatch({ type: 'cancelled', cancellationRequestApproved: true })
  assert.equal(skipped.email.skipped, true)
  assert.equal(skipped.sms.skipped, true)
  assert.equal(optedOut.sent.email.length, 0)
  assert.equal(optedOut.sent.sms.length, 0)
})

test('in-app storage surfaces database failures', async () => {
  const fixture = notificationFixture()
  const result = await fixture.dispatch({ type: 'created' })
  const client = { from: () => ({ insert: async () => ({ error: { message: 'database unavailable' } }) }) }
  await assert.rejects(fixture.storeInAppNotifications(client, 'id', 'created', result), /database unavailable/)
})

test('notifications send through Resend and TextBee and respect patient preferences', async () => {
  const all = notificationFixture()
  const result = await all.dispatch()
  assert.equal(result.email.sent, true)
  assert.equal(result.sms.sent, true)
  assert.equal(all.sent.email[0].to, 'patient@example.test')
  assert.equal(all.sent.sms[0].to, '+12025550123')

  const optedOut = notificationFixture({ preferences: { email: false, sms: false } })
  const skipped = await optedOut.dispatch()
  assert.equal(skipped.email.skipped, true)
  assert.equal(skipped.sms.skipped, true)
  assert.equal(optedOut.sent.email.length, 0)
  assert.equal(optedOut.sent.sms.length, 0)
})

test('notifications surface Resend errors and refuse delivery if preferences cannot be checked', async () => {
  const failed = notificationFixture({ resendResponse: { data: null, error: { message: 'Domain not verified' } } })
  const result = await failed.dispatch()
  assert.equal(result.email.sent, false)
  assert.equal(result.email.error, 'Domain not verified')
  assert.equal(result.sms.sent, true)

  const unconfigured = notificationFixture({ env: { RESEND_API_KEY: '' } })
  assert.equal((await unconfigured.dispatch()).email.sent, false)
  assert.equal(unconfigured.sent.email.length, 0)

  const missingSender = notificationFixture({ env: { RESEND_FROM_EMAIL: '' } })
  assert.match((await missingSender.dispatch()).email.error, /RESEND_FROM_EMAIL/)
  assert.equal(missingSender.sent.email.length, 0)

  const unconfirmed = notificationFixture({ resendResponse: { data: {}, error: null } })
  assert.match((await unconfirmed.dispatch()).email.error, /did not confirm/)

  const unavailable = notificationFixture({ preferences: null, profileError: { message: 'failed' }, authError: { message: 'failed' } })
  const blocked = await unavailable.dispatch()
  assert.match(blocked.email.error, /preferences/)
  assert.match(blocked.sms.error, /preferences/)
  assert.equal(unavailable.sent.email.length, 0)
  assert.equal(unavailable.sent.sms.length, 0)
})

test('notification summaries distinguish acceptance, skips, failures and provider warnings', () => {
  const { describeNotificationStatus, notificationsAccepted } = load('src/lib/notification-status.ts', {}, {})
  const status = {
    email: { sent: true },
    sms: { sent: true, warning: 'SMS permission missing' },
  }
  assert.equal(notificationsAccepted(status), false)
  assert.match(describeNotificationStatus(status), /SMS permission missing/)
  assert.match(describeNotificationStatus(status), /delivery is not confirmed/)
  assert.match(describeNotificationStatus({ email: { sent: false, skipped: true, error: 'Disabled' }, sms: { sent: false, error: 'Unavailable' } }), /skipped \(Disabled\).*failed \(Unavailable\)/)
})
