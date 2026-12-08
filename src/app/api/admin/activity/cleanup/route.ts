import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

async function cleanup(request: Request) {
  const secrets = [process.env.CRON_SECRET, process.env.AUDIT_CLEANUP_SECRET]
    .filter((secret): secret is string => !!secret && secret.length >= 32)
  if (!secrets.length) {
    console.error('Audit cleanup requires a cron secret of at least 32 characters.')
    return NextResponse.json({ error: 'Audit cleanup is not configured.' }, { status: 500 })
  }
  const received = createHash('sha256').update(request.headers.get('authorization') || '').digest()
  const authorized = secrets.reduce((valid, secret) => {
    const expected = createHash('sha256').update(`Bearer ${secret}`).digest()
    return timingSafeEqual(expected, received) || valid
  }, false)
  if (!authorized) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
  const admin = createAdminClient()
  if (!admin) return NextResponse.json({ error: 'Database service is not configured.' }, { status: 500 })
  const { data, error } = await admin.rpc('cleanup_expired_activity')
  if (error || typeof data !== 'number') {
    console.error('Audit cleanup failed:', error?.message || 'Invalid cleanup result.')
    return NextResponse.json({ error: 'Could not clean up expired audit records.' }, { status: 500 })
  }
  return NextResponse.json({ removed: data, backlog: data === 5000 }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function GET(request: Request) {
  return cleanup(request)
}

export async function POST(request: Request) {
  return cleanup(request)
}
