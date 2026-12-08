import { clinicDateKey } from '@/lib/doctor-calendar'
import { getServicesBySpecialization } from '@/lib/services'

export type RecommendationDoctor = {
  id: string
  name: string
  specialization: string | null
  is_available: boolean
}

export type DoctorRecommendation = {
  doctorId: string
  doctorName: string
  specialization: string
  scheduledAt: string
}

export const RECOMMENDATION_DAYS = 14
export const RECOMMENDATION_LIMIT = 5

export function normalizedSpecialization(value: string | null | undefined) {
  return value?.trim().replace(/\s+/g, ' ').toLowerCase() || ''
}

export function recommendDoctors({
  doctors, unavailableDates, appointments, originalDoctorId, preferredAt, service, excludeAppointmentId, now,
}: {
  doctors: RecommendationDoctor[]
  unavailableDates: { doctor_id: string; unavailable_date: string }[]
  appointments: { id: string; scheduled_at: string }[]
  originalDoctorId: string
  preferredAt: string
  service: string | null
  excludeAppointmentId?: string
  now: Date
}): DoctorRecommendation[] {
  const original = doctors.find((doctor) => doctor.id === originalDoctorId)
  const specialty = normalizedSpecialization(original?.specialization)
  if (!original || !specialty) return []

  const unavailable = new Set(unavailableDates.map((item) => `${item.doctor_id}:${item.unavailable_date}`))
  const counts = new Map<number, number>()
  for (const appointment of appointments) {
    if (appointment.id === excludeAppointmentId) continue
    const time = new Date(appointment.scheduled_at).getTime()
    counts.set(time, (counts.get(time) || 0) + 1)
  }
  const preferred = new Date(preferredAt).getTime()
  const firstDay = new Date(`${clinicDateKey(new Date(preferredAt))}T00:00:00+08:00`)
  const sessions: { date: string; time: number }[] = []
  for (let day = 0; day < RECOMMENDATION_DAYS; day++) {
    const date = clinicDateKey(new Date(firstDay.getTime() + day * 86400000))
    if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) continue
    for (const start of ['08:00', '13:00']) {
      const time = new Date(`${date}T${start}:00+08:00`).getTime()
      if (time >= preferred && time > now.getTime() && (counts.get(time) || 0) < 10) sessions.push({ date, time })
    }
  }

  return doctors.flatMap((doctor) => {
    if (!doctor.is_available || !doctor.specialization || normalizedSpecialization(doctor.specialization) !== specialty) return []
    if (service && !getServicesBySpecialization(doctor.specialization).includes(service)) return []
    const session = sessions.find(({ date, time }) =>
      !unavailable.has(`${doctor.id}:${date}`) && (doctor.id !== originalDoctorId || time !== preferred))
    if (!session) return []
    return [{ doctorId: doctor.id, doctorName: doctor.name, specialization: doctor.specialization, scheduledAt: new Date(session.time).toISOString() }]
  }).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.doctorName.localeCompare(b.doctorName) || a.doctorId.localeCompare(b.doctorId))
    .slice(0, RECOMMENDATION_LIMIT)
}
