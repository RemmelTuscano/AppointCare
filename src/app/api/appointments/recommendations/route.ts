import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isSessionStart } from '@/lib/appointment-session'
import { clinicDateKey } from '@/lib/doctor-calendar'
import { recommendDoctors, RECOMMENDATION_DAYS, type RecommendationDoctor } from '@/lib/doctor-recommendations'
import { USER_ID } from '@/lib/identity-verification'

type DoctorRow = RecommendationDoctor & { doctor_unavailable_dates: { unavailable_date: string }[] | null }
type AppointmentRow = { id: string; scheduled_at: string }
type Page<T> = { data: T[] | null; error: { message: string } | null; count: number | null }

async function allPages<T>(load: (offset: number) => PromiseLike<Page<T>>): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    const { data, error, count } = await load(rows.length)
    if (error || !data || count === null || (data.length === 0 && rows.length < count)) {
      throw new Error(error?.message || 'Incomplete recommendation data')
    }
    rows.push(...data)
    if (rows.length >= count) return rows
  }
}

export async function POST(request: Request) {
  const session = await createClient()
  if (!session) return NextResponse.json({ error: 'Authentication is not configured.' }, { status: 500 })
  const { data: { user }, error: authError } = await session.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 })

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || !('preferredAt' in body) || typeof body.preferredAt !== 'string') {
    return NextResponse.json({ error: 'Select a valid appointment session.' }, { status: 400 })
  }
  const preferred = new Date(body.preferredAt)
  if (!isSessionStart(preferred) || preferred.getTime() <= Date.now()) {
    return NextResponse.json({ error: 'Choose a future appointment session.' }, { status: 400 })
  }
  const admin = createAdminClient()
  if (!admin) return NextResponse.json({ error: 'Recommendations are not configured.' }, { status: 500 })

  const appointmentId = 'appointmentId' in body ? body.appointmentId : undefined
  let clinicId: string
  let doctorId: string | null
  let service: string | null
  if (appointmentId !== undefined) {
    if (typeof appointmentId !== 'string' || !USER_ID.test(appointmentId)) return NextResponse.json({ error: 'Invalid appointment.' }, { status: 400 })
    const { data: clinic, error: clinicError } = await admin.from('clinics').select('id').eq('user_id', user.id).maybeSingle()
    if (clinicError) {
      console.error('Unable to verify recommendation clinic:', clinicError.message)
      return NextResponse.json({ error: 'Could not verify clinic access.' }, { status: 500 })
    }
    if (!clinic) return NextResponse.json({ error: 'Only the owning clinic can request appointment alternatives.' }, { status: 403 })
    const { data: appointment, error: appointmentError } = await admin.from('appointments')
      .select('id, doctor_id, service, status, cancellation_request_status').eq('id', appointmentId).eq('clinic_id', clinic.id).maybeSingle()
      .overrideTypes<{ id: string; doctor_id: string | null; service: string | null; status: string; cancellation_request_status: string | null }>()
    if (appointmentError) {
      console.error('Unable to load appointment for recommendations:', appointmentError.message)
      return NextResponse.json({ error: 'Could not load the appointment.' }, { status: 500 })
    }
    if (!appointment) return NextResponse.json({ error: 'Appointment not found.' }, { status: 404 })
    if (!['pending', 'confirmed', 'completed'].includes(appointment.status) || appointment.cancellation_request_status === 'pending') {
      return NextResponse.json({ error: 'This appointment is not eligible for reassignment.' }, { status: 409 })
    }
    clinicId = clinic.id
    doctorId = appointment.doctor_id
    service = appointment.service
  } else {
    if (!('clinicId' in body) || typeof body.clinicId !== 'string' || !USER_ID.test(body.clinicId) ||
      !('doctorId' in body) || typeof body.doctorId !== 'string' || !USER_ID.test(body.doctorId) ||
      !('service' in body) || typeof body.service !== 'string' || body.service.length === 0 || body.service.length > 200) {
      return NextResponse.json({ error: 'Clinic, doctor and service are required.' }, { status: 400 })
    }
    const [{ data: profile, error: profileError }, { data: clinic, error: clinicError }] = await Promise.all([
      admin.from('profiles').select('role').eq('id', user.id).maybeSingle(),
      admin.from('clinics').select('id, is_verified').eq('id', body.clinicId).maybeSingle(),
    ])
    if (profileError || clinicError) {
      console.error('Unable to verify recommendation access:', profileError?.message || clinicError?.message)
      return NextResponse.json({ error: 'Could not verify recommendation access.' }, { status: 500 })
    }
    if (profile?.role !== 'patient') return NextResponse.json({ error: 'Only users can request booking alternatives.' }, { status: 403 })
    if (!clinic || clinic.is_verified !== true) return NextResponse.json({ error: 'This clinic is not available for booking.' }, { status: 404 })
    clinicId = clinic.id
    doctorId = body.doctorId
    service = body.service
  }
  if (!doctorId) return NextResponse.json({ recommendations: [], reason: 'The original doctor has no recorded specialization to match.' }, { headers: { 'Cache-Control': 'private, no-store' } })

  const firstDate = clinicDateKey(preferred)
  const start = new Date(`${firstDate}T00:00:00+08:00`)
  const end = new Date(start.getTime() + RECOMMENDATION_DAYS * 86400000)
  const endDate = clinicDateKey(end)
  try {
    const [doctors, appointments] = await Promise.all([
      allPages<DoctorRow>((offset) => admin.from('doctors')
        .select('id, name, specialization, is_available, doctor_unavailable_dates(unavailable_date)', { count: 'exact' })
        .eq('clinic_id', clinicId).gte('doctor_unavailable_dates.unavailable_date', firstDate).lt('doctor_unavailable_dates.unavailable_date', endDate)
        .order('id').range(offset, offset + 999).overrideTypes<DoctorRow[], { merge: false }>()),
      allPages<AppointmentRow>((offset) => admin.from('appointments')
        .select('id, scheduled_at', { count: 'exact' }).eq('clinic_id', clinicId).in('status', ['pending', 'confirmed'])
        .gte('scheduled_at', start.toISOString()).lt('scheduled_at', end.toISOString())
        .order('scheduled_at').order('id').range(offset, offset + 999).overrideTypes<AppointmentRow[], { merge: false }>()),
    ])
    if (!doctors.some((doctor) => doctor.id === doctorId)) {
      return NextResponse.json({ error: 'The original doctor is no longer available at this clinic.' }, { status: 409 })
    }
    const unavailableDates = doctors.flatMap((doctor) =>
      (doctor.doctor_unavailable_dates || []).map((date) => ({ doctor_id: doctor.id, unavailable_date: date.unavailable_date })))
    const recommendations = recommendDoctors({
      doctors, unavailableDates, appointments, originalDoctorId: doctorId, preferredAt: preferred.toISOString(),
      service, excludeAppointmentId: typeof appointmentId === 'string' ? appointmentId : undefined, now: new Date(),
    })
    return NextResponse.json({ recommendations }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Unable to load recommendation availability:', error)
    return NextResponse.json({ error: 'Could not check current availability. Please try again.' }, { status: 503 })
  }
}
