import { formatScheduleId } from '@/lib/schedule-id'
import { clinicDateKey } from '@/lib/doctor-calendar'
import { sessionForDate } from '@/lib/appointment-session'

export type ClinicAppointmentStatusFilter = 'all' | 'pending' | 'confirmed' | 'completed' | 'cancelled'

type FilterableAppointment = {
  id: string
  status: string
  scheduled_at: string
  patient: { full_name: string | null; email: string | null } | null
  doctor: { name: string | null } | null
}

type ScheduledAppointment = {
  status: string
  scheduled_at: string
}

export function getClinicDailyConfirmedAppointments<T extends ScheduledAppointment>(
  appointments: T[],
  day: Date,
): T[] {
  return appointments
    .filter((appointment) => {
      return appointment.status === 'confirmed'
        && clinicDateKey(new Date(appointment.scheduled_at)) === clinicDateKey(day)
    })
    .sort((first, second) => new Date(first.scheduled_at).getTime() - new Date(second.scheduled_at).getTime())
}

export function groupClinicDailyConfirmedAppointments<T extends ScheduledAppointment>(
  appointments: T[],
  day: Date,
): { morning: T[]; afternoon: T[] } {
  const grouped: { morning: T[]; afternoon: T[] } = { morning: [], afternoon: [] }
  for (const appointment of getClinicDailyConfirmedAppointments(appointments, day)) {
    grouped[sessionForDate(new Date(appointment.scheduled_at))].push(appointment)
  }
  return grouped
}

export function groupAppointmentsByServiceAndDoctor<T extends {
  service: string | null
  doctor: { id: string; name: string | null } | null
}>(appointments: T[]) {
  const groups = new Map<string, { service: string | null; doctor: T['doctor']; appointments: T[] }>()
  for (const appointment of appointments) {
    const key = JSON.stringify([appointment.service, appointment.doctor?.id ?? null])
    const group = groups.get(key)
    if (group) group.appointments.push(appointment)
    else groups.set(key, { service: appointment.service, doctor: appointment.doctor, appointments: [appointment] })
  }
  return [...groups.values()]
}

export function sortDailyAppointmentsByConfirmation<T extends {
  id: string
  confirmed_at: string | null
  scheduled_at: string
}>(appointments: T[]): T[] {
  return [...appointments].sort((first, second) => {
    if (first.confirmed_at && !second.confirmed_at) return -1
    if (!first.confirmed_at && second.confirmed_at) return 1
    if (first.confirmed_at && second.confirmed_at) {
      const difference = new Date(second.confirmed_at).getTime() - new Date(first.confirmed_at).getTime()
      if (difference) return difference
      const firstFraction = Number(`0.${first.confirmed_at.match(/\.(\d+)/)?.[1] ?? '0'}`)
      const secondFraction = Number(`0.${second.confirmed_at.match(/\.(\d+)/)?.[1] ?? '0'}`)
      if (firstFraction !== secondFraction) return secondFraction - firstFraction
    }
    return new Date(first.scheduled_at).getTime() - new Date(second.scheduled_at).getTime()
      || first.id.localeCompare(second.id)
  })
}

export function filterClinicAppointments<T extends FilterableAppointment>(
  appointments: T[],
  status: ClinicAppointmentStatusFilter,
  search: string,
  day: string,
): T[] {
  const query = search.toLowerCase().trim()
  return appointments.filter((appointment) => {
    if (status !== 'all' && appointment.status !== status) return false
    if (day && Number(clinicDateKey(new Date(appointment.scheduled_at)).slice(-2)) !== Number(day)) return false
    if (!query) return true
    return [
      formatScheduleId(appointment.id),
      appointment.patient?.full_name,
      appointment.patient?.email,
      appointment.doctor?.name,
    ].some((value) => value?.toLowerCase().includes(query))
  }).sort((first, second) => {
    if (!day) return 0
    return new Date(first.scheduled_at).getTime() - new Date(second.scheduled_at).getTime()
  })
}
