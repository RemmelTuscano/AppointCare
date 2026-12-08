import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const pageSize = 10

async function authenticate() {
  const session = await createClient()
  if (!session) return { error: 'Authentication is not configured.', status: 500 } as const
  const { data: { user }, error } = await session.auth.getUser()
  if (error || !user) return { error: 'Please sign in to view clinic ratings.', status: 401 } as const
  const admin = createAdminClient(user.id)
  if (!admin) return { error: 'Database service is not configured.', status: 500 } as const
  return { user, admin } as const
}

export async function GET(request: Request) {
  const auth = await authenticate()
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })
  const params = new URL(request.url).searchParams
  const clinicId = params.get('clinicId')
  const pageText = params.get('page') || '1'
  if (!clinicId || !uuid.test(clinicId) || !/^[1-9]\d*$/.test(pageText)) {
    return NextResponse.json({ error: 'Invalid clinic or page.' }, { status: 400 })
  }
  const page = Number(pageText)
  if (!Number.isSafeInteger(page) || page > 100000) return NextResponse.json({ error: 'Invalid page.' }, { status: 400 })
  const { admin, user } = auth
  const [clinic, summary, ratings, own, completed, profile] = await Promise.all([
    admin.from('clinics').select('id').eq('id', clinicId).maybeSingle(),
    admin.rpc('clinic_rating_summary', { target_clinic: clinicId }).single(),
    admin.from('clinic_ratings').select('stars, review, updated_at').eq('clinic_id', clinicId)
      .order('updated_at', { ascending: false }).order('patient_id').range((page - 1) * pageSize, page * pageSize - 1),
    admin.from('clinic_ratings').select('stars, review').eq('clinic_id', clinicId).eq('patient_id', user.id).maybeSingle(),
    admin.from('appointments').select('id').eq('clinic_id', clinicId).eq('patient_id', user.id).eq('status', 'completed').limit(1),
    admin.from('profiles').select('role').eq('id', user.id).maybeSingle(),
  ])
  const failed = [clinic, summary, ratings, own, completed, profile].find((result) => result.error)
  if (failed?.error) {
    console.error('Unable to load clinic ratings:', failed.error.message)
    return NextResponse.json({ error: 'Could not load clinic ratings. Please try again.' }, { status: 500 })
  }
  if (!clinic.data) return NextResponse.json({ error: 'Clinic not found.' }, { status: 404 })
  if (!summary.data || !ratings.data || !completed.data) {
    console.error('Clinic ratings returned an incomplete response.')
    return NextResponse.json({ error: 'Could not load clinic ratings. Please try again.' }, { status: 500 })
  }
  return NextResponse.json({
    summary: summary.data,
    ratings: ratings.data,
    own: own.data,
    eligible: profile.data?.role === 'patient' && completed.data.length > 0,
    page,
    pageSize,
  }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(request: Request) {
  const auth = await authenticate()
  if ('error' in auth) return NextResponse.json({ error: auth.error }, { status: auth.status })
  let body: { clinicId?: unknown; stars?: unknown; review?: unknown }
  try {
    body = await request.json()
    if (!body || typeof body !== 'object') throw new Error('Invalid request')
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }
  if (typeof body.clinicId !== 'string' || !uuid.test(body.clinicId) ||
      typeof body.stars !== 'number' || !Number.isInteger(body.stars) || body.stars < 1 || body.stars > 5 ||
      (body.review != null && typeof body.review !== 'string') ||
      (typeof body.review === 'string' && body.review.trim().length > 1000)) {
    return NextResponse.json({ error: 'Choose 1–5 stars and a review of at most 1,000 characters.' }, { status: 400 })
  }
  const { error } = await auth.admin.from('clinic_ratings').upsert({
    clinic_id: body.clinicId,
    patient_id: auth.user.id,
    stars: body.stars,
    review: typeof body.review === 'string' ? body.review.trim() || null : null,
  }, { onConflict: 'clinic_id,patient_id' })
  if (error) {
    if (error.code === 'P0001' && error.message.includes('completed appointment')) {
      return NextResponse.json({ error: 'Only patients with a completed appointment at this clinic can rate it.' }, { status: 403 })
    }
    console.error('Unable to save clinic rating:', error.message)
    return NextResponse.json({ error: 'Could not save your rating. Please try again.' }, { status: 500 })
  }
  return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'private, no-store' } })
}
