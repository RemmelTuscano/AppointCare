import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !serviceRoleKey) {
    return NextResponse.json({ error: 'Clinic directory is not configured.' }, { status: 500 })
  }

  const supabase = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const { data, error } = await supabase
    .from('clinics')
    .select('id, user_id, name, address, clinic_type, doctors(id, name, specialization, is_available, doctor_unavailable_dates(unavailable_date))')
    .eq('is_verified', true)
    .order('name')

  if (error && (
    (error.code === '42703' && error.message.includes('clinics.clinic_type')) ||
    (error.code === 'PGRST204' && error.message.includes("'clinic_type'") && error.message.includes("'clinics'"))
  )) {
    console.error('Clinic directory categories are unavailable. Apply the clinic types migration:', error.message)
    const { data: clinics, error: fallbackError } = await supabase
      .from('clinics')
      .select('id, user_id, name, address, doctors(id, name, specialization, is_available, doctor_unavailable_dates(unavailable_date))')
      .eq('is_verified', true)
      .order('name')
    if (fallbackError) {
      console.error('Clinic directory query failed:', fallbackError.message)
      return NextResponse.json({ error: 'Unable to load the clinic directory.' }, { status: 500 })
    }
    return NextResponse.json({
      clinics: clinics.map((clinic) => ({ ...clinic, clinic_type: null })),
      warning: 'Clinic categories are temporarily unavailable. Clinics are shown under Unclassified.',
    }, { status: 206 })
  }

  if (error) {
    console.error('Clinic directory query failed:', error.message)
    return NextResponse.json({ error: 'Unable to load the clinic directory.' }, { status: 500 })
  }

  return NextResponse.json({ clinics: data })
}