'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Hash, UserRound } from 'lucide-react'
import { DashboardAppointmentStats } from '@/components/ui/dashboard/dashboard-appointment-stats'
import { formatScheduleId } from '@/lib/schedule-id'
import { formatDoctorName } from '@/lib/doctor-name'
import { getClinicDailyConfirmedAppointments } from '@/lib/clinic-appointment-filters'
import { formatAppointmentSession, sessionForDate, sessionLabel } from '@/lib/appointment-session'
import { PopularityCharts } from '@/components/ui/dashboard/popularity-charts'
import { ClinicRatings } from '@/components/ui/clinic-ratings'

type ClinicAppointment = {
  id: string
  created_at: string
  status: string
  scheduled_at: string
  service: string | null
  notes: string | null
  patient: { full_name: string | null } | null
  doctor: { name: string | null } | null
}

export default function ClinicDashboard() {
  const [appointments, setAppointments] = useState<ClinicAppointment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [clinic, setClinic] = useState<{ id: string; name: string } | null>(null)
  const supabase = createClient()
  const today = new Date()
  const dailyConfirmedAppointments = getClinicDailyConfirmedAppointments(appointments, today)
  const recentAppointments = [...appointments].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()).slice(0, 4)

  useEffect(() => {
    const fetchAppointments = async () => {
      try {
        if (!supabase) throw new Error('Database service is not configured.')
        const { data: { session }, error: sessionError } = await supabase.auth.getSession()
        if (sessionError || !session?.user) throw new Error('Your session has expired. Please sign in again.')
        const { data: clinic, error: clinicError } = await supabase
          .from('clinics')
          .select('id, name')
          .eq('user_id', session.user.id)
          .maybeSingle()
        if (clinicError || !clinic) throw new Error('Could not load your clinic profile.')
        setClinic(clinic)
        const res = await fetch(`/api/clinic/appointments?clinicId=${encodeURIComponent(clinic.id)}`)
        const payload = await res.json()
        if (!res.ok) throw new Error(payload.error || 'Could not load clinic appointments.')
        if (!Array.isArray(payload.appointments)) throw new Error('The appointment list could not be read.')
        setAppointments(payload.appointments as ClinicAppointment[])
      } catch (caught) {
        console.error('Could not load clinic dashboard appointments:', caught)
        setError('Could not load clinic appointments. Please refresh the page or sign in again.')
      } finally {
        setLoading(false)
      }
    }

    fetchAppointments()
  }, [supabase])

  return (
    <div className="space-y-6 sm:space-y-7">
      <header>
        <p className="text-[10px] sm:text-xs font-bold uppercase text-primary">Your care overview</p>
        <h1 className="mt-1 font-heading text-2xl sm:text-3xl md:text-4xl font-medium text-foreground">Welcome back</h1>
        <p className="mt-2 text-xs sm:text-sm text-muted-foreground">Keep track of patient appointments and care requests in one place.</p>
      </header>

      {loading ? <p className="text-sm text-muted-foreground">Loading appointments...</p> : error ? (
        <p role="alert" className="text-sm text-red-700">{error}</p>
      ) : <DashboardAppointmentStats appointments={appointments} scope="clinic" />}

      <PopularityCharts scope="clinic" />
      {clinic && <ClinicRatings clinicId={clinic.id} clinicName={clinic.name} />}

      <Card className="overflow-hidden">
        <CardHeader className="px-4 sm:px-6 py-4 sm:py-5">
          <CardTitle className="font-heading text-base sm:text-lg text-foreground">Today&apos;s confirmed appointments</CardTitle>
          <p className="text-xs sm:text-sm text-muted-foreground">{new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'Asia/Manila' }).format(today)}</p>
        </CardHeader>
        <CardContent className="space-y-3 sm:space-y-4 px-4 sm:px-6 py-4 sm:py-5">
          {loading ? <p className="text-sm text-muted-foreground">Loading appointments...</p> : error ? (
            <p className="text-sm text-muted-foreground">Appointments are unavailable.</p>
          ) : dailyConfirmedAppointments.length === 0 ? (
            <p className="text-xs sm:text-sm text-gray-500">No clinic-confirmed appointments scheduled for today.</p>
          ) : (
            dailyConfirmedAppointments.map((appointment) => (
              <div key={appointment.id} className="flex flex-col gap-2 sm:gap-3 rounded-md border border-border/80 bg-muted/45 p-3 sm:p-4 transition-colors hover:border-primary/25 hover:bg-card md:flex-row md:items-center md:justify-between">
                <div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                    <span className="inline-flex items-center gap-0.5 rounded bg-secondary px-2 py-0.5 font-mono text-[10px] sm:text-xs font-bold text-secondary-foreground">
                      <Hash className="size-3" />
                      {formatScheduleId(appointment.id)}
                    </span>
                    <p className="text-xs sm:text-sm font-semibold text-emerald-950">{appointment.patient?.full_name || 'Patient'}</p>
                  </div>
                  <p className="text-[10px] sm:text-xs text-gray-500 mt-1">{sessionLabel(sessionForDate(new Date(appointment.scheduled_at)))}</p>
                  <p className="mt-1 flex items-center gap-2 text-[10px] sm:text-xs text-gray-600"><UserRound className="size-3 sm:size-4 flex-shrink-0" /> {formatDoctorName(appointment.doctor?.name, 'Unassigned')}</p>
                  <p className="mt-1 text-[10px] sm:text-xs text-gray-600">Service: {appointment.service || 'Not recorded'}</p>
                  {appointment.notes && <p className="mt-1 text-[10px] sm:text-xs text-gray-600">{appointment.notes}</p>}
                </div>
                <span className="w-fit rounded-full bg-teal-100 px-2 sm:px-3 py-0.5 sm:py-1 text-[10px] sm:text-xs font-bold capitalize text-teal-800">Confirmed</span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader className="px-4 sm:px-6 py-4 sm:py-5">
          <CardTitle className="font-heading text-base sm:text-lg text-foreground">Recent appointments</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 px-4 sm:px-6 py-4 sm:py-5">
          {loading ? <p className="text-sm text-muted-foreground">Loading appointments...</p> : error ? <p className="text-sm text-muted-foreground">Appointments are unavailable.</p> : recentAppointments.length === 0 ? <p className="text-sm text-muted-foreground">No appointments found.</p> : recentAppointments.map((appointment) => (
            <div key={appointment.id} className="rounded-md border border-border/80 bg-muted/45 p-3">
              <p className="font-semibold text-emerald-950">{appointment.patient?.full_name || 'Patient'} · {formatScheduleId(appointment.id)}</p>
              <p className="mt-1 text-sm text-muted-foreground">{formatAppointmentSession(appointment.scheduled_at)} · {appointment.status}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
