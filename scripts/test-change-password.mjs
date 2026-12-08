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

function load(file, mocks, globals = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, Date, console: { error() {} }, ...globals,
    require(name) {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  })
  return loadedModule.exports
}

function routeFixture() {
  const state = {
    user: { id: 'user-a', email: 'account@example.test', email_confirmed_at: '2026-01-01' },
    recoveredUser: 'user-a', sendError: null, verifyError: null, updateError: null, calls: [],
  }
  const { POST } = load('src/app/api/account/change-password/route.ts', {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) } }) },
    '@supabase/supabase-js': { isAuthRetryableFetchError: (error) => error.retryable === true, createClient: (_url, _key, options) => {
      assert.equal(options.auth.persistSession, false)
      return { auth: {
        resetPasswordForEmail: async (email) => { state.calls.push(['send', email]); return { error: state.sendError } },
        verifyOtp: async (input) => {
          state.calls.push(['verify', input])
          return { data: { session: state.verifyError ? null : { access_token: 'recovery-session', user: { id: state.recoveredUser } } }, error: state.verifyError }
        },
        updateUser: async (input) => { state.calls.push(['update', input]); return { data: { user: { id: state.recoveredUser } }, error: state.updateError } },
      } }
    } },
  }, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-key' } } })
  return { state, request: (body) => POST({ json: async () => body }) }
}

test('only signed-in users with confirmed email can request a PIN for their own account', async () => {
  const { state, request } = routeFixture()
  state.user = null
  assert.equal((await request({ action: 'send' })).status, 401)
  state.user = { id: 'user-a', email: 'account@example.test', email_confirmed_at: null }
  assert.equal((await request({ action: 'send' })).status, 400)
  state.user.email_confirmed_at = '2026-01-01'
  assert.equal((await request({ action: 'send', email: 'other@example.test' })).status, 200)
  assert.equal(state.calls[0][1], 'account@example.test')
  state.sendError = { message: 'Please wait before retrying', status: 429 }
  assert.equal((await request({ action: 'send' })).status, 429)
})

test('email provider outages are reported as service failures, not invalid requests', async () => {
  const { state, request } = routeFixture()
  for (const error of [{ status: 500, message: 'Error sending recovery email' }, { status: 0, retryable: true }]) {
    state.sendError = error
    const response = await request({ action: 'send' })
    assert.equal(response.status, 503)
    assert.match(response.body.error, /email service could not send/i)
  }
})

test('password update requires a valid recovery PIN belonging to the signed-in user', async () => {
  const { state, request } = routeFixture()
  const update = { action: 'update', pin: '123456', password: 'new-password' }
  for (const body of [{ ...update, pin: '' }, { ...update, pin: 'abc123' }, { ...update, password: 'short' }]) {
    assert.equal((await request(body)).status, 400)
  }
  assert.equal(state.calls.length, 0)
  state.verifyError = { message: 'Invalid OTP' }
  assert.equal((await request(update)).status, 400)
  assert.ok(!state.calls.some(([action]) => action === 'update'))
  state.verifyError = null
  state.recoveredUser = 'user-b'
  assert.equal((await request(update)).status, 400)
  assert.ok(!state.calls.some(([action]) => action === 'update'))
  state.recoveredUser = 'user-a'
  const response = await request(update)
  assert.equal(response.status, 200)
  const verification = state.calls.filter(([action]) => action === 'verify').at(-1)[1]
  assert.equal(verification.email, 'account@example.test')
  assert.equal(verification.type, 'recovery')
  assert.equal(verification.token, '123456')
  const change = state.calls.find(([action]) => action === 'update')[1]
  assert.equal(change.password, 'new-password')
  assert.equal(change.data.password_changed_at, response.body.changedAt)
})

test('provider failures are surfaced and consumed PINs require a new request', async () => {
  const { state, request } = routeFixture()
  const update = { action: 'update', pin: '123456', password: 'new-password' }
  state.verifyError = { status: 503, message: 'unavailable' }
  assert.equal((await request(update)).body.code, 'PIN_USED')
  assert.ok(!state.calls.some(([action]) => action === 'update'))
  state.verifyError = null
  state.updateError = { message: 'Password rejected' }
  const response = await request(update)
  assert.equal(response.status, 400)
  assert.equal(response.body.code, 'PIN_USED')
  assert.match(response.body.error, /Password rejected/)
  state.updateError = { retryable: true, status: 0 }
  const uncertain = await request(update)
  assert.equal(uncertain.status, 503)
  assert.match(uncertain.body.error, /could not confirm whether your password changed/i)
})

function find(node, predicate) {
  if (Array.isArray(node)) return node.map((item) => find(item, predicate)).find(Boolean)
  if (!node || typeof node !== 'object') return null
  if (predicate(node)) return node
  return find(node.props?.children, predicate)
}

function dialogFixture() {
  const state = []
  let index = 0
  let requestError = null
  let result = { ok: true, status: 200, body: { success: true } }
  const calls = []
  const Button = () => null
  const Input = () => null
  const Dialog = () => null
  const component = () => null
  const { ChangePasswordDialog } = load('src/components/ui/change-password-dialog.tsx', {
    react: {
      useState(initial) {
        const slot = index++
        if (!(slot in state)) state[slot] = initial
        return [state[slot], (value) => { state[slot] = typeof value === 'function' ? value(state[slot]) : value }]
      },
      useEffect() {},
    },
    'react/jsx-runtime': nodeRequire('react/jsx-runtime'),
    'date-fns': nodeRequire('date-fns'),
    '@/lib/supabase/client': { createClient: () => ({}) },
    '@/components/ui/button': { Button },
    '@/components/ui/input': { Input },
    '@/components/ui/label': { Label: component },
    '@/components/ui/dialog': { Dialog, DialogContent: component, DialogHeader: component, DialogTitle: component, DialogTrigger: component },
  }, {
    fetch: async (_url, options) => {
      calls.push(JSON.parse(options.body))
      if (requestError) throw requestError
      return { ok: result.ok, status: result.status, json: async () => result.body }
    },
  })
  const render = () => { index = 0; return ChangePasswordDialog({}) }
  const button = (label) => find(render(), (node) => node.type === Button && node.props.children === label)
  const input = (id) => find(render(), (node) => node.type === Input && node.props.id === id) || null
  return { render, button, input, Dialog, calls, setResult: (value) => { result = value }, failRequest: () => { requestError = new Error('network failure') } }
}

test('dialog sends a PIN first, displays errors inside the dialog and submits matching passwords', async () => {
  const f = dialogFixture()
  find(f.render(), (node) => node.type === f.Dialog).props.onOpenChange(true)
  assert.equal(f.input('account-password-pin'), null)
  f.setResult({ ok: false, status: 429, body: { error: 'Try again later' } })
  f.button('Send PIN').props.onClick()
  await new Promise(setImmediate)
  assert.equal(find(f.render(), (node) => node.props?.role === 'alert').props.children, 'Try again later')
  assert.equal(f.input('account-password-pin'), null)
  f.setResult({ ok: true, status: 200, body: { success: true } })
  f.button('Send PIN').props.onClick()
  await new Promise(setImmediate)
  assert.equal(f.calls[1].action, 'send')
  f.input('account-password-pin').props.onChange({ target: { value: '123456' } })
  f.input('account-new-password').props.onChange({ target: { value: 'new-password' } })
  f.input('account-confirm-new-password').props.onChange({ target: { value: 'new-password' } })
  f.setResult({ ok: true, status: 200, body: { success: true, changedAt: '2026-12-01T00:00:00Z' } })
  const form = find(f.render(), (node) => node.type === 'form')
  await form.props.onSubmit({ preventDefault() {} })
  assert.equal(f.calls[2].action, 'update')
  assert.equal(f.calls[2].pin, '123456')
  assert.equal(find(f.render(), (node) => node.type === f.Dialog).props.open, false)
  assert.equal(find(f.render(), (node) => node.props?.role === 'status').props.children, 'Password updated.')
})

test('dialog requires a fresh PIN if an update outcome is uncertain', async () => {
  const f = dialogFixture()
  f.button('Send PIN').props.onClick()
  await new Promise(setImmediate)
  f.input('account-password-pin').props.onChange({ target: { value: '123456' } })
  f.input('account-new-password').props.onChange({ target: { value: 'new-password' } })
  f.input('account-confirm-new-password').props.onChange({ target: { value: 'new-password' } })
  f.failRequest()
  await find(f.render(), (node) => node.type === 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(f.input('account-password-pin'), null)
  assert.match(find(f.render(), (node) => node.props?.role === 'alert').props.children, /could not confirm whether your password changed/i)
})
