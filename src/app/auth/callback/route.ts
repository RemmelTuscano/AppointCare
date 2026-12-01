import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const requestUrl = new URL(request.url)
  const { searchParams } = requestUrl
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
  const protocol = request.headers.get('x-forwarded-proto') ?? requestUrl.protocol.replace(':', '')
  const origin = host ? `${protocol}://${host}` : requestUrl.origin
  const code = searchParams.get('code')
  const authError = searchParams.get('error')
  const authErrorCode = searchParams.get('error_code')
  const requestedRole = searchParams.get('role') === 'clinic' ? 'clinic' : 'patient'
  const fallbackDashboard = '/patient/dashboard'

  if (authError) {
    const message = authErrorCode === 'otp_expired'
      ? 'This confirmation link has expired or was already used. Please request a new confirmation email.'
      : searchParams.has('role')
        ? 'Google sign-in could not be completed. Please try again.'
        : 'We could not confirm your account. Please request a new confirmation email and try again.'
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(message)}`)
  }

  if (code) {
    const supabase = await createClient()
    if (!supabase) {
      return NextResponse.redirect(`${origin}/login?error=auth_failed`)
    }

    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (error) {
      const message = searchParams.has('role')
        ? 'Google sign-in could not be completed. Please try again.'
        : 'This confirmation link is invalid or has expired. Please request a new confirmation email.'
      return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(message)}`)
    }

    {
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        const { data: profile, error: profileLookupError } = await supabase
          .from('profiles')
          .select('role')
          .eq('id', user.id)
          .maybeSingle()

        if (profileLookupError) {
          console.error('Could not load profile:', profileLookupError)
          return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent('We could not load your profile. Please try signing in again.')}`)
        }

        const userRole = profile?.role || user.user_metadata.role || requestedRole

        if (!profile) {
          const { error: profileError } = await supabase.from('profiles').upsert({
            id: user.id,
            role: userRole,
            email: user.email,
            full_name: user.user_metadata.full_name || user.email,
            address: user.user_metadata.address || null,
            phone: user.user_metadata.phone || null,
          })
          if (profileError) {
            console.error('Could not create profile:', profileError)
            return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent('We could not create your profile. Please try signing in again.')}`)
          }
        }

        if (userRole === 'clinic') {
          const { error: clinicError } = await supabase.from('clinics').upsert({
            user_id: user.id,
            name: user.user_metadata.full_name || user.email || 'New clinic',
            address: user.user_metadata.address || 'Address pending',
            phone: user.user_metadata.phone || null,
            email: user.email,
            clinic_type: user.user_metadata.clinic_type || null,
          }, { onConflict: 'user_id', ignoreDuplicates: true })
          if (clinicError) {
            console.error('Could not create clinic profile:', clinicError)
            return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent('We could not create your clinic profile. Please try signing in again.')}`)
          }
        }

        const redirectPath = userRole === 'clinic' || userRole === 'patient' ? `/${userRole}/dashboard` : fallbackDashboard
        return NextResponse.redirect(`${origin}${redirectPath}`)
      }
      return NextResponse.redirect(`${origin}${fallbackDashboard}`)
    }
  }

  const message = searchParams.has('role')
    ? 'Google sign-in could not be completed. Please try again.'
    : 'This confirmation link is invalid or has expired. Please request a new confirmation email.'
  return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(message)}`)
}