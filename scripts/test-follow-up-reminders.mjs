import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

test('follow-up reminder claims only eligible sessions and never claims the same session twice', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create table public.appointments (id uuid primary key, status text, follow_up_of uuid, scheduled_at timestamptz);
      insert into public.appointments values
        ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'confirmed', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', now() + interval '23 hours'),
        ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'confirmed', null, now() + interval '1 hour'),
        ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'cancelled', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', now() + interval '1 hour'),
        ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'confirmed', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', now() + interval '25 hours');
    `)
    const migration = await fs.readFile(path.join(root, 'scripts', 'migrations', '20261202080000_follow_up_reminders.sql'), 'utf8')
    await db.exec(migration)
    await db.exec(migration)
    await db.exec('set role authenticated')
    await assert.rejects(db.query('select public.claim_follow_up_reminder()'), /permission denied/i)
    await assert.rejects(db.query('select * from public.follow_up_reminders'), /permission denied/i)
    await db.exec('reset role; set role service_role')
    const first = await db.query('select * from public.claim_follow_up_reminder()')
    assert.equal(first.rows.length, 1)
    assert.equal(first.rows[0].appointment_id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    assert.equal((await db.query('select * from public.claim_follow_up_reminder()')).rows.length, 0)
    await db.exec('reset role')
    await db.exec("update public.appointments set scheduled_at = now() + interval '20 hours' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'")
    await db.exec('set role service_role')
    assert.equal((await db.query('select * from public.claim_follow_up_reminder()')).rows.length, 1)
    assert.equal((await db.query('select * from public.claim_follow_up_reminder()')).rows.length, 0)
  } finally {
    await db.close()
  }
})

test('follow-up worker records provider results and does not send a changed appointment', async () => {
  const source = await fs.readFile(path.join(root, 'src', 'lib', 'follow-up-reminders.ts'), 'utf8')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const loadedModule = { exports: {} }
  const sent = []
  let dispatch = async (payload) => {
    sent.push(payload)
    return { email: { sent: true }, sms: { sent: false, error: 'failed' } }
  }
  vm.runInNewContext(compiled, {
    module: loadedModule, exports: loadedModule.exports, Date, console,
    require(name) {
      if (name === '@/lib/notifications') return { dispatchAutomatedNotifications: (payload) => dispatch(payload) }
      throw new Error(`Unexpected import: ${name}`)
    },
  })
  const claims = [
    { reminder_id: 'r1', appointment_id: 'a1', scheduled_at: '2099-01-01' },
    { reminder_id: 'r2', appointment_id: 'a2', scheduled_at: '2099-01-01' },
  ]
  const saved = []
  const admin = {
    rpc: () => ({ maybeSingle: () => ({ overrideTypes: async () => ({ data: claims.shift() || null, error: null }) }) }),
    from(table) {
      if (table === 'appointments') {
        let id
        const q = {
          select: () => q, eq: (column, value) => { if (column === 'id') id = value; return q }, not: () => q,
          maybeSingle: () => ({ overrideTypes: async () => ({ data: id === 'a1' ? { id, patient_id: 'p1', scheduled_at: '2099-01-01', patient: null, clinic: null, doctor: null } : null, error: null }) }),
        }
        return q
      }
      assert.equal(table, 'follow_up_reminders')
      const q = { update: (values) => { saved.push(values); return q }, eq: () => q, select: () => q, maybeSingle: async () => ({ data: { id: 'saved' }, error: null }) }
      return q
    },
  }
  const result = await loadedModule.exports.processFollowUpReminders(admin)
  assert.equal(result.processed, 2)
  assert.equal(result.needsAttention, 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].isFollowUp, true)
  assert.equal(saved[0].status, 'needs_attention')
  assert.equal(saved[0].email_status, 'accepted')
  assert.equal(saved[0].sms_status, 'failed')
  assert.equal(saved[1].status, 'cancelled')
})
