import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

test('confirmation timestamps record transitions and cannot be changed by unrelated edits', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create table public.appointments (id text primary key, status text not null, notes text);
      insert into public.appointments (id, status) values ('legacy', 'confirmed'), ('pending', 'pending');
    `)
    const migration = await fs.readFile(path.join(root, 'scripts', 'migrations', '20261202050000_appointment_confirmation_time.sql'), 'utf8')
    await db.exec(migration)
    await db.exec(migration)
    let result = await db.query("select confirmed_at from public.appointments where id = 'legacy'")
    assert.equal(result.rows[0].confirmed_at, null)

    await db.exec("update public.appointments set status = 'confirmed', confirmed_at = '2000-01-01' where id = 'pending'")
    result = await db.query("select confirmed_at from public.appointments where id = 'pending'")
    const first = new Date(result.rows[0].confirmed_at).getTime()
    assert.ok(first > Date.parse('2020-01-01'))

    await db.exec("update public.appointments set notes = 'edited', confirmed_at = null where id = 'pending'")
    result = await db.query("select confirmed_at from public.appointments where id = 'pending'")
    assert.equal(new Date(result.rows[0].confirmed_at).getTime(), first)

    await db.exec("select pg_sleep(0.02); update public.appointments set status = 'cancelled' where id = 'pending'; update public.appointments set status = 'confirmed' where id = 'pending'")
    result = await db.query("select confirmed_at from public.appointments where id = 'pending'")
    assert.ok(new Date(result.rows[0].confirmed_at).getTime() > first)

    await db.exec("insert into public.appointments (id, status, confirmed_at) values ('follow-up', 'confirmed', '2000-01-01'), ('new-pending', 'pending', '2000-01-01')")
    result = await db.query("select id, confirmed_at from public.appointments where id in ('follow-up', 'new-pending') order by id")
    assert.ok(new Date(result.rows[0].confirmed_at).getTime() > Date.parse('2020-01-01'))
    assert.equal(result.rows[1].confirmed_at, null)
  } finally {
    await db.close()
  }
})
