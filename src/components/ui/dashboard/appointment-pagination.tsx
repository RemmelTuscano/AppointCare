'use client'

import { Button } from '@/components/ui/button'

export function AppointmentPagination({ page, totalPages, total, start, end, onPageChange }: {
  page: number
  totalPages: number
  total: number
  start: number
  end: number
  onPageChange: (page: number) => void
}) {
  if (totalPages <= 1) return null

  return (
    <nav aria-label="Appointment pages" className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" disabled={page === 1} onClick={() => onPageChange(page - 1)}>Previous</Button>
      <span aria-live="polite" className="text-sm text-muted-foreground">
        Page {page} of {totalPages} · Showing {start}–{end} of {total}
      </span>
      <Button type="button" variant="outline" disabled={page === totalPages} onClick={() => onPageChange(page + 1)}>Next</Button>
    </nav>
  )
}
