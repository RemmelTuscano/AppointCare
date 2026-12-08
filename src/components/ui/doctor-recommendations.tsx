'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatAppointmentSession } from '@/lib/appointment-session'
import { formatDoctorName } from '@/lib/doctor-name'
import type { DoctorRecommendation } from '@/lib/doctor-recommendations'

type RecommendationContext =
  | { kind: 'booking'; clinicId: string; doctorId: string; service: string }
  | { kind: 'appointment'; appointmentId: string }

export function DoctorRecommendations({ context, preferredAt, onChoose }: {
  context: RecommendationContext
  preferredAt: string
  onChoose: (recommendation: DoctorRecommendation, signal: AbortSignal) => Promise<void>
}) {
  const [recommendations, setRecommendations] = useState<DoctorRecommendation[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)

  useEffect(() => () => pending.current?.abort(), [])

  const loadRecommendations = async (signal: AbortSignal): Promise<DoctorRecommendation[]> => {
    const request = context.kind === 'booking'
      ? { clinicId: context.clinicId, doctorId: context.doctorId, service: context.service, preferredAt }
      : { appointmentId: context.appointmentId, preferredAt }
    const response = await fetch('/api/appointments/recommendations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal,
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Could not load recommendations.')
    if (!Array.isArray(data.recommendations)) throw new Error('The recommendation response was incomplete.')
    return data.recommendations
  }

  const search = async () => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError(null)
    setRecommendations(null)
    try {
      const current = await loadRecommendations(controller.signal)
      if (!controller.signal.aborted) setRecommendations(current)
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Could not load recommendations.')
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const choose = async (recommendation: DoctorRecommendation) => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError(null)
    try {
      const current = await loadRecommendations(controller.signal)
      if (controller.signal.aborted) return
      setRecommendations(current)
      if (!current.some((item) => item.doctorId === recommendation.doctorId && item.scheduledAt === recommendation.scheduledAt &&
        item.specialization === recommendation.specialization)) {
        throw new Error('Availability or doctor details changed. Review the refreshed alternatives.')
      }
      await onChoose(recommendation, controller.signal)
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Could not select the recommendation.')
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <section className="space-y-3 rounded-lg border border-sky-200 bg-sky-50 p-4" aria-label="Alternative doctor recommendations">
    <div>
      <h3 className="font-semibold text-sky-950">Find alternatives</h3>
      <p className="mt-1 text-sm text-sky-900">This rules-based tool finds matching specializations at this clinic within the next 14 days. Suggestions are not medical judgment or a reservation; availability may change.</p>
    </div>
    <Button type="button" variant="outline" disabled={busy} onClick={() => void search()}>{busy ? 'Checking...' : recommendations ? 'Refresh alternatives' : 'Find alternatives'}</Button>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {recommendations && (recommendations.length === 0
      ? <p role="status" className="text-sm text-sky-900">No matching available alternatives were found. Try another session or contact the clinic.</p>
      : <ul className="space-y-2">{recommendations.map((item) => <li key={`${item.doctorId}-${item.scheduledAt}`} className="flex flex-col gap-2 rounded-md border border-sky-100 bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-sm"><p className="font-semibold text-slate-950">{formatDoctorName(item.doctorName, 'Doctor')}</p><p className="text-slate-600">{item.specialization} · {formatAppointmentSession(item.scheduledAt)}</p></div>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void choose(item)}>Select</Button>
      </li>)}</ul>)}
  </section>
}
