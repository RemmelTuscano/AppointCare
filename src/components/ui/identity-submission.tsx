'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'

export function IdentitySubmission({ status }: { status: string | null }) {
  const [file, setFile] = useState<File | null>(null)
  const [consent, setConsent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const router = useRouter()

  const submit = async () => {
    if (!file || !consent || loading) return
    setLoading(true)
    setMessage(null)
    try {
      const form = new FormData()
      form.append('document', file)
      form.append('consent', 'yes')
      const response = await fetch('/api/patient/identity', { method: 'POST', body: form })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Unable to submit your ID.')
      setFile(null)
      setConsent(false)
      setMessage(result.warning || 'Your ID was submitted for administrator review.')
      router.refresh()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to submit your ID.')
    } finally {
      setLoading(false)
    }
  }

  if (status === 'approved') return <p className="text-sm text-emerald-800">Your ID has been reviewed and approved.</p>
  if (status === 'deleting') return <p className="text-sm text-amber-800">Your account is being deleted.</p>

  return (
    <div className="space-y-3">
      {status === 'pending' && <p className="text-sm text-amber-800">Your ID is pending administrator review. Uploading another file replaces it.</p>}
      {status === 'rejected' && <p className="text-sm text-amber-800">Your ID needs review again. Please submit a current document.</p>}
      <label className="block space-y-1 text-sm font-medium">
        <span>ID document (JPG, PNG, GIF or PDF; maximum 4 MB)</span>
        <input type="file" accept="image/jpeg,image/png,image/gif,application/pdf" onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="block w-full text-sm" />
      </label>
      <label className="flex items-start gap-2 text-sm text-muted-foreground">
        <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
        <span>I consent to administrator review of my ID. The file is scheduled for deletion 90 days after review, or when I delete my account.</span>
      </label>
      <Button type="button" onClick={submit} disabled={!file || !consent || loading}>{loading ? 'Uploading...' : 'Submit ID for review'}</Button>
      {message && <p role="status" className="text-sm text-amber-800">{message}</p>}
    </div>
  )
}
