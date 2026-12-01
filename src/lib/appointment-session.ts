import { calendarDateKey, clinicDateKey, CLINIC_TIME_ZONE } from './doctor-calendar'

export type AppointmentSession = 'morning' | 'afternoon'

export const APPOINTMENT_SESSIONS: { value: AppointmentSession; label: string }[] = [
  { value: 'morning', label: 'Morning session (8:00 AM–12:00 PM)' },
  { value: 'afternoon', label: 'Afternoon session (1:00 PM–5:00 PM)' },
]

export function sessionStart(date: Date, session: AppointmentSession): Date {
  return new Date(`${calendarDateKey(date)}T${session === 'morning' ? '08:00' : '13:00'}:00+08:00`)
}

export function sessionForDate(date: Date): AppointmentSession {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: CLINIC_TIME_ZONE, hour: '2-digit', hourCycle: 'h23',
  }).format(date))
  return hour < 12 ? 'morning' : 'afternoon'
}

export function isSessionStart(date: Date): boolean {
  if (Number.isNaN(date.getTime())) return false
  const dateKey = clinicDateKey(date)
  const time = sessionForDate(date) === 'morning' ? '08:00' : '13:00'
  return date.getTime() === new Date(`${dateKey}T${time}:00+08:00`).getTime()
}

export function sessionLabel(session: AppointmentSession): string {
  return session === 'morning' ? APPOINTMENT_SESSIONS[0].label : APPOINTMENT_SESSIONS[1].label
}

export function formatAppointmentSession(value: string | Date): string {
  const date = new Date(value)
  const formattedDate = new Intl.DateTimeFormat('en-US', {
    timeZone: CLINIC_TIME_ZONE, dateStyle: 'medium',
  }).format(date)
  return `${formattedDate} · ${sessionLabel(sessionForDate(date))} PHT`
}
