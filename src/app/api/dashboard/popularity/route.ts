import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

type AppointmentRow = {
  id: string
  clinic_id: string | null
  service: string | null
  clinic: { name: string | null; address: string | null } | null
}

const periods = { all: 0, '30': 30, '90': 90, '365': 365 } as const
type Period = keyof typeof periods

function isPeriod(value: string): value is Period {
  return Object.prototype.hasOwnProperty.call(periods, value)
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const scope = searchParams.get('scope')
  const period = searchParams.get('period') || 'all'
  if ((scope !== 'admin' && scope !== 'clinic') || !isPeriod(period)) {
    return NextResponse.json({ error: 'Invalid dashboard filter.' }, { status: 400 })
  }

  const sessionClient = await createClient()
  if (!sessionClient) return NextResponse.json({ error: 'Authentication is not configured.' }, { status: 500 })
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 })
  if (scope === 'admin' && user.app_metadata.role !== 'admin') {
    return NextResponse.json({ error: 'Only administrators can view platform statistics.' }, { status: 403 })
  }

  const admin = createAdminClient()
  if (!admin) return NextResponse.json({ error: 'Database service is not configured.' }, { status: 500 })
  let clinicId: string | null = null
  if (scope === 'clinic') {
    const { data: clinic, error } = await admin.from('clinics').select('id').eq('user_id', user.id).maybeSingle()
    if (error) {
      console.error('Unable to verify dashboard clinic:', error.message)
      return NextResponse.json({ error: 'Could not verify clinic access.' }, { status: 500 })
    }
    if (!clinic) return NextResponse.json({ error: 'Only clinic owners can view clinic statistics.' }, { status: 403 })
    clinicId = clinic.id
  }

  const days = periods[period]
  const now = Date.now()
  const since = days ? new Date(now - days * 24 * 60 * 60 * 1000).toISOString() : null
  const services = new Map<string, number>()
  const clinics = new Map<string, { name: string; address: string | null; count: number }>()
  let missingServices = 0
  let total = 0
  let cursor: string | null = null

  while (true) {
    let query = admin.from('appointments')
      .select('id, clinic_id, service, clinic:clinics(name, address)')
      .order('id', { ascending: true })
      .limit(500)
    if (clinicId) query = query.eq('clinic_id', clinicId)
    if (since) query = query.gte('created_at', since).lte('created_at', new Date(now).toISOString())
    if (cursor) query = query.gt('id', cursor)
    const { data, error } = await query.overrideTypes<AppointmentRow[], { merge: false }>()
    if (error || !data) {
      console.error('Unable to load dashboard statistics:', error?.message)
      return NextResponse.json({ error: 'Could not load appointment statistics.' }, { status: 500 })
    }
    if (data.length === 0) break
    for (const appointment of data) {
      total++
      const service = appointment.service?.trim()
      if (service) services.set(service, (services.get(service) || 0) + 1)
      else missingServices++
      if (scope === 'admin') {
        const key = appointment.clinic_id || ''
        const existing = clinics.get(key)
        if (existing) existing.count++
        else clinics.set(key, { name: appointment.clinic?.name || 'Unknown clinic', address: appointment.clinic?.address || null, count: 1 })
      }
    }
    cursor = data[data.length - 1].id
  }

  const serviceCounts = [...services].map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const clinicCounts = [...clinics].map(([id, value]) => ({ id, ...value }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return NextResponse.json({ total, missingServices, services: serviceCounts, clinics: clinicCounts }, {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
