'use client'

import { formatAppointmentSession } from '@/lib/appointment-session'

export function HistoryTime({ value }: { value: string }) {
  return <time dateTime={value}>{formatAppointmentSession(value)}</time>
}
