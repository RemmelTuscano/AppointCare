'use client'

import { useEffect, useId, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

type Count = { name: string; count: number }
type ClinicCount = Count & { id: string; address: string | null }
type PopularityData = { total: number; missingServices: number; services: Count[]; clinics: ClinicCount[] }

function BarChart({ items, empty }: { items: (Count & { id?: string; address?: string | null })[]; empty: string }) {
  const max = items[0]?.count || 0
  const visible = items.slice(0, 10)
  if (!visible.length) return <p className="text-sm text-muted-foreground">{empty}</p>

  return (
    <>
      <ol className="space-y-4">
        {visible.map((item) => (
          <li key={item.id ?? item.name}>
            <div className="flex items-start justify-between gap-3 text-sm">
              <span className="min-w-0 break-words font-medium text-foreground">
                {item.name}
                {item.address && <span className="block text-xs font-normal text-muted-foreground">{item.address}</span>}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{item.count.toLocaleString()}</span>
            </div>
            <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${item.count / max * 100}%` }} />
            </div>
          </li>
        ))}
      </ol>
      {items.length > visible.length && <p className="mt-4 text-xs text-muted-foreground">Showing the top 10 of {items.length} categories.</p>}
    </>
  )
}

export function PopularityCharts({ scope }: { scope: 'clinic' | 'admin' }) {
  const [period, setPeriod] = useState('all')
  const [data, setData] = useState<PopularityData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const filterId = useId()

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const response = await fetch(`/api/dashboard/popularity?scope=${scope}&period=${period}`, { signal: controller.signal })
        const payload: PopularityData & { error?: string } = await response.json()
        if (!response.ok) throw new Error(payload.error || 'Could not load appointment statistics.')
        if (!controller.signal.aborted) setData(payload)
      } catch (caught) {
        if (controller.signal.aborted) return
        console.error('Unable to load appointment statistics:', caught)
        setError(caught instanceof Error ? caught.message : 'Could not load appointment statistics.')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [scope, period, reload])

  return (
    <section aria-labelledby={`${filterId}-heading`} className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id={`${filterId}-heading`} className="font-heading text-xl font-medium text-foreground">Appointment insights</h2>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">Counts include all appointment statuses, including cancelled. Filtered by request date.</p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={filterId} className="text-sm text-muted-foreground">Period</label>
          <select id={filterId} value={period} onChange={(event) => setPeriod(event.target.value)} className="rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground">
            <option value="all">All time</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="365">Last 365 days</option>
          </select>
        </div>
      </div>
      {loading ? <p role="status" className="text-sm text-muted-foreground">Loading appointment insights...</p> : error ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-card p-4 text-sm">
          <p>{error}</p>
          <Button variant="outline" className="mt-3" onClick={() => setReload((value) => value + 1)}>Try again</Button>
        </div>
      ) : data && (
        <div className={`grid gap-4 ${scope === 'admin' ? 'lg:grid-cols-2' : ''}`}>
          {scope === 'admin' && (
            <Card>
              <CardHeader><CardTitle className="font-heading text-lg">Most selected clinics</CardTitle><p className="text-sm text-muted-foreground">Appointment requests by clinic, not confirmed visits.</p></CardHeader>
              <CardContent><BarChart items={data.clinics} empty="No appointments in this period." /></CardContent>
            </Card>
          )}
          <Card>
            <CardHeader><CardTitle className="font-heading text-lg">Most selected services</CardTitle><p className="text-sm text-muted-foreground">{scope === 'clinic' ? 'Appointment requests at your clinic.' : 'Appointment requests across all clinics.'}</p></CardHeader>
            <CardContent>
              <BarChart items={data.services} empty="No services recorded in this period." />
              {data.missingServices > 0 && <p className="mt-4 text-xs text-muted-foreground">{data.missingServices.toLocaleString()} appointment{data.missingServices === 1 ? '' : 's'} without a recorded service excluded.</p>}
            </CardContent>
          </Card>
        </div>
      )}
    </section>
  )
}
