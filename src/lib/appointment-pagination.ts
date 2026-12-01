export const APPOINTMENT_PAGE_SIZE = 10

export function getAppointmentPage<T>(appointments: T[], requestedPage: number) {
  const total = appointments.length
  const totalPages = Math.max(1, Math.ceil(total / APPOINTMENT_PAGE_SIZE))
  const page = Math.max(1, Math.min(requestedPage, totalPages))
  const offset = (page - 1) * APPOINTMENT_PAGE_SIZE

  return {
    items: appointments.slice(offset, offset + APPOINTMENT_PAGE_SIZE),
    page,
    total,
    totalPages,
    start: total ? offset + 1 : 0,
    end: Math.min(offset + APPOINTMENT_PAGE_SIZE, total),
  }
}
