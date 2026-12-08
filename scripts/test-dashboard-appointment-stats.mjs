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

function load(relativePath, mocks = {}) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports,
    require(name) {
      if (name in mocks) return mocks[name]
      throw new Error(`Unexpected import: ${name}`)
    },
  })
  return loadedModule.exports
}

function find(node, type) {
  if (Array.isArray(node)) return node.flatMap((child) => find(child, type))
  if (!node || typeof node !== 'object') return []
  return [...(node.type === type ? [node] : []), ...find(node.props?.children, type)]
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join('')
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!node || typeof node !== 'object') return ''
  return text(node.props?.children)
}

const calendar = load('src/lib/doctor-calendar.ts')
const sessions = load('src/lib/appointment-session.ts', { './doctor-calendar': calendar })
const pagination = load('src/lib/appointment-pagination.ts')
const icons = new Proxy({}, { get: () => () => null })
const part = () => null
const Dialog = { Root: part, Trigger: () => null, Portal: part, Backdrop: part, Popup: part, Title: part, Description: part, Close: () => null }
const Pager = () => null
const rows = Array.from({ length: 25 }, (_, index) => ({
  id: `${index}`.padStart(8, '0'),
  status: index < 12 ? 'pending' : index < 23 ? 'confirmed' : 'cancelled',
  scheduled_at: '2099-12-01T00:00:00Z',
  service: 'Checkup',
  patient: { full_name: `Patient ${index}` },
  clinic: { name: `Clinic ${index}`, address: 'Address' },
  doctor: { name: 'Santos' },
}))

for (const scope of ['patient', 'clinic']) {
  test(`${scope} dashboard cards filter and paginate their appointment dialog`, () => {
    const state = []
    let index = 0
    const react = {
      useState(initial) {
        const key = index++
        if (!(key in state)) state[key] = initial
        return [state[key], (value) => { state[key] = typeof value === 'function' ? value(state[key]) : value }]
      },
    }
    const { DashboardAppointmentStats } = load('src/components/ui/dashboard/dashboard-appointment-stats.tsx', {
      react,
      'react/jsx-runtime': require('react/jsx-runtime'),
      '@base-ui/react/dialog': { Dialog },
      'lucide-react': icons,
      '@/components/ui/dashboard/appointment-pagination': { AppointmentPagination: Pager },
      '@/lib/appointment-pagination': pagination,
      '@/lib/appointment-session': sessions,
      '@/lib/doctor-name': load('src/lib/doctor-name.ts'),
      '@/lib/schedule-id': load('src/lib/schedule-id.ts'),
    })
    const render = (appointments = rows) => { index = 0; return DashboardAppointmentStats({ appointments, scope }) }
    let tree = render()
    let triggers = find(tree, Dialog.Trigger)
    assert.match(text(triggers[0]), scope === 'patient' ? /Total Visits25/ : /Total appointments25/)
    assert.match(text(triggers[1]), /Pending12/)
    assert.match(text(triggers[2]), /Confirmed11/)

    triggers[1].props.onClick()
    tree.props.onOpenChange(true)
    tree = render()
    assert.equal(tree.props.open, true)
    let pager = find(tree, Pager)[0]
    assert.equal(pager.props.total, 12)
    assert.deepEqual(Array.from(pager.props.items, (row) => row.id), rows.slice(0, 10).map((row) => row.id))
    assert.match(text(tree), scope === 'patient' ? /Clinic 0/ : /Patient 0/)
    assert.doesNotMatch(text(tree), scope === 'patient' ? /Patient 0/ : /Clinic 0/)
    assert.match(text(find(tree, Dialog.Close)[0]), /Close/)
    pager.props.onPageChange(2)
    tree = render()
    pager = find(tree, Pager)[0]
    assert.equal(pager.props.page, 2)
    assert.equal(pager.props.items.length, 2)

    tree.props.onOpenChange(false)
    assert.equal(render().props.open, false)
    triggers = find(render(), Dialog.Trigger)
    triggers[2].props.onClick()
    tree.props.onOpenChange(true)
    tree = render()
    pager = find(tree, Pager)[0]
    assert.equal(pager.props.page, 1)
    assert.equal(pager.props.total, 11)
    assert.equal(pager.props.items[0].id, rows[12].id)

    find(tree, Dialog.Trigger)[0].props.onClick()
    tree = render()
    assert.equal(find(tree, Pager)[0].props.total, 25)
    find(tree, Dialog.Trigger)[1].props.onClick()
    tree = render(rows.filter((row) => row.status !== 'pending'))
    assert.match(text(tree), /No appointments to show/)
    assert.equal(find(tree, Pager)[0].props.total, 0)
  })

  test(`${scope} dashboard passes its loaded appointments to the shared cards`, () => {
    let states = [rows, false, null]
    let index = 0
    const component = () => null
    const Stats = () => null
    const react = { useState: () => [states[index++], () => {}], useEffect: () => {} }
    const mocks = {
      react,
      'react/jsx-runtime': require('react/jsx-runtime'),
      'lucide-react': icons,
      '@/lib/supabase/client': { createClient: () => ({}) },
      '@/components/ui/card': { Card: component, CardContent: component, CardHeader: component, CardTitle: component },
      '@/components/ui/dashboard/dashboard-appointment-stats': { DashboardAppointmentStats: Stats },
      '@/components/ui/dashboard/popularity-charts': { PopularityCharts: component },
      '@/components/ui/clinic-ratings': { ClinicRatings: component },
      '@/lib/appointment-session': sessions,
      '@/lib/doctor-name': load('src/lib/doctor-name.ts'),
      '@/lib/schedule-id': load('src/lib/schedule-id.ts'),
      '@/lib/clinic-appointment-filters': { getClinicDailyConfirmedAppointments: () => [] },
    }
    const file = scope === 'patient'
      ? 'src/components/ui/dashboard/patient/dashboard/page.tsx'
      : 'src/components/ui/dashboard/clinic/dashboard/dashboard/page.tsx'
    const page = load(file, mocks).default
    const render = () => { index = 0; return page() }
    const tree = render()
    let stats = find(tree, Stats)[0]
    assert.equal(stats.props.scope, scope)
    assert.equal(stats.props.appointments, rows)
    if (scope === 'patient') {
      const sections = tree.props.children
      assert.ok(sections.indexOf(stats) < sections.findIndex((section) => text(section).includes('Recent appointments')))
    }

    states = [[], false, 'Could not load appointments.']
    const failed = render()
    assert.equal(find(failed, Stats).length, 0)
    assert.match(text(failed), /Could not load appointments/)
  })
}
