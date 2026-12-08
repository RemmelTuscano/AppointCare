'use client'

import { useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Calendar, CheckCircle, Clock } from 'lucide-react'
import { AppointmentPagination } from '@/components/ui/dashboard/appointment-pagination'
import { getAppointmentPage } from '@/lib/appointment-pagination'
import { formatAppointmentSession } from '@/lib/appointment-session'
import { formatDoctorName } from '@/lib/doctor-name'
import { formatScheduleId } from '@/lib/schedule-id'

type DashboardAppointment = {
  id: string
  status: string
  scheduled_at: string
  service: string | null
  doctor: { name: string | null } | null
  clinic?: { name: string | null; address: string | null } | null
  patient?: { full_name: string | null } | null
}

type Filter = 'all' | 'pending' | 'confirmed'

export function DashboardAppointmentStats({ appointments, scope }: {
  appointments: DashboardAppointment[]
  scope: 'patient' | 'clinic'
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState(1)
  const cards = [
    { filter: 'all' as const, title: scope === 'patient' ? 'Total Visits' : 'Total appointments', icon: Calendar, color: 'bg-sky-100 text-sky-700' },
    { filter: 'pending' as const, title: 'Pending', icon: Clock, color: 'bg-amber-100 text-amber-700' },
    { filter: 'confirmed' as const, title: 'Confirmed', icon: CheckCircle, color: 'bg-teal-100 text-teal-800' },
  ]
  const filtered = filter === 'all' ? appointments : appointments.filter((appointment) => appointment.status === filter)
  const result = getAppointmentPage(filtered, page)
  const title = cards.find((card) => card.filter === filter)?.title

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <div className="grid gap-3 sm:gap-4 grid-cols-1 sm:grid-cols-2 md:grid-cols-3">
        {cards.map(({ filter: cardFilter, title: cardTitle, icon: Icon, color }) => (
          <Dialog.Trigger
            key={cardFilter}
            type="button"
            onClick={() => { setFilter(cardFilter); setPage(1) }}
            className="rounded-lg border border-border/80 bg-card text-left text-card-foreground shadow-[0_4px_18px_rgba(28,67,59,0.055)] transition-transform duration-200 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <span className="flex items-center justify-between p-3 sm:p-4 md:p-6">
              <span>
                <span className="block text-[10px] sm:text-xs md:text-sm font-medium text-muted-foreground">{cardTitle}</span>
                <span className="mt-1 sm:mt-2 block font-heading text-xl sm:text-2xl md:text-3xl font-semibold text-foreground">
                  {cardFilter === 'all' ? appointments.length : appointments.filter((appointment) => appointment.status === cardFilter).length}
                </span>
              </span>
              <span className={`rounded-lg p-2 sm:p-3 ${color}`}><Icon className="size-4 sm:size-5 md:size-6" /></span>
            </span>
          </Dialog.Trigger>
        ))}
      </div>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Popup className="fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border bg-background p-6 shadow-lg">
          <Dialog.Title className="text-lg font-semibold">{filter === 'all' ? title : `${title} appointments`}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground">
            {scope === 'patient' ? 'Your appointments' : 'Appointments for your clinic'}.
          </Dialog.Description>
          <div className="min-h-0 overflow-y-auto">
            {result.items.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">No appointments to show.</p>
            ) : (
              <ul className="space-y-3">
                {result.items.map((appointment) => (
                  <li key={appointment.id} className="rounded-md border border-border/80 bg-muted/45 p-3">
                    <p className="font-semibold text-emerald-950">
                      {scope === 'patient' ? appointment.clinic?.name || 'Clinic' : appointment.patient?.full_name || 'Patient'} · {formatScheduleId(appointment.id)}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">{formatAppointmentSession(appointment.scheduled_at)}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{formatDoctorName(appointment.doctor?.name, 'Doctor not assigned')} · {appointment.service || 'Service not recorded'}</p>
                    {scope === 'patient' && appointment.clinic?.address && <p className="mt-1 text-sm text-muted-foreground">{appointment.clinic.address}</p>}
                    <p className="mt-1 text-sm capitalize text-muted-foreground">{appointment.status}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <AppointmentPagination {...result} onPageChange={setPage} />
          <Dialog.Close className="self-end rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            Close
          </Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
