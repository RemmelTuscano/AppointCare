import { createClient as createSupabaseClient, isAuthRetryableFetchError } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function POST(request: Request) {
  const sessionClient = await createClient()
  if (!sessionClient) return NextResponse.json({ error: 'Authentication is not configured.' }, { status: 500 })
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 })
  if (!user.email || !user.email_confirmed_at) {
    return NextResponse.json({ error: 'A confirmed account email is required to change your password.' }, { status: 400 })
  }

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || !('action' in body)) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key || !/^https?:\/\//.test(url)) return NextResponse.json({ error: 'Authentication is not configured.' }, { status: 500 })

  const recovery = createSupabaseClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  if (body.action === 'send') {
    try {
      const { error } = await recovery.auth.resetPasswordForEmail(user.email)
      if (error) {
        if (isAuthRetryableFetchError(error) || (error.status != null && error.status >= 500)) {
          console.error('Password verification email provider failed:', { code: error.code, status: error.status })
          return NextResponse.json({ error: 'The email service could not send the verification PIN. Please try again later or contact support.' }, { status: 503 })
        }
        return NextResponse.json({ error: error.message }, { status: error.status === 429 ? 429 : 400 })
      }
      return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'private, no-store' } })
    } catch (error) {
      console.error('Could not send password verification email:', error)
      return NextResponse.json({ error: 'Could not send the verification email. Please try again.' }, { status: 503 })
    }
  }

  if (body.action !== 'update' || !('pin' in body) || typeof body.pin !== 'string' || !/^[0-9]{6}$/.test(body.pin) ||
      !('password' in body) || typeof body.password !== 'string' || body.password.length < 8) {
    return NextResponse.json({ error: 'Enter the six-digit PIN and a password of at least 8 characters.' }, { status: 400 })
  }

  try {
    const { data, error } = await recovery.auth.verifyOtp({ email: user.email, token: body.pin, type: 'recovery' })
    if (error && (isAuthRetryableFetchError(error) || error.status === 429 || (error.status != null && error.status >= 500))) {
      return NextResponse.json({ code: 'PIN_USED', error: 'Could not verify the PIN. Request a new PIN and try again.' }, { status: error.status === 429 ? 429 : 503 })
    }
    if (error || !data.session?.access_token || data.session.user.id !== user.id) {
      return NextResponse.json({ error: 'The PIN is invalid or expired. Check it or request a new PIN.' }, { status: 400 })
    }
  } catch (error) {
    console.error('Could not verify password change PIN:', error)
    return NextResponse.json({ code: 'PIN_USED', error: 'Could not verify the PIN. Request a new PIN and try again.' }, { status: 503 })
  }

  const changedAt = new Date().toISOString()
  try {
    const { data, error } = await recovery.auth.updateUser({ password: body.password, data: { password_changed_at: changedAt } })
    if ((error && (isAuthRetryableFetchError(error) || (error.status != null && error.status >= 500))) || (!error && data.user?.id !== user.id)) {
      return NextResponse.json({ code: 'PIN_USED', error: 'We could not confirm whether your password changed. Try signing in before requesting a new PIN.' }, { status: 503 })
    }
    if (error) {
      return NextResponse.json({ code: 'PIN_USED', error: `The PIN was used, but the password was not changed: ${error.message} Request a new PIN to try again.` }, { status: 400 })
    }
    return NextResponse.json({ success: true, changedAt }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Could not confirm password update:', error)
    return NextResponse.json({ code: 'PIN_USED', error: 'We could not confirm whether your password changed. Try signing in before requesting a new PIN.' }, { status: 503 })
  }
}
