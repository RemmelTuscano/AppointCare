import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { IDENTITY_BUCKET, IDENTITY_RETENTION_MS, isIdentityDocumentPath } from '@/lib/identity-verification'

export async function POST(request: Request) {
  const secret = process.env.IDENTITY_CLEANUP_SECRET
  if (!secret || secret.length < 32) {
    console.error('IDENTITY_CLEANUP_SECRET must contain at least 32 characters.')
    return NextResponse.json({ error: 'Identity cleanup is not configured.' }, { status: 500 })
  }
  const expected = createHash('sha256').update(`Bearer ${secret}`).digest()
  const received = createHash('sha256').update(request.headers.get('authorization') || '').digest()
  if (!timingSafeEqual(expected, received)) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })

  const admin = createAdminClient()
  if (!admin) return NextResponse.json({ error: 'Identity cleanup is not configured.' }, { status: 500 })
  const bucket = admin.storage.from(IDENTITY_BUCKET)
  let removed = 0
  let failed = false
  let backlog = false

  const jobs = [
    { column: 'previous_document_path' as const, cutoff: null },
    { column: 'upload_path' as const, cutoff: new Date(Date.now() - 60 * 60 * 1000).toISOString() },
    { column: 'document_path' as const, cutoff: new Date(Date.now() - IDENTITY_RETENTION_MS).toISOString() },
  ]
  for (const job of jobs) {
    let query = admin.from('user_identity_verifications')
      .select('user_id, document_path, previous_document_path, upload_path')
      .not(job.column, 'is', null).limit(101)
    if (job.column === 'upload_path') query = query.lte('upload_reserved_at', job.cutoff!).order('upload_reserved_at')
    if (job.column === 'document_path') query = query.lte('reviewed_at', job.cutoff!).order('reviewed_at')
    const { data: records, error } = await query
    if (error || !records) {
      console.error('Identity cleanup lookup failed:', error?.message)
      failed = true
      continue
    }
    if (records.length > 100) backlog = true
    for (const record of records.slice(0, 100)) {
      const path = record[job.column]
      if (typeof path !== 'string' || !isIdentityDocumentPath(path, record.user_id)) {
        console.error('Identity cleanup encountered an invalid document path.')
        failed = true
        continue
      }
      const { error: removalError } = await bucket.remove([path])
      if (removalError) {
        console.error('Identity document cleanup failed:', removalError.message)
        failed = true
        continue
      }
      const values = job.column === 'upload_path'
        ? { upload_path: null, upload_reserved_at: null }
        : { [job.column]: null }
      const { error: updateError } = await admin.from('user_identity_verifications')
        .update(values).eq('user_id', record.user_id).eq(job.column, path)
      if (updateError) {
        console.error('Identity cleanup tracking failed:', updateError.message)
        failed = true
        continue
      }
      if (job.column === 'upload_path') {
        const { error: emptyError } = await admin.from('user_identity_verifications').delete()
          .eq('user_id', record.user_id).eq('status', 'pending').is('document_path', null).is('upload_path', null)
        if (emptyError) {
          console.error('Empty identity submission cleanup failed:', emptyError.message)
          failed = true
        }
      }
      removed++
    }
  }
  const { data: heartbeat, error: heartbeatError } = await admin.from('identity_cleanup_state')
    .update({ last_success_at: failed || backlog ? null : new Date().toISOString() }).eq('id', true).select('id').maybeSingle()
  if (heartbeatError || !heartbeat) {
    console.error('Identity cleanup health update failed:', heartbeatError?.message ?? 'Missing health record')
    failed = true
  }
  return NextResponse.json({ removed, backlog, error: failed ? 'Some documents could not be cleaned up.' : null }, { status: failed ? 500 : 200 })
}
