import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import ts from 'typescript'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

function fixture() {
  const states = []
  let hook = 0
  let effect
  let initial = true
  let failure = null
  const calls = []
  const calendar = Symbol('Calendar')
  const button = Symbol('Button')
  const jsx = (type, props) => ({ type, props: props || {} })
  const query = {
    select: () => query,
    eq: () => query,
    then: (resolve) => resolve({ data: [{ unavailable_date: '2030-01-03' }], error: null }),
    upsert: async (rows, options) => {
      calls.push({ action: 'upsert', rows, options })
      return { error: failure }
    },
    delete: () => ({ eq: (column, id) => ({ in: async (dateColumn, dates) => {
      calls.push({ action: 'delete', column, id, dateColumn, dates })
      return { error: failure }
    } }) }),
  }
  const mocks = {
    react: {
      useState(value) {
        const index = hook++
        if (initial) states[index] = value
        return [states[index], (next) => {
          states[index] = typeof next === 'function' ? next(states[index]) : next
        }]
      },
      useEffect(callback) { if (initial) effect = callback },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: Symbol('Fragment') },
    '@/components/ui/calendar': { Calendar: calendar },
    '@/components/ui/button': { Button: button },
    '@/lib/supabase/client': { createClient: () => ({ from: () => query }) },
    '@/lib/doctor-calendar': {
      calendarDateKey: (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
      clinicDateKey: () => '2029-01-01',
    },
  }
  const source = fs.readFileSync(path.join(root, 'src', 'components', 'ui', 'dashboard', 'clinic', 'doctors', 'doctor-calendar.tsx'), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, console: { error() {} },
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  })

  function render() {
    hook = 0
    const tree = loadedModule.exports.DoctorCalendar({ doctor: { id: 'doctor-a', is_available: true } })
    initial = false
    const elements = []
    function visit(node) {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) return node.forEach(visit)
      elements.push(node)
      visit(node.props?.children)
    }
    visit(tree)
    return {
      calendar: elements.find((element) => element.type === calendar),
      button: (label) => elements.find((element) => element.type === button && element.props.children === label),
    }
  }

  return {
    render, calls,
    load: async () => { render(); effect(); await new Promise(setImmediate) },
    fail: (error) => { failure = error },
  }
}

test('multiple dates can be selected across months, deselected and saved together', async () => {
  const f = fixture()
  await f.load()
  const first = new Date(2030, 0, 3)
  const second = new Date(2030, 1, 4)
  const third = new Date(2030, 2, 5)
  f.render().calendar.props.onSelect(first)
  f.render().calendar.props.onSelect(second)
  f.render().calendar.props.onSelect(third)
  f.render().calendar.props.onSelect(second)
  const view = f.render()
  assert.deepEqual(Array.from(view.calendar.props.selectedDates, (date) => date.getMonth()), [0, 2])
  view.button('Mark unavailable').props.onClick()
  await new Promise(setImmediate)
  assert.equal(f.calls[0].action, 'upsert')
  assert.deepEqual(Array.from(f.calls[0].rows, (row) => `${row.doctor_id}:${row.unavailable_date}`), ['doctor-a:2030-01-03', 'doctor-a:2030-03-05'])
  assert.equal(f.calls[0].options.ignoreDuplicates, true)
  assert.equal(f.render().calendar.props.selectedDates.length, 0)
  assert.equal(f.render().calendar.props.marked(third), true)
})

test('restore applies to all selected dates and a failed save retains selection', async () => {
  const f = fixture()
  await f.load()
  const first = new Date(2030, 0, 3)
  const second = new Date(2030, 1, 4)
  f.render().calendar.props.onSelect(first)
  f.render().calendar.props.onSelect(second)
  f.fail({ message: 'database unavailable' })
  f.render().button('Restore default availability').props.onClick()
  await new Promise(setImmediate)
  assert.equal(f.render().calendar.props.selectedDates.length, 2)
  assert.equal(f.render().calendar.props.marked(first), true)
  f.fail(null)
  f.render().button('Restore default availability').props.onClick()
  await new Promise(setImmediate)
  assert.deepEqual(Array.from(f.calls[1].dates), ['2030-01-03', '2030-02-04'])
  assert.equal(f.calls[1].id, 'doctor-a')
  assert.equal(f.render().calendar.props.selectedDates.length, 0)
  assert.equal(f.render().calendar.props.marked(first), false)
})

test('calendar exposes all selected dates without changing single-date selection', () => {
  const source = fs.readFileSync(path.join(root, 'src', 'components', 'ui', 'calendar.tsx'), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, { module: loadedModule, exports: loadedModule.exports, require: createRequire(import.meta.url) })
  const first = new Date(2030, 0, 3)
  const second = new Date(2030, 0, 5)
  const render = (props) => renderToStaticMarkup(React.createElement(loadedModule.exports.Calendar, props))
  const firstButton = (html) => html.match(/<button[^>]*aria-label="Thursday, January 3, 2030"[^>]*>/)?.[0]
  const secondButton = (html) => html.match(/<button[^>]*aria-label="Saturday, January 5, 2030"[^>]*>/)?.[0]
  const multiple = render({ selectedDates: [first, second] })
  assert.match(firstButton(multiple), /aria-pressed="true"/)
  assert.match(secondButton(multiple), /aria-pressed="true"/)
  const single = render({ selected: first })
  assert.match(firstButton(single), /aria-pressed="true"/)
  assert.match(secondButton(single), /aria-pressed="false"/)
})
