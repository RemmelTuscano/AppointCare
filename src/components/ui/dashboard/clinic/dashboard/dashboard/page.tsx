'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Calendar, CheckCircle, Clock, Hash, UserRound, type LucideIcon } from 'lucide-react'
import { formatScheduleId } from '@/lib/schedule-id'
import { formatDoctorName } from '@/lib/doctor-name'
import { getClinicDailyConfirmedAppointments } from '@/lib/clinic-appointment-filters'
import { formatAppointmentSession, sessionForDate, sessionLabel } from '@/lib/appointment-session'
import { PopularityCharts } from '@/components/ui/dashboard/popularity-charts'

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
  const [stats, setStats] = useState({ total: 0, pending: 0, confirmed: 0 })
  const supabase = createClient()
  const today = new Date()
  const dailyConfirmedAppointments = getClinicDailyConfirmedAppointments(appointments, today)
  const recentAppointments = [...appointments].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()).slice(0, 4)

  useEffect(() => {
    const fetchAppointments = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const user = session?.user
      if (!user) return

      const { data: clinic } = await supabase
        .from('clinics')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle()

      if (!clinic) return

      // Fetch via endpoint to ensure patient names are reliably resolved
      const res = await fetch(`/api/clinic/appointments?clinicId=${clinic.id}`)
      let list: ClinicAppointment[] = []
      if (res.ok) {
        const payload = await res.json()
        list = (payload.appointments || []) as ClinicAppointment[]
      } else {
        const { data } = await supabase
          .from('appointments')
          .select('id, created_at, status, scheduled_at, service, notes, patient:profiles(full_name), doctor:doctors(name)')
          .eq('clinic_id', clinic.id)
          .order('scheduled_at', { ascending: false })
        list = (data || []) as ClinicAppointment[]
      }

      setAppointments(list)
      setStats({
        total: list.length,
        pending: list.filter((appointment) => appointment.status === 'pending').length,
        confirmed: list.filter((appointment) => appointment.status === 'confirmed').length,
      })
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

      <div className="grid gap-3 sm:gap-4 grid-cols-1 sm:grid-cols-2 md:grid-cols-3">
        <StatCard title="Total appointments" value={stats.total} icon={Calendar} color="blue" />
        <StatCard title="Pending" value={stats.pending} icon={Clock} color="yellow" />
        <StatCard title="Confirmed" value={stats.confirmed} icon={CheckCircle} color="green" />
      </div>

      <PopularityCharts scope="clinic" />

      <Card className="overflow-hidden">
        <CardHeader className="px-4 sm:px-6 py-4 sm:py-5">
          <CardTitle className="font-heading text-base sm:text-lg text-foreground">Today&apos;s confirmed appointments</CardTitle>
          <p className="text-xs sm:text-sm text-muted-foreground">{new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'Asia/Manila' }).format(today)}</p>
        </CardHeader>
        <CardContent className="space-y-3 sm:space-y-4 px-4 sm:px-6 py-4 sm:py-5">
          {dailyConfirmedAppointments.length === 0 ? (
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
          {recentAppointments.length === 0 ? <p className="text-sm text-muted-foreground">No appointments found.</p> : recentAppointments.map((appointment) => (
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

function StatCard({ title, value, icon: Icon, color }: { title: string; value: number; icon: LucideIcon; color: 'blue' | 'yellow' | 'green' }) {
  const palette = {
    blue: 'bg-sky-100 text-sky-700',
    yellow: 'bg-amber-100 text-amber-700',
    green: 'bg-teal-100 text-teal-800',
  }

  return (
    <Card className="transition-transform duration-200 hover:-translate-y-0.5">
      <CardContent className="flex items-center justify-between p-3 sm:p-4 md:p-6">
        <div>
          <p className="text-[10px] sm:text-xs md:text-sm font-medium text-muted-foreground">{title}</p>
          <p className="mt-1 sm:mt-2 font-heading text-xl sm:text-2xl md:text-3xl font-semibold text-foreground">{value}</p>
        </div>
        <div className={`rounded-lg p-2 sm:p-3 ${palette[color]}`}><Icon className="size-4 sm:size-5 md:size-6" /></div>
      </CardContent>
    </Card>
  )
}
