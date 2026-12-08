'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { USER_ID, isIdentityDocumentPath } from '@/lib/identity-verification'

export async function reviewIdentity(userId: string, documentPath: string, decision: 'approved' | 'rejected') {
  if (typeof userId !== 'string' || typeof documentPath !== 'string' || !USER_ID.test(userId) || !isIdentityDocumentPath(documentPath, userId) || (decision !== 'approved' && decision !== 'rejected')) {
    return { error: 'Invalid review request.' }
  }
  const session = await createClient()
  if (!session) return { error: 'Authentication is not configured.' }
  const { data: { user }, error: authError } = await session.auth.getUser()
  if (authError || !user || user.app_metadata.role !== 'admin') return { error: 'Only administrators can review IDs.' }
  const admin = createAdminClient(user.id)
  if (!admin) return { error: 'Identity verification is not configured.' }

  const [{ data: profile, error: profileError }, { data: account, error: accountError }] = await Promise.all([
    admin.from('profiles').select('role').eq('id', userId).maybeSingle(),
    admin.auth.admin.getUserById(userId),
  ])
  if (profileError || accountError || !account.user || profile?.role !== 'patient') {
    return { error: 'The user account could not be verified.' }
  }
  if (decision === 'approved' && !account.user.email_confirmed_at) {
    return { error: 'The user must verify their email before their ID can be approved.' }
  }

  const { data, error } = await admin.from('user_identity_verifications')
    .update({ status: decision, reviewed_at: new Date().toISOString(), reviewed_by: user.id })
    .eq('user_id', userId).eq('status', 'pending').eq('document_path', documentPath)
    .select('user_id').maybeSingle()
  if (error) {
    console.error('Identity review failed:', error.message)
    return { error: 'Unable to save the decision.' }
  }
  if (!data) return { error: 'The ID or its status changed. Refresh and review it again.' }
  revalidatePath(`/admin/users/${userId}`)
  revalidatePath('/admin/users')
  revalidatePath('/patient/account')
  return { success: true }
}
