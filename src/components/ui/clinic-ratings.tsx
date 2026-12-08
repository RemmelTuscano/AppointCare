'use client'

import { useEffect, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Star } from 'lucide-react'
import { Button } from '@/components/ui/button'

type Rating = { stars: number; review: string | null; updated_at: string }
type RatingsResponse = {
  summary: { rating_count: number; average_rating: number | null }
  ratings: Rating[]
  own: { stars: number; review: string | null } | null
  eligible: boolean
  page: number
  pageSize: number
}

export function ClinicRatings({ clinicId, clinicName }: { clinicId: string; clinicName: string }) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<RatingsResponse | null>(null)
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [stars, setStars] = useState('')
  const [review, setReview] = useState('')
  const initialized = useRef(false)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const load = async () => {
      try {
        const response = await fetch(`/api/clinics/ratings?clinicId=${encodeURIComponent(clinicId)}&page=${page}`, { signal: controller.signal })
        const payload = await response.json()
        if (!response.ok) throw new Error(payload.error || 'Could not load clinic ratings.')
        if (!controller.signal.aborted) {
          setData(payload)
          if (!initialized.current) {
            setStars(payload.own ? String(payload.own.stars) : '')
            setReview(payload.own?.review || '')
            initialized.current = true
          }
          setError(null)
        }
      } catch (caught) {
        if (!controller.signal.aborted) {
          console.error('Could not load clinic ratings:', caught)
          setData(null)
          setError(caught instanceof Error ? caught.message : 'Could not load clinic ratings.')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [open, clinicId, page, revision])

  const save = async () => {
    setSaving(true)
    setError(null)
    setMessage(null)
    try {
      const response = await fetch('/api/clinics/ratings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clinicId, stars: Number(stars), review }),
      })
      const payload = await response.json()
      if (!response.ok) throw new Error(payload.error || 'Could not save your rating.')
      setMessage('Your rating was saved.')
      setLoading(true)
      setPage(1)
      setRevision((value) => value + 1)
    } catch (caught) {
      console.error('Could not save clinic rating:', caught)
      setError(caught instanceof Error ? caught.message : 'Could not save your rating.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => {
      setOpen(next)
      if (next) {
        initialized.current = false
        setData(null)
        setError(null)
        setMessage(null)
        setLoading(true)
        setPage(1)
      }
    }}>
      <Dialog.Trigger className="inline-flex items-center justify-center gap-2 rounded-md border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        <Star aria-hidden="true" className="size-4" /> View ratings
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Popup className="fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border bg-background p-6 shadow-lg">
          <Dialog.Title className="text-lg font-semibold">Ratings for {clinicName}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">Ratings and reviews are visible to signed-in users without reviewer names.</Dialog.Description>
          <div className="min-h-0 space-y-4 overflow-y-auto">
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            {message && <p role="status" className="text-sm text-emerald-700">{message}</p>}
            {error && !data && !loading && <Button type="button" variant="outline" onClick={() => { setLoading(true); setRevision((value) => value + 1) }}>Try again</Button>}
            {loading ? <p className="text-sm text-muted-foreground">Loading ratings...</p> : data && (
              <>
                <p className="font-semibold">
                  {data.summary.rating_count ? `${Number(data.summary.average_rating).toFixed(1)} / 5 · ${data.summary.rating_count} rating${data.summary.rating_count === 1 ? '' : 's'}` : 'No ratings yet'}
                </p>
                {data.eligible ? (
                  <form className="space-y-3 rounded-md border p-4" onSubmit={(event) => { event.preventDefault(); void save() }}>
                    <h3 className="font-semibold">{data.own ? 'Edit your rating' : 'Rate this clinic'}</h3>
                    <label className="block text-sm" htmlFor={`rating-${clinicId}`}>Stars</label>
                    <select id={`rating-${clinicId}`} required value={stars} onChange={(event) => setStars(event.target.value)} className="w-full rounded-md border border-input bg-background p-2">
                      <option value="">Select a rating</option>
                      {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value} {value === 1 ? 'star' : 'stars'}</option>)}
                    </select>
                    <label className="block text-sm" htmlFor={`review-${clinicId}`}>Review (optional)</label>
                    <p className="text-xs text-muted-foreground">Your review is visible to signed-in users. Do not include names, health details, or other sensitive information.</p>
                    <textarea id={`review-${clinicId}`} maxLength={1000} value={review} onChange={(event) => setReview(event.target.value)} className="min-h-24 w-full rounded-md border border-input bg-background p-2" />
                    <Button type="submit" disabled={saving || !stars}>{saving ? 'Saving...' : 'Save rating'}</Button>
                  </form>
                ) : <p className="text-sm text-muted-foreground">Only patients with a completed appointment at this clinic can leave a rating.</p>}
                <h3 className="font-semibold">Recent ratings</h3>
                {data.ratings.length === 0 ? <p className="text-sm text-muted-foreground">No ratings on this page.</p> : (
                  <ul className="space-y-2">
                    {data.ratings.map((rating, index) => (
                      <li key={`${rating.updated_at}-${index}`} className="rounded-md border p-3 text-sm">
                        <p className="font-semibold">{rating.stars} / 5 stars</p>
                        {rating.review && <p className="mt-1 whitespace-pre-wrap break-words">{rating.review}</p>}
                      </li>
                    ))}
                  </ul>
                )}
                <nav aria-label="Rating pages" className="flex items-center gap-3">
                  <Button type="button" variant="outline" disabled={page === 1} onClick={() => { setLoading(true); setPage((value) => value - 1) }}>Previous</Button>
                  <span className="text-sm">Page {page}</span>
                  <Button type="button" variant="outline" disabled={page * data.pageSize >= data.summary.rating_count} onClick={() => { setLoading(true); setPage((value) => value + 1) }}>Next</Button>
                </nav>
              </>
            )}
          </div>
          <Dialog.Close className="self-end rounded-md border border-input px-4 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">Close</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
