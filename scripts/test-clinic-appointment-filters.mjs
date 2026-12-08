import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
function load(relativePath, mocks = {}) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, Date,
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  })
  return loadedModule.exports
}

const scheduleId = load('src/lib/schedule-id.ts')
const calendar = load('src/lib/doctor-calendar.ts')
const sessions = load('src/lib/appointment-session.ts', { './doctor-calendar': calendar })
const filters = load('src/lib/clinic-appointment-filters.ts', {
  '@/lib/schedule-id': scheduleId,
  '@/lib/doctor-calendar': calendar,
  '@/lib/appointment-session': sessions,
})
const { filterClinicAppointments, getClinicDailyConfirmedAppointments, groupClinicDailyConfirmedAppointments, groupAppointmentsByServiceAndDoctor, sortDailyAppointmentsByConfirmation } = filters

test('daily groups distinguish services and doctor IDs, including unassigned fields', () => {
  const rows = [
    { id: 'a', service: 'Checkup', doctor: { id: '1', name: 'Lee' } },
    { id: 'b', service: 'Checkup', doctor: { id: '2', name: 'Lee' } },
    { id: 'c', service: 'Checkup', doctor: { id: '1', name: 'Lee' } },
    { id: 'd', service: null, doctor: null },
    { id: 'e', service: 'Checkup', doctor: null },
  ]
  const groups = groupAppointmentsByServiceAndDoctor(rows)
  assert.deepEqual(Array.from(groups, group => ids(group.appointments)), [['a', 'c'], ['b'], ['d'], ['e']])
})

test('daily priority orders groups and patients by newest confirmation, with legacy records last', () => {
  const rows = [
    { id: 'legacy-b', confirmed_at: null, scheduled_at: '2026-01-08T00:00:00Z', service: 'B', doctor: null },
    { id: 'old-a', confirmed_at: '2026-01-01T10:00:00Z', scheduled_at: '2026-01-08T00:00:00Z', service: 'A', doctor: null },
    { id: 'new-b', confirmed_at: '2026-01-03T10:00:00Z', scheduled_at: '2026-01-08T00:00:00Z', service: 'B', doctor: null },
    { id: 'new-a', confirmed_at: '2026-01-02T10:00:00Z', scheduled_at: '2026-01-08T00:00:00Z', service: 'A', doctor: null },
    { id: 'legacy-a', confirmed_at: null, scheduled_at: '2026-01-08T00:00:00Z', service: 'B', doctor: null },
  ]
  const groups = groupAppointmentsByServiceAndDoctor(sortDailyAppointmentsByConfirmation(rows))
  assert.deepEqual(Array.from(groups, group => ids(group.appointments)), [['new-b', 'legacy-a', 'legacy-b'], ['new-a', 'old-a']])
  assert.equal(rows[0].id, 'legacy-b')
})

test('confirmation priority preserves sub-millisecond approval order', () => {
  const rows = [
    { id: 'a', confirmed_at: '2026-01-03T10:00:00.123001Z', scheduled_at: '2026-01-08T00:00:00Z' },
    { id: 'b', confirmed_at: '2026-01-03T18:00:00.123999+08:00', scheduled_at: '2026-01-08T00:00:00Z' },
  ]
  assert.deepEqual(ids(sortDailyAppointmentsByConfirmation(rows)), ['b', 'a'])
})

test('daily accommodation groups only confirmed appointments on the Manila date', () => {
  const rows = [
    { id: 'morning', status: 'confirmed', scheduled_at: '2026-01-08T00:00:00Z' },
    { id: 'afternoon', status: 'confirmed', scheduled_at: '2026-01-08T05:00:00Z' },
    { id: 'pending', status: 'pending', scheduled_at: '2026-01-08T00:00:00Z' },
    { id: 'cancelled', status: 'cancelled', scheduled_at: '2026-01-08T05:00:00Z' },
    { id: 'completed', status: 'completed', scheduled_at: '2026-01-08T00:00:00Z' },
    { id: 'previous-day', status: 'confirmed', scheduled_at: '2026-01-07T15:59:00Z' },
    { id: 'next-day', status: 'confirmed', scheduled_at: '2026-01-08T16:00:00Z' },
  ]
  const result = groupClinicDailyConfirmedAppointments(rows, new Date('2026-01-07T16:01:00Z'))
  assert.deepEqual(ids(result.morning), ['morning'])
  assert.deepEqual(ids(result.afternoon), ['afternoon'])
  const empty = groupClinicDailyConfirmedAppointments(rows, new Date('2026-01-10T05:00:00Z'))
  assert.deepEqual(ids(empty.morning), [])
  assert.deepEqual(ids(empty.afternoon), [])
})
const appointments = [
  { id: 'aaaabbbb', status: 'pending', scheduled_at: '2026-01-08T09:00:00', patient: { full_name: 'Alex', email: 'alex@example.test' }, doctor: { name: 'Lee' } },
  { id: 'ccccdddd', status: 'confirmed', scheduled_at: '2026-01-08T10:00:00', patient: { full_name: 'Sam', email: null }, doctor: null },
  { id: 'eeeeffff', status: 'completed', scheduled_at: '2026-01-09T10:00:00', patient: null, doctor: null },
  { id: '11112222', status: 'cancelled', scheduled_at: '2026-01-09T11:00:00', patient: null, doctor: null },
]
const ids = (result) => Array.from(result, appointment => appointment.id)

test('status tabs show matching appointments and all retains cancelled records', () => {
  assert.deepEqual(ids(filterClinicAppointments(appointments, 'pending', '', '')), ['aaaabbbb'])
  assert.deepEqual(ids(filterClinicAppointments(appointments, 'confirmed', '', '')), ['ccccdddd'])
  assert.deepEqual(ids(filterClinicAppointments(appointments, 'completed', '', '')), ['eeeeffff'])
  assert.deepEqual(ids(filterClinicAppointments(appointments, 'cancelled', '', '')), ['11112222'])
  assert.deepEqual(ids(filterClinicAppointments(appointments, 'all', '', '')), ['aaaabbbb', 'ccccdddd', 'eeeeffff', '11112222'])
})

test('status filters combine with search and day filters', () => {
  assert.deepEqual(ids(filterClinicAppointments(appointments, 'pending', ' LEE ', '8')), ['aaaabbbb'])
  assert.deepEqual(ids(filterClinicAppointments(appointments, 'confirmed', 'sam', '9')), [])
  assert.deepEqual(ids(filterClinicAppointments(appointments, 'all', 'SCH-EEEEFFFF', '9')), ['eeeeffff'])
  assert.deepEqual(ids(filterClinicAppointments(appointments, 'completed', 'sam', '')), [])
})

test('daily clinic schedule includes only confirmed appointments on that date in time order', () => {
  const dailyAppointments = [
    { id: 'late', status: 'confirmed', scheduled_at: '2026-01-08T10:00:00' },
    { id: 'early', status: 'confirmed', scheduled_at: '2026-01-08T09:30:00' },
    { id: 'pending', status: 'pending', scheduled_at: '2026-01-08T09:00:00' },
    { id: 'other-day', status: 'confirmed', scheduled_at: '2026-01-09T09:00:00' },
  ]
  assert.deepEqual(
    ids(getClinicDailyConfirmedAppointments(dailyAppointments, new Date('2026-01-08T12:00:00'))),
    ['early', 'late'],
  )
})

test('daily accommodation renders separate session sections and hides unconfirmed appointments', () => {
  const rows = [
    { id: 'm', status: 'confirmed', confirmed_at: '2026-01-01T00:00:00Z', scheduled_at: '2026-01-08T00:00:00Z', patient: { full_name: 'Morning Patient' }, doctor: { id: 'doctor', name: 'Santos' }, service: 'Checkup' },
    { id: 'n', status: 'confirmed', confirmed_at: '2026-01-02T00:00:00Z', scheduled_at: '2026-01-08T00:00:00Z', patient: { full_name: 'Newest Patient' }, doctor: { id: 'doctor', name: 'Santos' }, service: 'Checkup' },
    { id: 'a', status: 'confirmed', confirmed_at: null, scheduled_at: '2026-01-08T05:00:00Z', patient: { full_name: 'Afternoon Patient' }, doctor: null, service: null },
    { id: 'p', status: 'pending', scheduled_at: '2026-01-08T00:00:00Z', patient: { full_name: 'Pending Patient' }, doctor: null, service: null },
  ]
  const states = [rows, new Date('2026-01-08T08:00:00Z'), false, null, 0]
  let stateIndex = 0
  const wrapper = (tag) => function Wrapper({ children, ...props }) {
    return React.createElement(tag, props, children)
  }
  const page = load('src/components/ui/dashboard/clinic/daily-accommodation/page.tsx', {
    react: { useState: () => [states[stateIndex++], () => {}], useEffect: () => {} },
    'react/jsx-runtime': createRequire(import.meta.url)('react/jsx-runtime'),
    'next/link': { default: ({ children, href }) => React.createElement('a', { href }, children) },
    'lucide-react': { CalendarDays: () => null, Hash: () => null, UserRound: () => null },
    '@/components/ui/button': { Button: ({ children }) => children },
    '@/components/ui/card': { Card: wrapper('section'), CardHeader: wrapper('header'), CardContent: wrapper('div'), CardTitle: wrapper('h2') },
    '@/lib/appointment-session': sessions,
    '@/lib/clinic-appointment-filters': filters,
    '@/lib/doctor-name': load('src/lib/doctor-name.ts'),
    '@/lib/schedule-id': scheduleId,
    '@/lib/supabase/client': { createClient: () => null },
  })
  const html = renderToStaticMarkup(React.createElement(page.default))
  const sections = html.match(/<section[\s\S]*?<\/section>/g)
  assert.equal(sections.length, 2)
  assert.match(sections[0], /Morning session/)
  assert.match(sections[0], /Morning Patient/)
  assert.ok(html.indexOf('Newest Patient') < html.indexOf('Morning Patient'))
  assert.match(sections[1], /Afternoon session/)
  assert.match(sections[1], /Afternoon Patient/)
  assert.doesNotMatch(html, /Pending Patient/)
  assert.match(html, /href="\/clinic\/appointments"/)
})

test('clinic dashboard places recent appointments immediately after today’s confirmed appointments', () => {
  const rows = [{
    id: 'aaaabbbb', status: 'confirmed', scheduled_at: new Date().toISOString(),
    created_at: new Date().toISOString(), patient: { full_name: 'Example Patient' }, doctor: { name: 'Lee' },
    service: 'Checkup', notes: null,
  }]
  const states = [rows, false, null]
  let stateIndex = 0
  const wrapper = (tag) => function Wrapper({ children, ...props }) {
    return React.createElement(tag, props, children)
  }
  const page = load('src/components/ui/dashboard/clinic/dashboard/dashboard/page.tsx', {
    react: { useState: () => [states[stateIndex++], () => {}], useEffect: () => {} },
    'react/jsx-runtime': createRequire(import.meta.url)('react/jsx-runtime'),
    'lucide-react': { Calendar: () => null, CheckCircle: () => null, Clock: () => null, Hash: () => null, UserRound: () => null },
    '@/components/ui/card': { Card: wrapper('section'), CardHeader: wrapper('header'), CardContent: wrapper('div'), CardTitle: wrapper('h2') },
    '@/components/ui/dashboard/popularity-charts': { PopularityCharts: () => null },
    '@/components/ui/dashboard/dashboard-appointment-stats': { DashboardAppointmentStats: () => null },
    '@/components/ui/clinic-ratings': { ClinicRatings: () => null },
    '@/lib/appointment-session': sessions,
    '@/lib/clinic-appointment-filters': filters,
    '@/lib/doctor-name': load('src/lib/doctor-name.ts'),
    '@/lib/schedule-id': scheduleId,
    '@/lib/supabase/client': { createClient: () => null },
  })
  const html = renderToStaticMarkup(React.createElement(page.default))
  const sections = html.match(/<section[\s\S]*?<\/section>/g)
  const dailyIndex = sections.findIndex(section => section.includes('Today&#x27;s confirmed appointments'))
  assert.ok(dailyIndex >= 0)
  assert.match(sections[dailyIndex], /Example Patient/)
  assert.match(sections[dailyIndex + 1], /Recent appointments/)
  assert.match(sections[dailyIndex + 1], /Example Patient/)
})
