'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MapPin, Stethoscope, Hash } from 'lucide-react'
import { DashboardAppointmentStats } from '@/components/ui/dashboard/dashboard-appointment-stats'
import { formatAppointmentSession } from '@/lib/appointment-session'
import { formatScheduleId } from '@/lib/schedule-id'
import { formatDoctorName } from '@/lib/doctor-name'

type Appointment = {
  id: string
  status: string
  scheduled_at: string
  service: string | null
  clinic: { name: string; address: string } | null
  doctor: { name: string; specialization: string } | null
}

export default function PatientDashboard() {
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const supabase = createClient()

  useEffect(() => {
    const fetchAppointments = async () => {
      try {
        if (!supabase) throw new Error('Database service is not configured.')
        const { data: { session }, error: sessionError } = await supabase.auth.getSession()
        if (sessionError || !session?.user) throw new Error('Your session has expired. Please sign in again.')
        const { data, error: fetchError } = await supabase
          .from('appointments')
          .select('*, clinic:clinics(name, address), doctor:doctors(name, specialization)')
          .eq('patient_id', session.user.id)
          .order('created_at', { ascending: false })
        if (fetchError) throw fetchError
        if (!data) throw new Error('The appointment list could not be read.')
        setAppointments(data as Appointment[])
      } catch (caught) {
        console.error('Could not load patient dashboard appointments:', caught)
        setError('Could not load your appointments. Please refresh the page or sign in again.')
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
        <p className="mt-2 text-xs sm:text-sm text-muted-foreground">Keep track of your appointments and care requests in one place.</p>
      </header>

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!loading && !error && <DashboardAppointmentStats appointments={appointments} scope="patient" />}
      <Card className="overflow-hidden">
        <CardHeader className="px-4 sm:px-6 py-4 sm:py-5">
          <CardTitle className="font-heading text-base sm:text-lg text-foreground">Recent appointments</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 sm:space-y-4 px-4 sm:px-6 py-4 sm:py-5">
          {loading ? <p className="text-sm text-muted-foreground">Loading appointments...</p> : error ? (
            <p className="text-sm text-muted-foreground">Appointments are unavailable.</p>
          ) : appointments.length === 0 ? (
            <p className="text-xs sm:text-sm text-gray-500">No appointments scheduled yet.</p>
          ) : (
            appointments.slice(0, 4).map((apt) => (
              <div key={apt.id} className="flex flex-col gap-2 sm:gap-3 rounded-md border border-border/80 bg-muted/45 p-3 sm:p-4 transition-colors hover:border-primary/25 hover:bg-card md:flex-row md:items-center md:justify-between">
                <div>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
                    <span className="inline-flex items-center gap-0.5 rounded bg-secondary px-2 py-0.5 font-mono text-[10px] sm:text-xs font-bold text-secondary-foreground">
                      <Hash className="size-3" />
                      {formatScheduleId(apt.id)}
                    </span>
                    <p className="text-xs sm:text-sm font-semibold text-emerald-950">{apt.clinic?.name}</p>
                  </div>
                  <p className="text-[10px] sm:text-xs text-gray-500 mt-1">{formatAppointmentSession(apt.scheduled_at)}</p>
                  <p className="mt-1 flex items-center gap-2 text-[10px] sm:text-xs text-gray-600">
                    <Stethoscope className="h-3 w-3 sm:h-4 sm:w-4 text-primary flex-shrink-0" /> {formatDoctorName(apt.doctor?.name, 'To be assigned')}
                  </p>
                  <p className="flex items-center gap-2 text-[10px] sm:text-xs text-gray-600">
                    <MapPin className="h-3 w-3 sm:h-4 sm:w-4 text-[#ba704d] flex-shrink-0" /> {apt.clinic?.address}
                  </p>
                </div>
                <span className={`w-fit rounded-full px-2 sm:px-3 py-0.5 sm:py-1 text-[10px] sm:text-xs font-bold capitalize ${apt.status === 'confirmed' ? 'bg-teal-100 text-teal-800' : apt.status === 'pending' ? 'bg-amber-100 text-amber-800' : 'bg-muted text-muted-foreground'}`}>
                  {apt.status}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
