import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

type DirectoryClinic = {
  id: string
  user_id: string | null
  name: string
  address: string
  clinic_type?: string | null
  is_verified: boolean | null
  doctors: { id: string; name: string; specialization: string | null; is_available: boolean; doctor_unavailable_dates: { unavailable_date: string }[] }[] | null
}

function hidePendingClinicDetails<T extends { is_verified: boolean | null; user_id: string | null; doctors: unknown }>(clinic: T) {
  return clinic.is_verified === true ? clinic : { ...clinic, user_id: null, doctors: [] }
}

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !serviceRoleKey) {
    return NextResponse.json({ error: 'Clinic directory is not configured.' }, { status: 500 })
  }

  const supabase = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const loadClinics = async (columns: string) => {
    const clinics: DirectoryClinic[] = []
    while (true) {
      const { data, error, count } = await supabase
        .from('clinics')
        .select(columns, { count: 'exact' })
        .order('name')
        .order('id')
        .range(clinics.length, clinics.length + 999)
        .overrideTypes<DirectoryClinic[], { merge: false }>()

      if (error) return { data: null, error }
      if (!data || typeof count !== 'number' || (data.length === 0 && clinics.length < count)) {
        return { data: null, error: { code: 'DIRECTORY_INCOMPLETE', message: 'Clinic directory could not be loaded completely.' } }
      }
      clinics.push(...data)
      if (clinics.length >= count) return { data: clinics, error: null }
    }
  }

  const { data, error } = await loadClinics(
    'id, user_id, name, address, clinic_type, is_verified, doctors(id, name, specialization, is_available, doctor_unavailable_dates(unavailable_date))',
  )

  if (error && (
    (error.code === '42703' && error.message.includes('clinics.clinic_type')) ||
    (error.code === 'PGRST204' && error.message.includes("'clinic_type'") && error.message.includes("'clinics'"))
  )) {
    console.error('Clinic directory categories are unavailable. Apply the clinic types migration:', error.message)
    const { data: clinics, error: fallbackError } = await loadClinics(
      'id, user_id, name, address, is_verified, doctors(id, name, specialization, is_available, doctor_unavailable_dates(unavailable_date))',
    )
    if (fallbackError) {
      console.error('Clinic directory query failed:', fallbackError.message)
      return NextResponse.json({ error: 'Unable to load the clinic directory.' }, { status: 500 })
    }
    return NextResponse.json({
      clinics: clinics.map((clinic) => ({
        ...hidePendingClinicDetails(clinic),
        clinic_type: null,
      })),
      warning: 'Clinic categories are temporarily unavailable. Clinics are shown under Unclassified.',
    }, { status: 206 })
  }

  if (error) {
    console.error('Clinic directory query failed:', error.message)
    return NextResponse.json({ error: 'Unable to load the clinic directory.' }, { status: 500 })
  }

  return NextResponse.json({
    clinics: data.map(hidePendingClinicDetails),
  })
}