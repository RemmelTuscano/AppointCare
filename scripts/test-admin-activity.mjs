import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const source = fs.readFileSync(path.join(root, 'src', 'app', '(dashboard)', 'admin', 'activity', 'page.tsx'), 'utf8')
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const require = createRequire(import.meta.url)

function fixture(rows, error = null) {
  const state = { calls: [], logs: [] }
  const admin = {
    from(table) {
      state.calls.push(['from', table])
      let filtered = rows
      const query = {
        select() { return query },
        gte(column, value) { state.calls.push(['gte', column, value]); return query },
        order(column, options) { state.calls.push(['order', column, options.ascending]); return query },
        range(start, end) { state.calls.push(['range', start, end]); filtered = filtered.slice(start, end + 1); return query },
        overrideTypes: async () => ({ data: error ? null : filtered, error }),
      }
      return query
    },
  }
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, Intl, Date,
    console: { error: (...args) => state.logs.push(args) },
    require(name) {
      if (name === '@/lib/supabase/admin-access') return { requireAdminClient: async () => admin }
      if (name === '@/lib/privacy-masking') return { maskEmail: () => 'masked' }
      return require(name)
    },
  })
  return { state, render: async (page = '1') => renderToStaticMarkup(await loadedModule.exports.default({ searchParams: Promise.resolve({ page }) })) }
}

test('administrator activity view displays user and clinic changes and paginates', async () => {
  const rows = Array.from({ length: 51 }, (_, index) => ({
    id: String(index), actor_is_admin: false, actor_id: 'actor-id', actor_identifier: 'actor-id', actor_role: 'patient',
    action: 'insert_appointments', entity_type: 'appointment', entity_id: 'record-id',
    summary: 'Appointment record insert', created_at: '2026-01-01T00:00:00Z', actor: { full_name: 'User', email: 'user@example.test' },
  }))
  const { state, render } = fixture(rows)
  const html = await render()
  assert.match(html, /insert appointments/)
  assert.doesNotMatch(html, /Appointment record insert/)
  assert.match(html, /Actor ID: actor-id/)
  assert.match(html, /Record ID: record-id/)
  assert.match(html, /Next/)
  assert.ok(state.calls.find(call => call[0] === 'gte' && call[1] === 'created_at'))
  assert.ok(state.calls.find(call => call[0] === 'range' && call[1] === 0 && call[2] === 50))
  const second = await render('2')
  assert.match(second, /Previous/)
  assert.doesNotMatch(second, />Next</)
})

test('unavailable logs report an error rather than showing an empty success state', async () => {
  const { state, render } = fixture([], { message: 'database failure' })
  const html = await render()
  assert.match(html, /Activity logging is not available/)
  assert.doesNotMatch(html, /No activity on this page/)
  assert.equal(state.logs.length, 1)
})
