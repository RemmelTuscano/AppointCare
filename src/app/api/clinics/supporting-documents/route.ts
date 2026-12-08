import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

const bucket = 'clinic_supporting_documents'
const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'application/pdf']

async function owner() {
  const session = await createClient()
  if (!session) return { error: 'Authentication is not configured.', status: 500 } as const
  const { data: { user }, error: authError } = await session.auth.getUser()
  if (authError || !user) return { error: 'You must be signed in.', status: 401 } as const
  const admin = createAdminClient(user.id)
  if (!admin) return { error: 'Storage service is not configured.', status: 500 } as const
  const { data: clinic, error } = await admin.from('clinics').select('id').eq('user_id', user.id).maybeSingle()
  if (error) {
    console.error('Unable to verify clinic ownership:', error.message)
    return { error: 'Unable to verify clinic ownership.', status: 500 } as const
  }
  if (!clinic) return { error: 'No clinic profile found for this account.', status: 403 } as const
  return { admin, clinicId: clinic.id } as const
}

export async function GET() {
  const access = await owner()
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status })
  const { data, error } = await access.admin.from('clinic_supporting_documents')
    .select('id, description, document_path, status, created_at').eq('clinic_id', access.clinicId).order('created_at', { ascending: false })
  if (error) {
    console.error('Unable to load supporting documents:', error.message)
    return NextResponse.json({ error: 'Unable to load supporting documents.' }, { status: 500 })
  }
  const documents = await Promise.all((data || []).map(async (document) => {
    if (document.status !== 'ready') return { id: document.id, description: document.description, status: document.status, url: null }
    const { data: signed, error: signingError } = await access.admin.storage.from(bucket).createSignedUrl(document.document_path, 15 * 60)
    if (signingError || !signed) throw new Error(signingError?.message || 'Signed URL unavailable')
    return { id: document.id, description: document.description, status: document.status, url: signed.signedUrl }
  })).catch((error: unknown) => {
    console.error('Unable to sign supporting documents:', error)
    return null
  })
  if (!documents) return NextResponse.json({ error: 'Unable to access supporting documents.' }, { status: 500 })
  return NextResponse.json({ documents })
}

export async function POST(request: Request) {
  const access = await owner()
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status })
  const form = await request.formData()
  const file = form.get('document')
  const description = form.get('description')
  if (!(file instanceof File) || file.size === 0 || !allowedTypes.includes(file.type) || file.size > 5 * 1024 * 1024) {
    return NextResponse.json({ error: 'Upload a JPG, PNG, GIF or PDF no larger than 5 MB.' }, { status: 400 })
  }
  if (typeof description !== 'string' || description.trim().length < 1 || description.trim().length > 100) {
    return NextResponse.json({ error: 'Enter a document description of up to 100 characters.' }, { status: 400 })
  }
  const id = randomUUID()
  const extension = file.type === 'application/pdf' ? 'pdf' : file.type.split('/')[1]
  const path = `${access.clinicId}/${id}.${extension}`
  const { error: insertError } = await access.admin.from('clinic_supporting_documents').insert({
    id, clinic_id: access.clinicId, document_path: path, description: description.trim(), status: 'uploading',
  })
  if (insertError) {
    console.error('Unable to reserve supporting document:', insertError.message)
    return NextResponse.json({ error: insertError.code === 'P0001' ? 'Maximum of 10 supporting documents reached.' : 'Unable to start document upload.' }, { status: insertError.code === 'P0001' ? 400 : 500 })
  }
  const { error: uploadError } = await access.admin.storage.from(bucket).upload(path, file, { upsert: false })
  if (uploadError) {
    console.error('Supporting document upload failed:', uploadError.message)
    return NextResponse.json({ error: 'Upload failed or could not be confirmed. Remove the incomplete entry before retrying.' }, { status: 500 })
  }
  const { data: updated, error: updateError } = await access.admin.from('clinic_supporting_documents')
    .update({ status: 'ready' }).eq('id', id).eq('clinic_id', access.clinicId).eq('status', 'uploading').select('id').maybeSingle()
  if (updateError || !updated) {
    console.error('Unable to finalize supporting document:', updateError?.message || 'Document changed during upload')
    if (!updated && !updateError) {
      const { error: cleanupError } = await access.admin.storage.from(bucket).remove([path])
      if (cleanupError) console.error('Unable to clean up changed supporting document:', cleanupError.message)
    }
    return NextResponse.json({ error: 'Upload could not be finalized. Check the document list and remove any incomplete entry.' }, { status: 500 })
  }
  return NextResponse.json({ success: true })
}

export async function DELETE(request: Request) {
  const access = await owner()
  if ('error' in access) return NextResponse.json({ error: access.error }, { status: access.status })
  const body: unknown = await request.json().catch(() => null)
  const id = body && typeof body === 'object' && 'id' in body ? body.id : null
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: 'Invalid document.' }, { status: 400 })
  }
  const { data: document, error: updateError } = await access.admin.from('clinic_supporting_documents')
    .update({ status: 'deleting' }).eq('id', id).eq('clinic_id', access.clinicId).select('document_path').maybeSingle()
  if (updateError || !document) {
    if (updateError) console.error('Unable to prepare supporting document removal:', updateError.message)
    return NextResponse.json({ error: updateError ? 'Unable to remove document.' : 'Document not found.' }, { status: updateError ? 500 : 404 })
  }
  const { error: removalError } = await access.admin.storage.from(bucket).remove([document.document_path])
  if (removalError) {
    console.error('Unable to remove supporting document file:', removalError.message)
    return NextResponse.json({ error: 'Document removal failed. Retry from the document list.' }, { status: 500 })
  }
  const { data: removed, error: deleteError } = await access.admin.from('clinic_supporting_documents').delete()
    .eq('id', id).eq('clinic_id', access.clinicId).eq('status', 'deleting').select('id').maybeSingle()
  if (deleteError || !removed) {
    console.error('Unable to finish supporting document removal:', deleteError?.message || 'Document changed')
    return NextResponse.json({ error: 'Document removal could not be completed. Refresh and retry.' }, { status: 500 })
  }
  return NextResponse.json({ success: true })
}
