import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { clinicDateKey } from '@/lib/doctor-calendar'
import { isSessionStart } from '@/lib/appointment-session'
import { getServicesBySpecialization } from '@/lib/services'
import { dispatchAutomatedNotifications, storeInAppNotifications, type DispatchResult } from '@/lib/notifications'
import { recordActivity } from '@/lib/activity'

type OriginalAppointment = {
  id: string
  patient_id: string
  clinic_id: string
  status: string
  service: string | null
  patient: { full_name: string | null; email: string | null; phone: string | null } | null
  clinic: { user_id: string; name: string; address: string } | null
}

export async function POST(request: Request) {
  const sessionClient = await createClient()
  if (!sessionClient) return NextResponse.json({ error: 'Authentication is not configured.' }, { status: 500 })
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 })

  let body: { appointmentId?: unknown; newScheduledAt?: unknown; newDoctorId?: unknown; reason?: unknown }
  try {
    body = await request.json()
    if (!body || typeof body !== 'object') throw new Error('Invalid request')
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }
  if (typeof body.appointmentId !== 'string' || typeof body.newScheduledAt !== 'string' ||
      typeof body.newDoctorId !== 'string' || !body.newDoctorId ||
      (body.reason != null && typeof body.reason !== 'string')) {
    return NextResponse.json({ error: 'Appointment, doctor and session are required.' }, { status: 400 })
  }
  const scheduledAt = new Date(body.newScheduledAt)
  if (!isSessionStart(scheduledAt) || scheduledAt.getTime() <= Date.now()) {
    return NextResponse.json({ error: 'Please select a future appointment session.' }, { status: 400 })
  }

  const admin = createAdminClient(user.id)
  if (!admin) return NextResponse.json({ error: 'Database service is not configured.' }, { status: 500 })
  const { data: clinic, error: clinicError } = await admin.from('clinics').select('id').eq('user_id', user.id).maybeSingle()
  if (clinicError) {
    console.error('Unable to verify follow-up clinic:', clinicError.message)
    return NextResponse.json({ error: 'Could not verify clinic access.' }, { status: 500 })
  }
  if (!clinic) return NextResponse.json({ error: 'Only clinic owners can schedule follow-ups.' }, { status: 403 })

  const { data: original, error: originalError } = await admin.from('appointments')
    .select('id, patient_id, clinic_id, status, service, patient:profiles(full_name, email, phone), clinic:clinics(user_id, name, address)')
    .eq('id', body.appointmentId).eq('clinic_id', clinic.id).maybeSingle()
    .overrideTypes<OriginalAppointment, { merge: false }>()
  if (originalError) {
    console.error('Unable to load original appointment:', originalError.message)
    return NextResponse.json({ error: 'Could not load the original appointment.' }, { status: 500 })
  }
  if (!original) return NextResponse.json({ error: 'Appointment not found.' }, { status: 404 })
  if (original.status !== 'completed') return NextResponse.json({ error: 'Only completed appointments can have follow-ups.' }, { status: 409 })

  const { data: doctor, error: doctorError } = await admin.from('doctors')
    .select('id, name, specialization, is_available').eq('id', body.newDoctorId).eq('clinic_id', clinic.id).maybeSingle()
  if (doctorError) {
    console.error('Unable to verify follow-up doctor:', doctorError.message)
    return NextResponse.json({ error: 'Could not verify the doctor.' }, { status: 500 })
  }
  if (!doctor?.is_available) return NextResponse.json({ error: 'Doctor is unavailable at this clinic.' }, { status: 409 })
  if (original.service && !getServicesBySpecialization(doctor.specialization).includes(original.service)) {
    return NextResponse.json({ error: 'This doctor does not offer the original service. Choose another doctor.' }, { status: 409 })
  }
  const { data: blocked, error: calendarError } = await admin.from('doctor_unavailable_dates')
    .select('doctor_id').eq('doctor_id', doctor.id).eq('unavailable_date', clinicDateKey(scheduledAt)).maybeSingle()
  if (calendarError) {
    console.error('Unable to check follow-up calendar:', calendarError.message)
    return NextResponse.json({ error: 'Could not check doctor availability.' }, { status: 500 })
  }
  if (blocked) return NextResponse.json({ error: 'Doctor is unavailable on the selected date.' }, { status: 409 })

  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  const { data: appointment, error: insertError } = await admin.from('appointments').insert({
    patient_id: original.patient_id, clinic_id: clinic.id, doctor_id: doctor.id,
    scheduled_at: scheduledAt.toISOString(), status: 'confirmed', service: original.service,
    notes: reason || null, follow_up_of: original.id,
  }).select('id, patient_id, clinic_id, doctor_id, scheduled_at, status, service, notes, follow_up_of').single()
  if (insertError || !appointment) {
    if (insertError && ['PGRST204', '42703'].includes(insertError.code) &&
        insertError.message.includes('follow_up_of') && insertError.message.includes('appointments')) {
      console.error('Follow-up database schema is missing or stale. Apply the follow-up migration and reload the schema cache:', insertError.message)
      return NextResponse.json({ error: 'Follow-up scheduling is temporarily unavailable. Please contact your administrator to update the database.' }, { status: 503 })
    }
    if (insertError?.code === 'P0001') {
      if (insertError.message.includes('Doctor is unavailable on the selected date')) return NextResponse.json({ error: 'Doctor is unavailable on the selected date.' }, { status: 409 })
      if (insertError.message.includes('Appointment session is full')) return NextResponse.json({ error: 'This clinic session is fully booked.' }, { status: 409 })
      if (insertError.message.includes('Appointment session has started')) return NextResponse.json({ error: 'This session has already started.' }, { status: 409 })
      if (insertError.message.includes('Follow-up requires a completed appointment')) return NextResponse.json({ error: 'The original appointment is no longer eligible for follow-up.' }, { status: 409 })
    }
    console.error('Unable to create follow-up:', insertError?.message)
    return NextResponse.json({ error: 'Could not create the follow-up appointment.' }, { status: 500 })
  }

  try {
    await recordActivity({
      actorId: user.id, action: 'appointment_follow_up_scheduled', entityType: 'appointment', entityId: appointment.id,
      summary: 'A follow-up appointment was scheduled',
      metadata: { originalAppointmentId: original.id, scheduledAt: appointment.scheduled_at },
    })
  } catch (error) {
    console.error('Follow-up created, but activity logging failed:', error)
  }

  let notifications: DispatchResult | null = null
  let notificationError: string | null = null
  try {
    notifications = await dispatchAutomatedNotifications({
      type: 'follow_up', appointmentId: appointment.id, patientUserId: original.patient_id,
      patientName: original.patient?.full_name, patientEmail: original.patient?.email, patientPhone: original.patient?.phone,
      clinicUserId: original.clinic?.user_id, clinicName: original.clinic?.name, clinicAddress: original.clinic?.address,
      doctorName: doctor.name, doctorSpecialization: doctor.specialization, scheduledAt: appointment.scheduled_at,
      reason: reason || undefined,
    })
    await storeInAppNotifications(admin, appointment.id, 'follow_up', notifications)
  } catch (error) {
    console.error('Follow-up created, but notifications failed:', error)
    notificationError = 'The follow-up was created, but notifications could not be completed.'
  }
  return NextResponse.json({ success: true, appointment, notifications, notificationError })
}
