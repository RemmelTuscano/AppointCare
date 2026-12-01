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
const source = fs.readFileSync(path.join(root, 'src', 'app', 'api', 'dashboard', 'popularity', 'route.ts'), 'utf8')
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

function fixture() {
  const recent = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const state = {
    user: null, clinic: null, clinicError: null, queryError: null, queries: [],
    rows: [
      { id: '01', clinic_id: 'a', clinic: { name: 'Clinic A', address: 'Address A' }, service: 'Checkup', status: 'pending', created_at: recent },
      { id: '02', clinic_id: 'a', clinic: { name: 'Clinic A', address: 'Address A' }, service: 'Checkup', status: 'cancelled', created_at: recent },
      { id: '03', clinic_id: 'a', clinic: { name: 'Clinic A', address: 'Address A' }, service: null, status: 'completed', created_at: recent },
      { id: '04', clinic_id: 'b', clinic: { name: 'Clinic A', address: 'Address B' }, service: 'Cleaning', status: 'confirmed', created_at: '2000-01-01T00:00:00Z' },
      { id: '05', clinic_id: 'b', clinic: { name: 'Clinic A', address: 'Address B' }, service: 'Checkup', status: 'cancelled', created_at: '2000-01-01T00:00:00Z' },
    ],
  }
  const admin = {
    from(table) {
      if (table === 'clinics') return { select: () => ({ eq: (column, value) => ({
        maybeSingle: async () => ({ data: value === 'owner' ? state.clinic : null, error: state.clinicError }),
      }) }) }
      assert.equal(table, 'appointments')
      const filters = {}
      const query = {
        select(columns) { filters.columns = columns; return this },
        order(column) { assert.equal(column, 'id'); return this },
        limit() { return this },
        eq(column, value) { filters[column] = value; return this },
        gte(column, value) { filters[column] = value; return this },
        lte(column, value) { filters[`${column}_max`] = value; return this },
        gt(column, value) { filters.cursor = value; return this },
        async overrideTypes() {
          state.queries.push(filters)
          if (state.queryError) return { data: null, error: { message: 'database failure' } }
          const data = state.rows.filter(row =>
            (!filters.clinic_id || row.clinic_id === filters.clinic_id) &&
            (!filters.created_at || row.created_at >= filters.created_at) &&
            (!filters.created_at_max || row.created_at <= filters.created_at_max) &&
            (!filters.cursor || row.id > filters.cursor)
          ).slice(0, 2).map(({ id, clinic_id, clinic, service }) => ({ id, clinic_id, clinic, service }))
          return { data, error: null }
        },
      }
      return query
    },
  }
  const mocks = {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200, headers: options.headers }) } },
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }) },
    '@/lib/supabase/admin': { createAdminClient: () => admin },
  }
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, URL, Date, console: { error() {} },
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  })
  return { state, get: (query) => loadedModule.exports.GET({ url: `https://example.test/api/dashboard/popularity?${query}` }) }
}

test('insights require authentication and restrict platform and clinic scopes', async () => {
  const { state, get } = fixture()
  assert.equal((await get('scope=admin&period=toString')).status, 400)
  assert.equal((await get('scope=admin')).status, 401)
  state.user = { id: 'patient', app_metadata: { role: 'patient' }, user_metadata: { role: 'admin' } }
  assert.equal((await get('scope=admin')).status, 403)
  assert.equal((await get('scope=clinic')).status, 403)
  assert.equal(state.queries.length, 0)
  state.user = { id: 'owner', app_metadata: {} }
  state.clinicError = { message: 'failure' }
  assert.equal((await get('scope=clinic')).status, 500)
})

test('clinic insights count all statuses for its own clinic across every page', async () => {
  const { state, get } = fixture()
  state.user = { id: 'owner', app_metadata: {} }
  state.clinic = { id: 'a' }
  const result = await get('scope=clinic&period=all')
  assert.equal(result.status, 200)
  assert.equal(result.body.total, 3)
  assert.equal(result.body.services[0].name, 'Checkup')
  assert.equal(result.body.services[0].count, 2)
  assert.equal(result.body.missingServices, 1)
  assert.equal(result.body.clinics.length, 0)
  assert.ok(state.queries.length >= 3)
  assert.ok(state.queries.every(query => query.clinic_id === 'a'))
  assert.ok(state.queries.every(query => !/patient|notes/.test(query.columns)))
  assert.match(result.headers['Cache-Control'], /no-store/)
})

test('admin insights separate same-name clinics, filter dates and surface query errors', async () => {
  const { state, get } = fixture()
  state.user = { id: 'admin', app_metadata: { role: 'admin' } }
  const all = await get('scope=admin&period=all')
  assert.equal(all.body.total, 5)
  assert.equal(all.body.services[0].count, 3)
  assert.equal(all.body.clinics.length, 2)
  assert.equal(all.body.clinics[0].count, 3)
  assert.equal(all.body.clinics[1].count, 2)
  assert.notEqual(all.body.clinics[0].id, all.body.clinics[1].id)
  state.rows.push({ id: '06', clinic_id: 'b', clinic: { name: 'Clinic A', address: 'Address B' }, service: 'Checkup', created_at: '2099-01-01T00:00:00Z' })
  const recent = await get('scope=admin&period=30')
  assert.equal(recent.body.total, 3)
  assert.ok(state.queries.some(query => query.created_at))
  state.queryError = true
  assert.equal((await get('scope=admin&period=all')).status, 500)
})

function chartFixture() {
  const states = []
  const requests = []
  let index = 0
  let dependencies
  let cleanup
  const mocks = {
    react: {
      useState(initial) {
        const slot = index++
        if (!(slot in states)) states[slot] = initial
        return [states[slot], value => { states[slot] = typeof value === 'function' ? value(states[slot]) : value }]
      },
      useId: () => 'chart',
      useEffect(effect, nextDependencies) {
        if (!dependencies || nextDependencies.some((value, i) => value !== dependencies[i])) {
          cleanup?.()
          dependencies = nextDependencies
          cleanup = effect()
        }
      },
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@/components/ui/card': { Card: 'card', CardHeader: 'header', CardTitle: 'title', CardContent: 'content' },
    '@/components/ui/button': { Button: 'button' },
  }
  const chartSource = fs.readFileSync(path.join(root, 'src', 'components', 'ui', 'dashboard', 'popularity-charts.tsx'), 'utf8')
  const chartOutput = ts.transpileModule(chartSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(chartOutput, {
    module: loadedModule, exports: loadedModule.exports, AbortController, console: { error() {} },
    fetch: (url, options) => new Promise(resolve => requests.push({ url, signal: options.signal, resolve })),
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  })
  return { requests, render: () => { index = 0; return loadedModule.exports.PopularityCharts({ scope: 'admin' }) } }
}

function find(element, predicate) {
  if (!element || typeof element !== 'object') return null
  if (predicate(element)) return element
  const children = typeof element.type === 'function' ? element.type(element.props) : element.props?.children
  for (const child of [children].flat(Infinity)) {
    const result = find(child, predicate)
    if (result) return result
  }
  return null
}

function text(element) {
  if (typeof element === 'string' || typeof element === 'number') return String(element)
  if (!element || typeof element !== 'object') return ''
  const children = typeof element.type === 'function' ? element.type(element.props) : element.props?.children
  return [children].flat(Infinity).map(text).join(' ')
}

test('charts display counts, ignore stale responses, and handle empty results and errors', async () => {
  const { requests, render } = chartFixture()
  let page = render()
  assert.match(text(page), /Loading appointment insights/)
  find(page, node => node.type === 'select').props.onChange({ target: { value: '30' } })
  render()
  assert.equal(requests[0].signal.aborted, true)
  assert.match(requests[1].url, /period=30/)
  requests[1].resolve({ ok: true, json: async () => ({
    total: 3, missingServices: 1, clinics: [{ id: 'a', name: 'Clinic A', address: 'Address A', count: 3 }],
    services: [{ name: 'Checkup', count: 2 }],
  }) })
  await new Promise(resolve => setImmediate(resolve))
  page = render()
  assert.match(text(page), /Clinic A.*Address A.*3/)
  assert.match(text(page), /Checkup.*2/)
  assert.match(text(page), /1\s+appointment\s+without a recorded service excluded/)
  requests[0].resolve({ ok: true, json: async () => ({ services: [], clinics: [], missingServices: 0 }) })
  await new Promise(resolve => setImmediate(resolve))
  assert.match(text(render()), /Checkup/)

  find(render(), node => node.type === 'select').props.onChange({ target: { value: '90' } })
  render()
  requests[2].resolve({ ok: true, json: async () => ({ services: [], clinics: [], missingServices: 0 }) })
  await new Promise(resolve => setImmediate(resolve))
  assert.match(text(render()), /No appointments in this period/)
  assert.match(text(render()), /No services recorded in this period/)

  find(render(), node => node.type === 'select').props.onChange({ target: { value: '365' } })
  render()
  requests[3].resolve({ ok: false, json: async () => ({ error: 'Database unavailable' }) })
  await new Promise(resolve => setImmediate(resolve))
  page = render()
  assert.match(text(page), /Database unavailable/)
  find(page, node => node.type === 'button').props.onClick()
  render()
  assert.match(requests[4].url, /period=365/)
})
