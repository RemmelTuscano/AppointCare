import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { IDENTITY_BUCKET, IDENTITY_MAX_BYTES, identityDocumentType, isIdentityDocumentPath } from '@/lib/identity-verification'

export const maxDuration = 60

export async function POST(request: Request) {
  const session = await createClient()
  if (!session) return NextResponse.json({ error: 'Authentication is not configured.' }, { status: 500 })
  const { data: { user }, error: authError } = await session.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 })

  const { data: profile, error: profileError } = await session.from('profiles').select('role').eq('id', user.id).single()
  if (profileError) return NextResponse.json({ error: 'Unable to check your account.' }, { status: 500 })
  if (profile?.role !== 'patient') return NextResponse.json({ error: 'Only user accounts can submit an ID.' }, { status: 403 })

  const admin = createAdminClient(user.id)
  if (!admin) return NextResponse.json({ error: 'Identity verification is not configured.' }, { status: 500 })
  const { data: cleanupState, error: cleanupError } = await admin.from('identity_cleanup_state')
    .select('last_success_at').eq('id', true).maybeSingle()
  const lastCleanup = cleanupState?.last_success_at ? new Date(cleanupState.last_success_at).getTime() : NaN
  const cleanupAge = Date.now() - lastCleanup
  if (!process.env.IDENTITY_CLEANUP_SECRET || process.env.IDENTITY_CLEANUP_SECRET.length < 32 ||
      cleanupError || !Number.isFinite(cleanupAge) || cleanupAge < -60000 || cleanupAge > 15 * 60 * 1000) {
    console.error('Identity uploads are unavailable because retention cleanup is not healthy.')
    return NextResponse.json({ error: 'Identity verification is temporarily unavailable. Please try again later.' }, { status: 503 })
  }
  const form = await request.formData()
  const file = form.get('document')
  if (form.get('consent') !== 'yes') return NextResponse.json({ error: 'Please consent to ID review and retention.' }, { status: 400 })
  if (!(file instanceof File) || file.size === 0 || file.size > IDENTITY_MAX_BYTES) {
    return NextResponse.json({ error: 'Select a nonempty ID image or PDF no larger than 4 MB.' }, { status: 400 })
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const kind = identityDocumentType(bytes)
  if (!kind || file.type !== kind.type) {
    return NextResponse.json({ error: 'Upload a valid JPG, PNG, GIF, or PDF.' }, { status: 400 })
  }

  const { data: existing, error: lookupError } = await admin.from('user_identity_verifications')
    .select('status, document_path, previous_document_path, upload_path').eq('user_id', user.id).maybeSingle()
  if (lookupError) {
    console.error('Identity status lookup failed:', lookupError.message)
    return NextResponse.json({ error: 'Unable to check your verification status.' }, { status: 500 })
  }
  if (existing?.status === 'approved' || existing?.status === 'deleting') {
    return NextResponse.json({ error: 'An ID cannot be submitted for this account right now.' }, { status: 409 })
  }
  if (existing?.previous_document_path || existing?.upload_path) {
    return NextResponse.json({ error: 'A previous document operation is still being completed. Please try again later.' }, { status: 409 })
  }
  if (existing?.document_path && !isIdentityDocumentPath(existing.document_path, user.id)) {
    console.error('Invalid stored identity document path.')
    return NextResponse.json({ error: 'Unable to replace the existing document. Contact support.' }, { status: 500 })
  }

  const path = `${user.id}/${randomUUID()}.${kind.extension}`
  const bucket = admin.storage.from(IDENTITY_BUCKET)
  const reservation = { upload_path: path, upload_reserved_at: new Date().toISOString() }
  let reserved
  if (existing) {
    let update = admin.from('user_identity_verifications').update(reservation)
      .eq('user_id', user.id).eq('status', existing.status)
    update = existing.document_path ? update.eq('document_path', existing.document_path) : update.is('document_path', null)
    reserved = await update.is('previous_document_path', null).is('upload_path', null).select('user_id').maybeSingle()
  } else {
    reserved = await admin.from('user_identity_verifications')
      .insert({ user_id: user.id, status: 'pending', ...reservation }).select('user_id').maybeSingle()
  }
  if (reserved.error || !reserved.data) {
    if (reserved.error) console.error('Identity upload reservation failed:', reserved.error.message)
    return NextResponse.json({ error: 'Your verification status changed. Refresh and try again.' }, { status: reserved.error ? 500 : 409 })
  }

  const discardUpload = async () => {
    const { error: cleanupError } = await bucket.remove([path])
    if (cleanupError) {
      console.error('Identity upload cleanup failed:', cleanupError.message)
      return false
    }
    const { error: clearError } = await admin.from('user_identity_verifications')
      .update({ upload_path: null, upload_reserved_at: null }).eq('user_id', user.id).eq('upload_path', path)
    if (clearError) console.error('Identity upload tracking cleanup failed:', clearError.message)
    if (!clearError && !existing) {
      const { error: emptyError } = await admin.from('user_identity_verifications').delete()
        .eq('user_id', user.id).eq('status', 'pending').is('document_path', null).is('upload_path', null)
      if (emptyError) {
        console.error('Empty identity submission cleanup failed:', emptyError.message)
        return false
      }
    }
    return !clearError
  }

  const { error: uploadError } = await bucket.upload(path, bytes, { contentType: kind.type, cacheControl: '0', upsert: false })
  if (uploadError) {
    console.error('Identity document upload failed:', uploadError.message)
    const cleaned = await discardUpload()
    return NextResponse.json({ error: cleaned ? 'Unable to upload your ID. Please try again.' : 'Upload cleanup is pending. Please contact support.' }, { status: 500 })
  }

  const saved = await admin.from('user_identity_verifications').update({
    status: 'pending', document_path: path, previous_document_path: existing?.document_path ?? null,
    submitted_at: new Date().toISOString(), reviewed_at: null, reviewed_by: null,
    upload_path: null, upload_reserved_at: null,
  }).eq('user_id', user.id).eq('status', existing?.status ?? 'pending').eq('upload_path', path)
    .select('user_id').maybeSingle()
  if (saved.error || !saved.data) {
    const cleaned = await discardUpload()
    if (saved.error) console.error('Identity submission failed:', saved.error.message)
    return NextResponse.json({ error: cleaned ? 'Your verification status changed. Refresh and try again.' : 'Submission cleanup is pending. Please contact support.' }, { status: saved.error ? 500 : 409 })
  }

  if (existing?.document_path) {
    const { error: removalError } = await bucket.remove([existing.document_path])
    if (removalError) {
      console.error('Previous identity document cleanup failed:', removalError.message)
      return NextResponse.json({ warning: 'Your ID was submitted, but the previous document could not yet be removed.' })
    }
    const { error: clearError } = await admin.from('user_identity_verifications').update({ previous_document_path: null })
      .eq('user_id', user.id).eq('document_path', path).eq('previous_document_path', existing.document_path)
    if (clearError) {
      console.error('Previous identity document tracking update failed:', clearError.message)
      return NextResponse.json({ warning: 'Your ID was submitted, but document cleanup tracking needs attention.' })
    }
  }
  return NextResponse.json({ success: true })
}
