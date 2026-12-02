import { NextResponse } from 'next/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { getServicesBySpecialization } from '@/lib/services'
import { clinicDateKey } from '@/lib/doctor-calendar'
import { isSessionStart } from '@/lib/appointment-session'

export async function POST(request: Request) {
  try {
    const sessionClient = await createClient()
    if (!sessionClient) return NextResponse.json({ error: 'Authentication is not configured.' }, { status: 500 })

    const { data: { user } } = await sessionClient.auth.getUser()
    if (!user) return NextResponse.json({ error: 'You must be signed in to book an appointment.' }, { status: 401 })

    const { clinicId, doctorId, scheduledAt, notes, service } = await request.json()
    if (!clinicId || !doctorId || typeof scheduledAt !== 'string') {
      return NextResponse.json({ error: 'Clinic, doctor, and appointment session are required.' }, { status: 400 })
    }
    if (typeof service !== 'string' || !service.trim()) {
      return NextResponse.json({ error: 'Please select a service.' }, { status: 400 })
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !serviceRoleKey) return NextResponse.json({ error: 'Database service is not configured.' }, { status: 500 })

    const admin = createSupabaseClient(url, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } })
    const { data: clinic, error: clinicError } = await admin.from('clinics').select('id, is_verified').eq('id', clinicId).maybeSingle()
    if (clinicError) {
      console.error('Unable to check clinic verification:', clinicError.message)
      return NextResponse.json({ error: 'Unable to check clinic availability. Please try again.' }, { status: 500 })
    }
    if (!clinic || clinic.is_verified !== true) {
      console.warn('Appointment booking conflict: clinic unavailable', { clinicId })
      return NextResponse.json({ code: 'CLINIC_UNAVAILABLE', error: 'This clinic is not available for booking. Please return to the clinic list and choose a verified clinic.' }, { status: 409 })
    }

    const { data: doctor, error: doctorError } = await admin.from('doctors').select('id, name, specialization, is_available').eq('id', doctorId).eq('clinic_id', clinicId).single()
    if (doctorError || !doctor || !doctor.is_available) {
      console.warn('Appointment booking conflict: doctor unavailable', { clinicId, doctorId })
      return NextResponse.json({ code: 'DOCTOR_UNAVAILABLE', error: 'This doctor is no longer available. Please choose another available doctor.' }, { status: 409 })
    }
    const selectedService = service.trim()
    if (!getServicesBySpecialization(doctor.specialization).includes(selectedService)) {
      return NextResponse.json({ error: 'Please select a service offered by this doctor.' }, { status: 400 })
    }

    const appointmentDate = new Date(scheduledAt)
    if (!isSessionStart(appointmentDate)) return NextResponse.json({ error: 'Please select a valid appointment session.' }, { status: 400 })
    if (appointmentDate.getTime() <= Date.now()) return NextResponse.json({ error: 'This session has already started. Please choose another session.' }, { status: 400 })

    const { data: unavailableDate, error: calendarError } = await admin.from('doctor_unavailable_dates')
      .select('doctor_id').eq('doctor_id', doctorId).eq('unavailable_date', clinicDateKey(appointmentDate)).maybeSingle()
    if (calendarError) {
      console.error('Unable to check doctor calendar:', calendarError)
      return NextResponse.json({ error: 'Unable to check doctor availability.' }, { status: 500 })
    }
    if (unavailableDate) return NextResponse.json({ code: 'DOCTOR_DATE_UNAVAILABLE', error: 'This doctor is unavailable on the selected date. Please choose another date.' }, { status: 409 })

    const { data: appointment, error: bookingError } = await admin
      .from('appointments')
      .insert({ patient_id: user.id, clinic_id: clinicId, doctor_id: doctorId, scheduled_at: appointmentDate.toISOString(), service: selectedService, notes: typeof notes === 'string' ? notes.trim() || null : null, status: 'pending' })
      .select('*')
      .single()

    if (bookingError || !appointment) {
      if (bookingError?.code === 'P0001' && bookingError.message.includes('Clinic is not verified for booking')) {
        return NextResponse.json({ code: 'CLINIC_UNAVAILABLE', error: 'This clinic is not available for booking. Please choose a verified clinic.' }, { status: 409 })
      }
      if (bookingError?.code === 'P0001' && bookingError.message.includes('Doctor is unavailable on the selected date')) {
        return NextResponse.json({ code: 'DOCTOR_DATE_UNAVAILABLE', error: 'This doctor is unavailable on the selected date. Please choose another date.' }, { status: 409 })
      }
      if (bookingError?.code === 'P0001' && bookingError.message.includes('Appointment session is full')) {
        return NextResponse.json({ code: 'SESSION_FULL', error: 'This clinic is fully booked for the selected session. Please choose another session or date.' }, { status: 409 })
      }
      if (bookingError?.code === 'P0001' && bookingError.message.includes('Appointment session has started')) {
        return NextResponse.json({ error: 'This session has already started. Please choose another session.' }, { status: 409 })
      }
      console.error('Appointment booking failed:', bookingError)
      return NextResponse.json({ error: 'Unable to create appointment. Please try again.' }, { status: 500 })
    }
    return NextResponse.json({ appointment, doctor })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create appointment.' }, { status: 500 })
  }
}
