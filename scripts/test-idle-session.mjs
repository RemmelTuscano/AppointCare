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

function load(file, globals, mocks = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const loadedModule = { exports: {} }
  vm.runInNewContext(output, {
    module: loadedModule, exports: loadedModule.exports, ...globals,
    require(name) {
      if (name in mocks) return mocks[name]
      throw new Error(`Unexpected import: ${name}`)
    },
  })
  return loadedModule.exports
}

function environment() {
  let now = 1_000_000
  let nextTimer = 1
  const timers = new Map()
  const data = new Map()
  const tabs = []
  const DateMock = class extends Date { static now() { return now } }

  function target() {
    const listeners = new Map()
    return {
      addEventListener(type, listener) {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type).add(listener)
      },
      removeEventListener(type, listener) { listeners.get(type)?.delete(listener) },
      emit(type, event = {}) { for (const listener of [...(listeners.get(type) || [])]) listener(event) },
    }
  }

  function createTab() {
    const win = target()
    const doc = target()
    win.localStorage = {
      getItem: (key) => data.get(key) ?? null,
      setItem(key, value) {
        data.set(key, value)
        for (const tab of tabs) if (tab !== win) tab.emit('storage', { key })
      },
    }
    win.setTimeout = (callback, delay) => {
      const id = nextTimer++
      timers.set(id, { callback, at: now + delay })
      return id
    }
    win.clearTimeout = (id) => timers.delete(id)
    tabs.push(win)
    const idleSession = load('src/lib/idle-session.ts', { window: win, document: doc, Date: DateMock })
    const statuses = []
    let expired = 0
    let error = null
    const start = (sessionId = 'session-a') => idleSession.startIdleSessionMonitor(sessionId, {
      onStatus: (status) => statuses.push(status),
      onExpire: () => { expired++ },
      onError: (value) => { error = value },
    })
    return { win, doc, start, statuses, expired: () => expired, error: () => error }
  }

  function advance(ms, runTimers = true) {
    const end = now + ms
    if (runTimers) {
      while (true) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        now = due[1].at
        timers.delete(due[0])
        due[1].callback()
      }
    }
    now = end
  }
  return { createTab, advance, data }
}

test('warning appears at 29 minutes and explicit continuation resets the timeout', () => {
  const env = environment()
  const tab = env.createTab()
  const monitor = tab.start()
  env.advance(29 * 60_000 - 1)
  assert.equal(tab.statuses.at(-1), 'active')
  env.advance(1)
  assert.equal(tab.statuses.at(-1), 'warning')
  tab.win.emit('pointerdown')
  assert.equal(tab.statuses.at(-1), 'warning')
  monitor.staySignedIn()
  assert.equal(tab.statuses.at(-1), 'active')
  env.advance(30 * 60_000)
  assert.equal(tab.expired(), 1)
  monitor.staySignedIn()
  assert.equal(tab.expired(), 1)
})

test('activity in another tab resets the shared session but not a different session', () => {
  const env = environment()
  const first = env.createTab()
  const second = env.createTab()
  const separate = env.createTab()
  const one = first.start()
  const two = second.start()
  const other = separate.start('session-b')
  env.advance(28 * 60_000)
  second.win.emit('keydown')
  env.advance(2 * 60_000)
  assert.equal(first.expired(), 0)
  assert.equal(second.expired(), 0)
  assert.equal(separate.expired(), 1)
  env.advance(28 * 60_000)
  assert.equal(first.expired(), 1)
  assert.equal(second.expired(), 1)
  one.stop()
  two.stop()
  other.stop()
})

test('a suspended or reopened tab expires before it can record new activity', () => {
  const env = environment()
  const original = env.createTab()
  const monitor = original.start()
  env.advance(31 * 60_000, false)
  original.win.emit('pointerdown')
  assert.equal(original.expired(), 1)
  monitor.stop()
  const reopened = env.createTab()
  reopened.start()
  assert.equal(reopened.expired(), 1)
  const fresh = env.createTab()
  fresh.start('new-session')
  assert.equal(fresh.statuses.at(-1), 'active')
})

test('storage failures and invalid timestamps are reported instead of resetting inactivity', () => {
  const env = environment()
  const tab = env.createTab()
  tab.start()
  env.data.set('appointcare:last-activity:session-a', 'invalid')
  tab.doc.emit('visibilitychange')
  assert.match(tab.error().message, /invalid/)
  const unavailable = env.createTab()
  unavailable.win.localStorage.getItem = () => { throw new Error('Storage unavailable') }
  unavailable.start('other')
  assert.match(unavailable.error().message, /Storage unavailable/)
})

test('a sign-out event redirects to login without an expiry message', () => {
  let effect
  let authCallback
  let redirect = ''
  const component = () => null
  const { SessionTimeout } = load('src/components/ui/dashboard/session-timeout.tsx', {
    window: { location: { replace: (value) => { redirect = value } } },
  }, {
    react: {
      useState: initial => [initial, () => {}],
      useRef: () => ({ current: null }),
      useEffect: callback => { effect = callback },
    },
    'react/jsx-runtime': nodeRequire('react/jsx-runtime'),
    '@/lib/supabase/client': { createClient: () => ({ auth: {
      onAuthStateChange: callback => {
        authCallback = callback
        return { data: { subscription: { unsubscribe() {} } } }
      },
    } }) },
    '@/lib/idle-session': { startIdleSessionMonitor: () => ({ stop() {}, staySignedIn() {} }) },
    '@/components/ui/button': { Button: component },
    '@/components/ui/dialog': { Dialog: component, DialogContent: component, DialogDescription: component, DialogHeader: component, DialogTitle: component },
  })
  SessionTimeout({ sessionId: 'session-a', children: 'private' })
  const cleanup = effect()
  authCallback('SIGNED_OUT', null)
  assert.equal(redirect, '/login')
  cleanup()
})

test('timeout signs out the current session locally, reports errors, and preserves a newer session', async () => {
  const encodeToken = (sessionId) => `header.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.signature`
  for (const scenario of ['current', 'failed', 'newer']) {
    const currentId = scenario === 'newer' ? 'session-b' : 'session-a'
    let effect
    let callbacks
    let authCallback
    let signOutCalls = 0
    let redirect = ''
    let reloaded = false
    const states = []
    let stateIndex = 0
    const react = {
      useState(initial) {
        const key = stateIndex++
        if (!(key in states)) states[key] = initial
        return [states[key], (value) => { states[key] = value }]
      },
      useRef: () => ({ current: null }),
      useEffect: (callback) => { effect = callback },
    }
    const supabase = { auth: {
      onAuthStateChange: (callback) => {
        authCallback = callback
        return { data: { subscription: { unsubscribe() {} } } }
      },
      getSession: async () => ({ data: { session: { access_token: encodeToken(currentId) } }, error: null }),
      signOut: async (options) => {
        assert.equal(options.scope, 'local')
        signOutCalls++
        if (scenario !== 'failed') authCallback('SIGNED_OUT', null)
        return { error: scenario === 'failed' ? new Error('Service unavailable') : null }
      },
    } }
    const win = {
      atob: (value) => Buffer.from(value, 'base64').toString('binary'),
      location: { replace: (value) => { redirect = value }, reload: () => { reloaded = true } },
    }
    const component = () => null
    const { SessionTimeout } = load('src/components/ui/dashboard/session-timeout.tsx', { window: win, console: { error() {} } }, {
      react, 'react/jsx-runtime': nodeRequire('react/jsx-runtime'),
      '@/lib/supabase/client': { createClient: () => supabase },
      '@/lib/idle-session': { startIdleSessionMonitor: (_id, value) => { callbacks = value; return { stop() {}, staySignedIn() {} } } },
      '@/components/ui/button': { Button: component },
      '@/components/ui/dialog': { Dialog: component, DialogContent: component, DialogDescription: component, DialogHeader: component, DialogTitle: component },
    })
    SessionTimeout({ sessionId: 'session-a', children: 'private' })
    const cleanup = effect()
    callbacks.onExpire()
    await new Promise((resolve) => setImmediate(resolve))
    if (scenario === 'current') {
      assert.equal(signOutCalls, 1)
      assert.match(decodeURIComponent(redirect), /30 minutes of inactivity/)
    } else if (scenario === 'failed') {
      assert.equal(signOutCalls, 1)
      assert.match(decodeURIComponent(redirect), /sign-out could not be completed/)
    } else {
      assert.equal(signOutCalls, 0)
      assert.equal(reloaded, true)
    }
    cleanup()
  }
})
