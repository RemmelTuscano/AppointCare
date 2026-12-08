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

const { getAppointmentPage } = load('src/lib/appointment-pagination.ts')

test('pagination shows each filtered record once and clamps after records disappear', () => {
  const rows = Array.from({ length: 25 }, (_, id) => ({ id }))
  const first = getAppointmentPage(rows, 1)
  const second = getAppointmentPage(rows, 2)
  const third = getAppointmentPage(rows, 3)
  assert.deepEqual(Array.from(first.items, (item) => item.id), rows.slice(0, 10).map((item) => item.id))
  assert.deepEqual(Array.from(second.items, (item) => item.id), rows.slice(10, 20).map((item) => item.id))
  assert.deepEqual(Array.from(third.items, (item) => item.id), rows.slice(20).map((item) => item.id))
  assert.equal(third.start, 21)
  assert.equal(third.end, 25)
  const shortened = getAppointmentPage(rows.slice(0, 11), 3)
  assert.equal(shortened.page, 2)
  assert.equal(shortened.items[0].id, 10)
  const empty = getAppointmentPage([], 3)
  assert.equal(empty.page, 1)
  assert.equal(empty.items.length, 0)
  assert.equal(empty.start, 0)
})

test('pagination controls navigate with correct disabled states', () => {
  const { AppointmentPagination } = load('src/components/ui/dashboard/appointment-pagination.tsx', {
    'react/jsx-runtime': nodeRequire('react/jsx-runtime'),
    '@/components/ui/button': { Button: () => null },
  })
  let selected
  const onPageChange = (page) => { selected = page }
  const first = AppointmentPagination({ ...getAppointmentPage(Array(11), 1), onPageChange })
  const [previous, , next] = first.props.children
  assert.equal(previous.props.disabled, true)
  assert.equal(next.props.disabled, false)
  next.props.onClick()
  assert.equal(selected, 2)
  const last = AppointmentPagination({ ...getAppointmentPage(Array(11), 2), onPageChange })
  assert.equal(last.props.children[2].props.disabled, true)
  last.props.children[0].props.onClick()
  assert.equal(selected, 1)
  assert.equal(AppointmentPagination({ ...getAppointmentPage(Array(10), 1), onPageChange }), null)
})

test('appointment lists paginate after filtering and reset the page when search changes', () => {
  const scheduleId = load('src/lib/schedule-id.ts')
  const calendar = load('src/lib/doctor-calendar.ts')
  const sessions = load('src/lib/appointment-session.ts', { './doctor-calendar': calendar })
  const filters = load('src/lib/clinic-appointment-filters.ts', {
    '@/lib/schedule-id': scheduleId, '@/lib/doctor-calendar': calendar, '@/lib/appointment-session': sessions,
  })
  const rows = Array.from({ length: 21 }, (_, index) => ({
    id: `${index}`.padStart(8, '0'), status: index === 11 ? 'pending' : index === 12 ? 'cancelled' : index === 13 ? 'completed' : 'confirmed', scheduled_at: '2099-12-01T00:00:00Z',
    patient: { full_name: index === 15 ? 'Unique patient' : 'Patient', email: null },
    clinic: { name: index === 15 ? 'Unique clinic' : 'Clinic', address: 'Address' },
    doctor: index === 0 ? { name: 'Dr. Abrera', specialization: 'Family Medicine', is_available: true }
      : index === 1 ? { name: 'Cruz', specialization: null, is_available: true } : null,
    cancellation_request_status: index === 0 ? 'pending' : null,
    follow_up_of: index === 0 ? 'original' : null,
    follow_up_reminders: index === 0 ? [{ scheduled_at: '2099-12-01T00:00:00Z', status: 'needs_attention' }] : [],
  }))
  const Input = () => null
  const Pager = () => null
  const TabsRoot = () => null
  const component = () => null
  const icons = new Proxy({}, { get: () => component })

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

  for (const role of ['clinic', 'patient']) {
    const state = []
    let index = 0
    const react = {
      useState(initial) {
        const key = index++
        if (!(key in state)) state[key] = key === 0 ? rows : key === (role === 'clinic' ? 2 : 3) ? false : initial
        return [state[key], (value) => { state[key] = typeof value === 'function' ? value(state[key]) : value }]
      },
      useEffect() {},
      useEffectEvent: (callback) => callback,
    }
    const mocks = {
      react,
      'react/jsx-runtime': nodeRequire('react/jsx-runtime'),
      'next/link': { default: component },
      '@base-ui/react/tabs': { Tabs: { Root: TabsRoot, List: component, Tab: component, Panel: component } },
      'lucide-react': icons,
      'date-fns': nodeRequire('date-fns'),
      '@/lib/supabase/client': { createClient: () => ({}) },
      '@/components/ui/card': { Card: component, CardContent: component },
      '@/components/ui/button': { Button: component },
      '@/components/ui/badge': { Badge: component },
      '@/components/ui/input': { Input },
      '@/components/ui/label': { Label: component },
      '@/components/ui/calendar': { Calendar: component },
      '@/components/ui/dialog': { Dialog: component, DialogContent: component, DialogHeader: component, DialogTitle: component },
      '@/components/ui/dashboard/appointment-pagination': { AppointmentPagination: Pager },
      '@/components/ui/doctor-recommendations': { DoctorRecommendations: component },
      '@/lib/doctor-recommendations': {},
      '@/lib/services': {},
      '@/lib/appointment-pagination': { getAppointmentPage },
      '@/lib/schedule-id': scheduleId,
      '@/lib/doctor-name': load('src/lib/doctor-name.ts'),
      '@/lib/doctor-calendar': calendar,
      '@/lib/appointment-session': sessions,
      '@/lib/clinic-appointment-filters': filters,
      '@/lib/notification-status': {},
    }
    const source = role === 'clinic'
      ? 'src/components/ui/dashboard/clinic/appointments/page.tsx'
      : 'src/components/ui/dashboard/patient/clinics/appointments/page.tsx'
    const page = load(source, mocks).default
    const render = () => { index = 0; return page() }
    let tree = render()
    if (role === 'clinic') assert.match(text(tree), /Delivery needs attention; contact the patient/)
    assert.match(text(tree), /Dr\. Abrera \(Family Medicine\)/)
    assert.match(text(tree), /Dr\. Cruz/)
    assert.doesNotMatch(text(tree), /Dr\. Dr\./)
    let pager = find(tree, Pager)[0]
    assert.equal(pager.props.items.length, 10)
    pager.props.onPageChange(2)
    tree = render()
    pager = find(tree, Pager)[0]
    assert.equal(pager.props.page, 2)
    assert.equal(pager.props.items[0].id, rows[10].id)
    const search = find(tree, Input).find((input) => input.props.placeholder?.includes('Search by SCH-'))
    search.props.onChange({ target: { value: 'Unique' } })
    tree = render()
    pager = find(tree, Pager)[0]
    assert.equal(pager.props.page, 1)
    assert.equal(pager.props.items.length, 1)
    assert.equal(pager.props.items[0].id, rows[15].id)
    if (role === 'patient') {
      const tabs = find(tree, TabsRoot)[0]
      tabs.props.onValueChange('pending')
      tree = render()
      assert.equal(find(tree, Pager)[0].props.total, 0)
      assert.match(text(tree), /Try another Schedule ID/)

      find(tree, Input).find((input) => input.props.placeholder?.includes('Search by SCH-'))
        .props.onChange({ target: { value: '' } })
      tree = render()
      assert.deepEqual(Array.from(find(tree, Pager)[0].props.items, (item) => item.id), [rows[11].id])

      for (const [status, row] of [['cancelled', rows[12]], ['completed', rows[13]]]) {
        find(tree, TabsRoot)[0].props.onValueChange(status)
        tree = render()
        assert.deepEqual(Array.from(find(tree, Pager)[0].props.items, (item) => item.id), [row.id])
      }

      find(tree, TabsRoot)[0].props.onValueChange('confirmed')
      tree = render()
      assert.match(text(tree), /Your cancellation request is awaiting clinic review/)
      assert.equal(find(tree, Pager)[0].props.items[0].id, rows[0].id)
      find(tree, Pager)[0].props.onPageChange(2)
      tree = render()
      assert.equal(find(tree, Pager)[0].props.page, 2)
      find(tree, TabsRoot)[0].props.onValueChange('all')
      tree = render()
      assert.equal(find(tree, Pager)[0].props.page, 1)
      assert.equal(find(tree, Pager)[0].props.total, rows.length)

      rows[11].status = 'confirmed'
      find(tree, TabsRoot)[0].props.onValueChange('pending')
      tree = render()
      assert.match(text(tree), /No pending appointments to show/)
    }
  }
})
