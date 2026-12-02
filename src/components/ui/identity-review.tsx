'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { reviewIdentity } from '@/app/(dashboard)/admin/users/identity-actions'

export function IdentityReview({ userId, documentPath }: { userId: string; documentPath: string }) {
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const router = useRouter()
  const review = async (decision: 'approved' | 'rejected') => {
    setLoading(true)
    setMessage(null)
    try {
      const result = await reviewIdentity(userId, documentPath, decision)
      if (result.error) setMessage(result.error)
      else {
        setMessage(decision === 'approved' ? 'ID review approved.' : 'ID needs resubmission.')
        router.refresh()
      }
    } catch {
      setMessage('Unable to save the decision. Refresh and try again.')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Review the original ID and independently verify it before making a decision. OCR alone is not verification.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={loading} onClick={() => review('approved')}>Approve ID</Button>
        <Button type="button" variant="outline" disabled={loading} onClick={() => review('rejected')}>Request resubmission</Button>
      </div>
      {message && <p role="status" className="text-sm text-amber-800">{message}</p>}
    </div>
  )
}
