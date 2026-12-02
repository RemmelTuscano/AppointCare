import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { IDENTITY_BUCKET, isIdentityDocumentPath } from '@/lib/identity-verification'

export async function DELETE() {
  const supabase = await createClient()
  if (!supabase) return NextResponse.json({ error: 'Service unavailable' }, { status: 503 })

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (profile?.role !== 'patient') return NextResponse.json({ error: 'Only user accounts can be deleted here' }, { status: 403 })

  const admin = createAdminClient()
  if (!admin) return NextResponse.json({ error: 'Account deletion is not configured' }, { status: 500 })

  const markDeleting = () => admin.from('user_identity_verifications').update({ status: 'deleting' })
    .eq('user_id', user.id).select('document_path, previous_document_path, upload_path').maybeSingle()
  let marker = await markDeleting()
  if (!marker.error && !marker.data) {
    const inserted = await admin.from('user_identity_verifications')
      .insert({ user_id: user.id, status: 'deleting' }).select('document_path, previous_document_path, upload_path').maybeSingle()
    marker = inserted.error?.code === '23505' ? await markDeleting() : inserted
  }
  if (marker.error || !marker.data) {
    console.error('Unable to secure identity documents for account deletion:', marker.error?.message)
    return NextResponse.json({ error: 'Could not prepare account deletion. Please try again.' }, { status: 500 })
  }
  if (marker.data.upload_path) {
    return NextResponse.json({ error: 'An ID upload is still finishing. Please try account deletion again shortly.' }, { status: 409 })
  }
  const documents = [marker.data.document_path, marker.data.previous_document_path].filter((path): path is string => typeof path === 'string')
  if (documents.some((path) => !isIdentityDocumentPath(path, user.id))) {
    console.error('Invalid identity document path during account deletion.')
    return NextResponse.json({ error: 'Unable to remove identity documents. Contact support.' }, { status: 500 })
  }
  if (documents.length) {
    const { error: removalError } = await admin.storage.from(IDENTITY_BUCKET).remove(documents)
    if (removalError) {
      console.error('Identity document removal failed during account deletion:', removalError.message)
      return NextResponse.json({ error: 'Could not remove identity documents. Please try again.' }, { status: 500 })
    }
  }

  const { error } = await admin.auth.admin.deleteUser(user.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  await supabase.auth.signOut()
  return NextResponse.json({ success: true })
}
