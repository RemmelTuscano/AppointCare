export const CLINIC_TIME_ZONE = 'Asia/Manila'

export function clinicDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: CLINIC_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const value = (type: string) => parts.find((part) => part.type === type)?.value
  return `${value('year')}-${value('month')}-${value('day')}`
}

// Calendar dates represent a civil date, not a point in the browser's time zone.
export function calendarDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function formatClinicDateTime(date: Date): string {
  return `${new Intl.DateTimeFormat('en-US', {
    timeZone: CLINIC_TIME_ZONE, dateStyle: 'medium', timeStyle: 'short',
  }).format(date)} PHT`
}
