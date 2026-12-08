import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { maskEmail, maskPhone } from '@/lib/privacy-masking'
import { NextResponse } from 'next/server'

type AppointmentWithPatient = Record<string, unknown> & {
  patient: { id: string; full_name: string | null; email: string | null; phone: string | null } | null
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const clinicId = searchParams.get('clinicId')

  if (!clinicId) {
    return NextResponse.json({ error: 'clinicId query parameter is required' }, { status: 400 })
  }

  const sessionClient = await createClient()
  if (!sessionClient) {
    return NextResponse.json({ error: 'Authentication is not configured.' }, { status: 500 })
  }

  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 })
  }

  const admin = createAdminClient()
  if (!admin) {
    return NextResponse.json({ error: 'Database service is not configured.' }, { status: 500 })
  }

  const { data: clinic, error: clinicError } = await admin
    .from('clinics')
    .select('id')
    .eq('user_id', user.id)
    .maybeSingle()

  if (clinicError) {
    console.error('Failed to verify clinic ownership:', clinicError.message)
    return NextResponse.json({ error: 'Could not verify clinic access.' }, { status: 500 })
  }
  if (!clinic || clinic.id !== clinicId) {
    return NextResponse.json({ error: 'You cannot access this clinic.' }, { status: 403 })
  }

  const { data, error } = await admin
    .from('appointments')
    .select('id, patient_id, clinic_id, doctor_id, status, scheduled_at, created_at, confirmed_at, follow_up_of, service, notes, cancellation_request_status, cancellation_request_reason, follow_up_reminders(scheduled_at, status, email_status, sms_status), patient:profiles(id, full_name, email, phone), doctor:doctors(id, name, specialization, is_available), clinic:clinics(id, name, address)')
    .eq('clinic_id', clinic.id)
    .order('scheduled_at', { ascending: false })
    .overrideTypes<AppointmentWithPatient[], { merge: false }>()

  if (error) {
    console.error('Failed to fetch clinic appointments:', error.message)
    return NextResponse.json({ error: 'Failed to fetch clinic appointments.' }, { status: 500 })
  }

  const appointments = (data || []).map((appointment) => ({
    ...appointment,
    patient: appointment.patient ? {
      ...appointment.patient,
      email: appointment.patient.email ? maskEmail(appointment.patient.email) : null,
      phone: appointment.patient.phone ? maskPhone(appointment.patient.phone) : null,
    } : null,
  }))

  return NextResponse.json({ appointments }, { headers: { 'Cache-Control': 'private, no-store' } })
}
