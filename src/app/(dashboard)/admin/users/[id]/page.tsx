import Link from 'next/link'
import { ArrowLeft, Mail, ShieldCheck, UserRound } from 'lucide-react'
import { notFound } from 'next/navigation'
import { requireAdminClient } from '@/lib/supabase/admin-access'
import { maskEmail, maskPhone } from '@/lib/privacy-masking'
import { accountRoleLabel } from '@/lib/account-role-label'
import { IDENTITY_BUCKET, identityDocumentUrlLifetime, isIdentityDocumentPath } from '@/lib/identity-verification'
import { DocumentOcr } from '@/components/ui/document-ocr'
import { IdentityReview } from '@/components/ui/identity-review'

export default async function AdminUserProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const admin = await requireAdminClient()
  if (!admin) notFound()
  const { data: profile } = await admin.from('profiles').select('id, full_name, email, role, phone, address').eq('id', id).single()
  if (!profile) notFound()

  const { data: identity, error: identityError } = profile.role === 'patient'
    ? await admin.from('user_identity_verifications').select('status, document_path, reviewed_at').eq('user_id', id).maybeSingle()
    : { data: null, error: null }
  if (identityError) console.error('Unable to load identity review:', identityError.message)
  const path = identity?.document_path
  const lifetime = identityDocumentUrlLifetime(identity?.reviewed_at ?? null)
  const expired = lifetime === 0
  const validPath = typeof path === 'string' && isIdentityDocumentPath(path, id)
  const { data: signed, error: signedError } = validPath && !expired
    ? await admin.storage.from(IDENTITY_BUCKET).createSignedUrl(path, lifetime)
    : { data: null, error: null }
  if (signedError) console.error('Unable to access identity document:', signedError.message)

  return (
    <div className="mx-auto max-w-3xl space-y-7 pb-10">
      <Link href="/admin/users" className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-700 hover:text-emerald-900"><ArrowLeft className="h-4 w-4" /> Back to users</Link>
      <div><p className="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">Access control</p><h1 className="mt-2 text-3xl font-bold tracking-tight text-emerald-950">View user profile</h1><p className="mt-2 text-gray-600">Review account and contact information for support.</p></div>
      <section className="border border-emerald-100 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-4 border-b border-emerald-100 pb-5"><span className="grid h-12 w-12 place-items-center rounded-full bg-emerald-100 text-emerald-700">{profile.role === 'admin' ? <ShieldCheck className="h-6 w-6" /> : <UserRound className="h-6 w-6" />}</span><div><h2 className="font-semibold text-emerald-950">{profile.full_name || 'Unnamed user'}</h2><p className="mt-1 flex items-center gap-1 text-sm text-gray-500"><Mail className="h-3.5 w-3.5" />{maskEmail(profile.email) || 'Not provided'}</p></div><span className="ml-auto rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold capitalize text-gray-700">{accountRoleLabel(profile.role)}</span></div>
        <div className="mt-6 grid gap-5 sm:grid-cols-2"><Field label="Full name" value={profile.full_name || 'Not provided'} /><Field label="Phone number" value={maskPhone(profile.phone) || 'Not provided'} /><Field label="Address" value={profile.address || 'Not provided'} /></div>
      </section>
      {profile.role === 'patient' && <section className="space-y-4 border border-emerald-100 bg-white p-6 shadow-sm">
        <h2 className="font-semibold text-emerald-950">Identity review</h2>
        {identityError ? <p role="alert" className="text-sm text-red-700">Identity verification is unavailable.</p> : !identity
          ? <p className="text-sm text-gray-600">No ID has been submitted.</p>
          : <p className="text-sm text-gray-600">Review status: {identity.status}</p>}
        {signed?.signedUrl && validPath && path && <>
          <a href={signed.signedUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-emerald-700 underline">Open ID document</a>
          <DocumentOcr url={signed.signedUrl} isPdf={path.endsWith('.pdf')} />
          {identity?.status === 'pending' && <IdentityReview userId={id} documentPath={path} />}
        </>}
        {identity?.document_path && !signed?.signedUrl && <p className="text-sm text-amber-800">{expired ? 'The retention period has expired; this document is no longer available for review.' : 'The document could not be accessed. Refresh or contact support.'}</p>}
      </section>}
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return <div className="space-y-2 text-sm font-medium text-emerald-950"><span>{label}</span><p className="flex min-h-10 items-center rounded-md border border-emerald-100 bg-emerald-50/30 px-3 py-2 font-normal text-gray-700">{value}</p></div>
}