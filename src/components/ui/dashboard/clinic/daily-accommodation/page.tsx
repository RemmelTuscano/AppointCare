'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { CalendarDays, Hash, UserRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { APPOINTMENT_SESSIONS } from '@/lib/appointment-session'
import { groupAppointmentsByServiceAndDoctor, groupClinicDailyConfirmedAppointments, sortDailyAppointmentsByConfirmation } from '@/lib/clinic-appointment-filters'
import { formatDoctorName } from '@/lib/doctor-name'
import { formatScheduleId } from '@/lib/schedule-id'
import { createClient } from '@/lib/supabase/client'

type DailyAppointment = {
  id: string
  status: string
  scheduled_at: string
  confirmed_at: string | null
  service: string | null
  patient: { full_name: string | null } | null
  doctor: { id: string; name: string | null } | null
}

export default function DailyAccommodation() {
  const [appointments, setAppointments] = useState<DailyAppointment[]>([])
  const [today, setToday] = useState<Date | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const supabase = createClient()
    let active = true
    let controller: AbortController | null = null
    let clinicId: string | null = null

    const load = async () => {
      controller?.abort()
      const request = new AbortController()
      controller = request
      try {
        if (!supabase) throw new Error('Database service is not configured.')
        if (!clinicId) {
          const { data: { user }, error: authError } = await supabase.auth.getUser()
          if (authError || !user) throw new Error('Your session has expired. Please sign in again.')
          const { data: clinic, error: clinicError } = await supabase
            .from('clinics').select('id').eq('user_id', user.id).maybeSingle()
          if (clinicError) throw new Error('Could not load your clinic profile. Please try again.')
          if (!clinic) throw new Error('No clinic profile is linked to this account.')
          clinicId = clinic.id
        }

        if (!clinicId) throw new Error('Could not load your clinic profile. Please try again.')
        const response = await fetch(`/api/clinic/appointments?clinicId=${encodeURIComponent(clinicId)}`, { signal: request.signal })
        const payload = await response.json()
        if (!response.ok) throw new Error(payload.error || 'Could not load today’s appointments.')
        if (!Array.isArray(payload.appointments)) throw new Error('The appointment list could not be read. Please try again.')
        if (!active || request.signal.aborted) return
        setAppointments(payload.appointments)
        setToday(new Date())
        setError(null)
      } catch (caught) {
        if (!active || request.signal.aborted) return
        console.error('Could not load daily accommodation:', caught)
        setError(caught instanceof Error ? caught.message : 'Could not load today’s appointments.')
      } finally {
        if (active && !request.signal.aborted) setLoading(false)
      }
    }

    const initial = window.setTimeout(() => { void load() }, 0)
    const interval = window.setInterval(() => { void load() }, 60_000)
    return () => {
      active = false
      controller?.abort()
      window.clearTimeout(initial)
      window.clearInterval(interval)
    }
  }, [reload])

  const groups = today ? groupClinicDailyConfirmedAppointments(appointments, today) : null
  const dateLabel = today
    ? new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'Asia/Manila' }).format(today)
    : ''

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-emerald-700">Clinic workspace</p>
          <h1 className="mt-1 text-2xl font-bold text-emerald-950 sm:text-3xl">Daily Accommodation</h1>
          <p className="mt-2 text-sm text-muted-foreground">Today’s confirmed appointments in Philippine time, grouped by service and doctor. Groups with newer approvals appear first, as do newer approvals within each group. The list refreshes every minute.</p>
          {dateLabel && <p className="mt-2 flex items-center gap-2 text-sm font-medium text-emerald-800"><CalendarDays className="size-4" />{dateLabel}</p>}
        </div>
        <Button asChild variant="outline"><Link href="/clinic/appointments">Manage appointments</Link></Button>
      </header>

      {loading ? <p className="py-8 text-center text-sm text-muted-foreground">Loading appointments...</p> : error ? (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p>{error}</p>
          <Button type="button" variant="outline" className="mt-3" onClick={() => { setLoading(true); setReload((value) => value + 1) }}>Try again</Button>
        </div>
      ) : groups && (
        <div className="grid gap-4 lg:grid-cols-2">
          {APPOINTMENT_SESSIONS.map((session) => (
            <Card key={session.value}>
              <CardHeader>
                <CardTitle>{session.label}</CardTitle>
                <p className="text-sm text-muted-foreground">{groups[session.value].length} confirmed appointment{groups[session.value].length === 1 ? '' : 's'}</p>
              </CardHeader>
              <CardContent className="space-y-3">
                {groups[session.value].length === 0 ? (
                  <p className="py-4 text-sm text-muted-foreground">No confirmed appointments for this session.</p>
                ) : groupAppointmentsByServiceAndDoctor(sortDailyAppointmentsByConfirmation(groups[session.value])).map((group) => (
                  <section key={JSON.stringify([group.service, group.doctor?.id ?? null])} className="rounded-md border border-border p-4">
                    <h3 className="font-semibold text-emerald-950">{group.service || 'Service not recorded'}</h3>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground"><UserRound className="size-4" />{formatDoctorName(group.doctor?.name, 'Doctor not assigned')}</p>
                    <ul className="mt-3 space-y-2">
                      {group.appointments.map((appointment) => (
                        <li key={appointment.id} className="rounded-md bg-muted/40 p-3">
                          <p className="flex items-center gap-1 text-xs font-semibold text-emerald-800"><Hash className="size-3" />{formatScheduleId(appointment.id)}</p>
                          <p className="mt-1 font-medium text-emerald-950">{appointment.patient?.full_name || 'Patient'}</p>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
