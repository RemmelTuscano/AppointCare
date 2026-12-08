'use client'

import { useEffect, useEffectEvent, useState } from 'react'
import Link from 'next/link'
import { Tabs } from '@base-ui/react/tabs'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Calendar } from '@/components/ui/calendar'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  CalendarDays,
  CalendarSync,
  Check,
  CheckCircle,
  Clock,
  Copy,
  Hash,
  Mail,
  MessageSquare,
  Search,
  Stethoscope,
  TriangleAlert,
} from 'lucide-react'
import { formatScheduleId } from '@/lib/schedule-id'
import { formatDoctorName } from '@/lib/doctor-name'
import { describeNotificationStatus, notificationsAccepted } from '@/lib/notification-status'
import { filterClinicAppointments, type ClinicAppointmentStatusFilter } from '@/lib/clinic-appointment-filters'
import { calendarDateKey, clinicDateKey } from '@/lib/doctor-calendar'
import { APPOINTMENT_SESSIONS, formatAppointmentSession, sessionForDate, sessionStart, type AppointmentSession } from '@/lib/appointment-session'
import { getAppointmentPage } from '@/lib/appointment-pagination'
import { AppointmentPagination } from '@/components/ui/dashboard/appointment-pagination'
import { DoctorRecommendations } from '@/components/ui/doctor-recommendations'
import { normalizedSpecialization, type DoctorRecommendation } from '@/lib/doctor-recommendations'
import { getServicesBySpecialization } from '@/lib/services'

type ClinicAppointment = {
  id: string
  patient_id: string
  clinic_id: string
  doctor_id: string | null
  status: 'pending' | 'confirmed' | 'cancelled' | 'completed'
  scheduled_at: string
  follow_up_of: string | null
  follow_up_reminders: { scheduled_at: string; status: 'processing' | 'accepted' | 'skipped' | 'needs_attention' | 'cancelled'; email_status: string | null; sms_status: string | null }[]
  service: string | null
  notes: string | null
  cancellation_request_status: 'pending' | 'approved' | 'declined' | null
  cancellation_request_reason: string | null
  patient: { id: string; full_name: string | null; email: string | null; phone: string | null } | null
  doctor: { id: string; name: string | null; specialization: string | null; is_available: boolean } | null
  clinic: { id: string; name: string; address: string } | null
}

type AvailableDoctor = {
  id: string
  name: string
  specialization: string | null
  is_available: boolean
  doctor_unavailable_dates: { unavailable_date: string }[]
}

const STATUS_TABS: { value: ClinicAppointmentStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'completed', label: 'Done' },
  { value: 'cancelled', label: 'Cancelled' },
]

function sortAppointments(appointments: ClinicAppointment[]) {
  return [...appointments].sort((first, second) => {
    if (first.status === 'pending' && second.status !== 'pending') return -1
    if (first.status !== 'pending' && second.status === 'pending') return 1
    return new Date(second.scheduled_at).getTime() - new Date(first.scheduled_at).getTime()
  })
}

export default function ClinicAppointments() {
  const [appointments, setAppointments] = useState<ClinicAppointment[]>([])
  const [clinicDoctors, setClinicDoctors] = useState<AvailableDoctor[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [pendingStatusUpdate, setPendingStatusUpdate] = useState<{ appointment: ClinicAppointment; status: 'confirmed' | 'cancelled' } | null>(null)
  const [cancellationDecision, setCancellationDecision] = useState<{ appointment: ClinicAppointment; decision: 'approved' | 'declined' } | null>(null)
  const [actionResult, setActionResult] = useState<{ type: 'success' | 'warning' | 'error'; title: string; message: string } | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<ClinicAppointmentStatusFilter>('all')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [dateFilter, setDateFilter] = useState('')
  const [page, setPage] = useState(1)

  // Reschedule dialog state
  const [reschedulingApt, setReschedulingApt] = useState<ClinicAppointment | null>(null)
  const [rescheduleDate, setRescheduleDate] = useState<Date | undefined>()
  const [rescheduleCutoff, setRescheduleCutoff] = useState(0)
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<AppointmentSession | ''>('')
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('')
  const [rescheduleReason, setRescheduleReason] = useState<string>('')
  const [rescheduleError, setRescheduleError] = useState<string | null>(null)
  const [isSubmittingReschedule, setIsSubmittingReschedule] = useState(false)

  const supabase = createClient()

  const fetchAppointments = useEffectEvent(async () => {
    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession()
      const user = session?.user
      if (sessionError || !user) throw new Error('Your session has expired. Please sign in again.')

      const { data: clinic, error: clinicError } = await supabase
        .from('clinics')
        .select('id, name, address')
        .eq('user_id', user.id)
        .single()

      if (clinicError || !clinic) throw new Error('Could not load your clinic profile. Please refresh the page or contact support.')
      // Fetch appointments via dedicated endpoint using server-side elevated access
      // to ensure patient names and profiles are always resolved properly
      const res = await fetch(`/api/clinic/appointments?clinicId=${clinic.id}`)
      const payload = await res.json()
      if (!res.ok) throw new Error(payload.error || 'Failed to load appointments.')
      setAppointments(sortAppointments(payload.appointments || []))
      setLoadError(null)

      // Also fetch clinic doctors for reassignments
      const { data: docs, error: doctorsError } = await supabase
        .from('doctors')
        .select('id, name, specialization, is_available, doctor_unavailable_dates(unavailable_date)')
        .eq('clinic_id', clinic.id)
      if (doctorsError) throw new Error('Failed to load doctor availability.')
      setClinicDoctors(docs || [])
    } catch (error) {
      console.error('Could not load appointments:', error)
      setLoadError(error instanceof Error ? error.message : 'Failed to load appointments.')
    } finally {
      setLoading(false)
    }
  })

  useEffect(() => {
    const initialLoad = window.setTimeout(() => {
      void fetchAppointments()
    }, 0)
    
    const channel = supabase
      .channel('appointments')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments' }, () => {
        fetchAppointments()
      })
      .subscribe()

    return () => {
      window.clearTimeout(initialLoad)
      supabase.removeChannel(channel)
    }
  }, [supabase])

  const copyScheduleId = (scheduleId: string) => {
    navigator.clipboard.writeText(scheduleId)
    setCopiedId(scheduleId)
    setTimeout(() => setCopiedId(null), 2000)
  }

  const updateStatus = async (id: string, status: 'confirmed' | 'cancelled') => {
    setUpdatingId(id)
    const scheduleId = formatScheduleId(id)

    const { data: apt, error } = await supabase
      .from('appointments')
      .update({ status })
      .eq('id', id)
      .or('cancellation_request_status.is.null,cancellation_request_status.neq.pending')
      .select('id')
      .single()

    if (apt && !error) {
      setAppointments((current) => sortAppointments(current.map((appointment) => (
        appointment.id === id ? { ...appointment, status } : appointment
      ))))

      const statusLabel = status === 'confirmed' ? 'accepted' : 'declined'
      try {
        const response = await fetch('/api/notifications/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: status === 'confirmed' ? 'confirmed' : 'cancelled',
            appointmentId: id,
          }),
        })
        const result = await response.json()
        if (!response.ok || !result.success) throw new Error(result.error || 'Notification dispatch failed.')

        const allAccepted = notificationsAccepted(result)

        setActionResult({
          type: allAccepted ? 'success' : 'warning',
          title: allAccepted
            ? `Appointment ${statusLabel}`
            : `Appointment ${statusLabel}; notification delivery needs attention`,
          message: `Appointment [${scheduleId}] ${statusLabel}. ${describeNotificationStatus(result)}`,
        })
      } catch (notificationError) {
        setActionResult({
          type: 'warning',
          title: `Appointment ${statusLabel}; notifications could not be confirmed`,
          message: `Appointment [${scheduleId}] ${statusLabel}, but notification dispatch failed: ${notificationError instanceof Error ? notificationError.message : 'Please check provider configuration and logs.'}`,
        })
      }
    } else {
      setActionResult({
        type: 'error',
        title: 'Appointment not updated',
        message: 'We could not update this appointment. Please try again.',
      })
    }
    setUpdatingId(null)
  }

  const confirmPendingStatusUpdate = () => {
    if (!pendingStatusUpdate) return
    const { appointment, status } = pendingStatusUpdate
    setPendingStatusUpdate(null)
    void updateStatus(appointment.id, status)
  }

  const reviewCancellation = async () => {
    if (!cancellationDecision) return
    const { appointment, decision } = cancellationDecision
    setUpdatingId(appointment.id)
    try {
      const response = await fetch('/api/appointments/cancellation-request', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appointmentId: appointment.id, decision }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not review the cancellation request.')
      setAppointments((current) => sortAppointments(current.map((item) => (
        item.id === appointment.id ? { ...item, ...result.appointment } : item
      ))))
      if (decision === 'approved') {
        const allAccepted = result.notifications && notificationsAccepted(result.notifications) && !result.notificationError
        setActionResult({
          type: allAccepted ? 'success' : 'warning',
          title: allAccepted ? 'Cancellation approved' : 'Cancellation approved; notifications need attention',
          message: `The appointment has been cancelled. ${result.notifications ? describeNotificationStatus(result.notifications) : 'Notification status was not returned.'}${result.notificationError ? ` ${result.notificationError}` : ''}`,
        })
      } else {
        setActionResult({
          type: 'success',
          title: 'Cancellation request declined',
          message: 'The appointment remains active. The patient can see that the request was declined.',
        })
      }
    } catch (error) {
      setActionResult({
        type: 'error',
        title: 'Cancellation request not updated',
        message: error instanceof Error ? error.message : 'Could not review the cancellation request.',
      })
    } finally {
      setCancellationDecision(null)
      setUpdatingId(null)
    }
  }

  const openRescheduleModal = (apt: ClinicAppointment) => {
    setReschedulingApt(apt)
    const [year, month, day] = clinicDateKey(new Date(apt.scheduled_at)).split('-').map(Number)
    setRescheduleDate(apt.status === 'completed' ? undefined : new Date(year, month - 1, day))
    setSelectedTimeSlot(apt.status === 'completed' ? '' : sessionForDate(new Date(apt.scheduled_at)))
    setSelectedDoctorId(apt.doctor_id || '')
    setRescheduleReason(apt.doctor && !apt.doctor.is_available ? 'Doctor unavailable - clinic reassigning' : '')
    setRescheduleError(null)
  }

  const applyRecommendation = async (recommendation: DoctorRecommendation, signal: AbortSignal) => {
    if (!reschedulingApt) throw new Error('The appointment is no longer selected.')
    const { data, error } = await supabase.from('doctors')
      .select('id, name, specialization, is_available, doctor_unavailable_dates(unavailable_date)')
      .eq('clinic_id', reschedulingApt.clinic_id)
    if (signal.aborted) return
    if (error || !data) throw new Error('Could not refresh doctor availability. Please try again.')
    const refreshedDoctors: AvailableDoctor[] = data
    const original = refreshedDoctors.find((doctor) => doctor.id === reschedulingApt.doctor_id)
    const selected = refreshedDoctors.find((doctor) => doctor.id === recommendation.doctorId)
    const specialty = normalizedSpecialization(recommendation.specialization)
    const day = clinicDateKey(new Date(recommendation.scheduledAt))
    if (!original || normalizedSpecialization(original.specialization) !== specialty || !selected?.is_available ||
      normalizedSpecialization(selected.specialization) !== specialty ||
      selected.doctor_unavailable_dates.some((date) => date.unavailable_date === day) ||
      (reschedulingApt.service && !getServicesBySpecialization(selected.specialization).includes(reschedulingApt.service))) {
      throw new Error('Doctor details or availability changed. Refresh alternatives and try again.')
    }
    const [year, month, date] = day.split('-').map(Number)
    setClinicDoctors(refreshedDoctors)
    setSelectedDoctorId(selected.id)
    setRescheduleDate(new Date(year, month - 1, date))
    setRescheduleCutoff(Date.now())
    setSelectedTimeSlot(sessionForDate(new Date(recommendation.scheduledAt)))
  }

  const handleRescheduleSubmit = async () => {
    if (!reschedulingApt || !rescheduleDate || !selectedTimeSlot) return
    const isFollowUp = reschedulingApt.status === 'completed'
    if (isFollowUp && !selectedDoctorId) {
      setRescheduleError('Select a doctor for the follow-up.')
      return
    }
    const newDate = sessionStart(rescheduleDate, selectedTimeSlot)
    if (newDate.getTime() <= Date.now()) {
      setRescheduleError('Choose a session that has not started.')
      return
    }
    setIsSubmittingReschedule(true)
    setRescheduleError(null)

    try {
      const response = await fetch(isFollowUp ? '/api/appointments/follow-up' : '/api/appointments/reschedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appointmentId: reschedulingApt.id,
          newScheduledAt: newDate.toISOString(),
          newDoctorId: selectedDoctorId || reschedulingApt.doctor_id,
          reason: rescheduleReason || (reschedulingApt.status === 'completed' ? '' : 'Clinic adjusted schedule'),
          initiatedBy: 'clinic',
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to reschedule appointment')
      }

      const allAccepted = data.notifications && notificationsAccepted(data.notifications) && !data.notificationError
      const actionLabel = isFollowUp ? 'Follow-up scheduled' : 'Appointment rescheduled'
      setActionResult({
        type: allAccepted ? 'success' : 'warning',
        title: allAccepted ? actionLabel : `${actionLabel}; notifications need attention`,
        message: `${actionLabel} [${formatScheduleId(data.appointment.id)}]. ${data.notifications ? describeNotificationStatus(data.notifications) : 'Notification status was not returned.'}${data.notificationError ? ` ${data.notificationError}` : ''}`,
      })

      setReschedulingApt(null)
      const selectedFollowUpDoctor = clinicDoctors.find((doctor) => doctor.id === selectedDoctorId)
      setAppointments((current) => isFollowUp ? sortAppointments([
        ...current.filter((item) => item.id !== data.appointment.id),
        {
          ...reschedulingApt,
          ...data.appointment,
          patient: reschedulingApt.patient,
          doctor: selectedFollowUpDoctor || null,
          cancellation_request_status: null,
          cancellation_request_reason: null,
        },
      ]) : sortAppointments(current.map((item) => (
        item.id === reschedulingApt.id ? {
          ...item,
          scheduled_at: data.appointment.scheduled_at,
          status: data.appointment.status,
          doctor_id: data.appointment.doctor_id,
          doctor: data.appointment.doctor,
          notes: data.appointment.notes,
        } : item
      ))))
    } catch (err) {
      setRescheduleError(err instanceof Error ? err.message : 'Could not complete rescheduling.')
    } finally {
      setIsSubmittingReschedule(false)
    }
  }

  const markAsDone = async (id: string) => {
    setUpdatingId(id)
    const { data: apt, error } = await supabase
      .from('appointments')
      .update({ status: 'completed' })
      .eq('id', id)
      .eq('status', 'confirmed')
      .or('cancellation_request_status.is.null,cancellation_request_status.neq.pending')
      .select('id')
      .single()

    if (apt && !error) {
      const scheduleId = formatScheduleId(id)
      setAppointments((current) => current.map((appointment) => (
        appointment.id === id ? { ...appointment, status: 'completed' } : appointment
      )))
      setActionResult({
        type: 'success',
        title: 'Appointment marked as done',
        message: `Appointment [${scheduleId}] has been marked as completed.`,
      })
    } else {
      setActionResult({
        type: 'error',
        title: 'Appointment not updated',
        message: 'We could not mark this appointment as done. Please try again.',
      })
    }
    setUpdatingId(null)
  }

  const filteredAppointments = filterClinicAppointments(appointments, statusFilter, searchQuery, dateFilter)
  const pageInfo = getAppointmentPage(filteredAppointments, page)
  const rescheduleDoctor = clinicDoctors.find((doctor) => doctor.id === selectedDoctorId)
  const rescheduleDoctorBlocked = !!selectedDoctorId && (!rescheduleDoctor?.is_available ||
    (!!rescheduleDate && rescheduleDoctor.doctor_unavailable_dates.some((entry) => entry.unavailable_date === calendarDateKey(rescheduleDate))))
  if (page !== pageInfo.page) setPage(pageInfo.page)

  if (loading) return <div className="text-center py-8 sm:py-12 text-xs sm:text-sm text-muted-foreground">Loading appointment management...</div>

  return (
    <div className="space-y-6 sm:space-y-7">
      <header className="flex flex-col gap-4 sm:gap-6">
        <div>
          <p className="text-[10px] sm:text-xs md:text-sm font-medium text-emerald-700">Care requests & schedule</p>
          <h1 className="mt-1 text-2xl sm:text-3xl md:text-4xl font-bold text-emerald-950">Appointment management</h1>
          <p className="mt-2 text-xs sm:text-sm text-muted-foreground">
            Review incoming requests with Schedule IDs, reassign unavailable doctors, and trigger automated multi-channel notifications.
          </p>
        </div>

        <div className="flex w-full flex-col gap-2 sm:flex-row sm:gap-3">
          <div className="flex items-center gap-1">
            <select
              aria-label="Filter appointments by day of month"
              value={dateFilter}
              onChange={(e) => { setDateFilter(e.target.value); setPage(1) }}
              className="h-9 sm:h-10 w-full sm:w-40 rounded-md border bg-background px-2 sm:px-3 text-xs sm:text-sm"
            >
              <option value="">All days</option>
              {Array.from({ length: 30 }, (_, i) => i + 1).map((day) => (
                <option key={day} value={String(day)}>Day {day}</option>
              ))}
            </select>
          </div>
          <div className="relative w-full sm:flex-1 sm:max-w-sm">
            <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
            <Input
              placeholder="Search by SCH- ID or patient..."
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setPage(1) }}
              className="pl-9 text-xs sm:text-sm h-9 sm:h-10"
            />
          </div>
        </div>
      </header>

      <Button asChild variant="outline"><Link href="/clinic/appointments/history">View appointment history</Link></Button>

      {loadError && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Appointments could not be loaded: {loadError}
        </div>
      )}

      <Tabs.Root value={statusFilter} onValueChange={(value) => {
        const selected = STATUS_TABS.find((tab) => tab.value === value)
        if (selected) { setStatusFilter(selected.value); setPage(1) }
      }}>
        <Tabs.List aria-label="Filter appointments by status" className="mb-4 flex flex-wrap gap-1 rounded-md bg-muted p-1">
          {STATUS_TABS.map((tab) => (
            <Tabs.Tab key={tab.value} value={tab.value} className="rounded-sm px-3 py-2 text-sm font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring data-[active]:bg-background data-[active]:text-foreground data-[active]:shadow-sm">
              {tab.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {STATUS_TABS.map((tab) => (
          <Tabs.Panel key={tab.value} value={tab.value}>
      <div className="grid gap-3 sm:gap-4">
        {pageInfo.items.map((apt) => {
          const scheduleId = formatScheduleId(apt.id)
          const isDoctorUnavailable = apt.doctor && apt.doctor.is_available === false && apt.status !== 'cancelled' && apt.status !== 'completed'

          return (
            <Card
              key={apt.id}
              className={`overflow-hidden transition-all ${
                isDoctorUnavailable ? 'border-amber-300 bg-amber-50/25 shadow-sm' : ''
              }`}
            >
              <CardContent className="p-3 sm:p-4 md:p-6">
                <div className="flex flex-col justify-between gap-3 sm:gap-5 lg:flex-row lg:items-center">
                  <div className="min-w-0 flex-1 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-800 font-bold text-sm">
                        {(apt.patient?.full_name || apt.patient?.email || 'P')[0].toUpperCase()}
                      </div>

                      <div className="flex items-center gap-1 rounded-md bg-emerald-100 px-2.5 py-1 text-xs font-mono font-bold text-emerald-900">
                        <Hash className="size-3.5" />
                        <span>{scheduleId}</span>
                        <button
                          type="button"
                          onClick={() => copyScheduleId(scheduleId)}
                          className="ml-1 text-emerald-700 hover:text-emerald-950"
                          title="Copy Schedule ID"
                        >
                          {copiedId === scheduleId ? <Check className="size-3.5 text-emerald-700" /> : <Copy className="size-3.5" />}
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium uppercase tracking-wide text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                          Patient:
                        </span>
                        <h3 className="truncate text-lg font-bold text-emerald-950">
                          {apt.patient?.full_name || apt.patient?.email || 'Patient'}
                        </h3>
                      </div>

                      <Badge
                        variant={
                          apt.status === 'confirmed'
                            ? 'default'
                            : apt.status === 'pending'
                            ? 'secondary'
                            : apt.status === 'cancelled'
                            ? 'destructive'
                            : 'outline'
                        }
                      >
                        {apt.status}
                      </Badge>

                      {isDoctorUnavailable && (
                        <Badge variant="destructive" className="flex items-center gap-1 bg-amber-600 text-white">
                          <TriangleAlert className="size-3" /> Doctor Unavailable
                        </Badge>
                      )}
                      {apt.cancellation_request_status === 'pending' && (apt.status === 'pending' || apt.status === 'confirmed') && (
                        <Badge variant="secondary">Cancellation requested</Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
                      <span className="flex items-center gap-1.5 font-medium text-emerald-900">
                        <Stethoscope className="size-4 text-emerald-700" />
                        {formatDoctorName(apt.doctor?.name, 'Unassigned')}
                        {apt.doctor?.specialization ? ` (${apt.doctor.specialization})` : ''}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <CalendarDays className="size-4 text-emerald-700" />
                        {formatAppointmentSession(apt.scheduled_at)}
                      </span>
                      {apt.patient?.email && (
                        <span className="flex items-center gap-1 text-xs">
                          <Mail className="size-3.5 text-slate-500" />
                          {apt.patient.email}
                        </span>
                      )}
                      {apt.patient?.phone && (
                        <span className="flex items-center gap-1 text-xs">
                          <MessageSquare className="size-3.5 text-slate-500" />
                          {apt.patient.phone}
                        </span>
                      )}
                    </div>

                    <p className="text-sm text-foreground"><span className="font-semibold">Service: </span>{apt.service || 'Not recorded'}</p>
                    {apt.follow_up_of && (() => {
                      const reminder = apt.follow_up_reminders?.find((item) => new Date(item.scheduled_at).getTime() === new Date(apt.scheduled_at).getTime())
                      const labels = {
                        processing: 'Processing or delivery unconfirmed; check before contacting the patient.',
                        accepted: 'Accepted by provider; delivery is not confirmed.',
                        skipped: 'No enabled contact channel was available.',
                        needs_attention: 'Delivery needs attention; contact the patient.',
                        cancelled: 'Not sent because the appointment changed.',
                      }
                      return <p className="text-sm text-muted-foreground"><span className="font-semibold">Follow-up reminder: </span>{reminder ? labels[reminder.status] : 'Not attempted yet.'}</p>
                    })()}

                    {apt.cancellation_request_status === 'pending' && (apt.status === 'pending' || apt.status === 'confirmed') && (
                      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                        <p className="font-semibold">Patient cancellation reason</p>
                        <p className="mt-1 whitespace-pre-wrap break-words">{apt.cancellation_request_reason}</p>
                      </div>
                    )}

                    {isDoctorUnavailable && (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                        <div className="flex items-center gap-2">
                          <TriangleAlert className="size-4 shrink-0 text-amber-700" />
                          <span>
                            <strong>{formatDoctorName(apt.doctor?.name, 'The doctor')}</strong> is currently marked unavailable. You can click <strong>Reschedule / Reassign</strong> to shift this appointment to another doctor or time.
                          </span>
                        </div>
                      </div>
                    )}

                    {apt.notes && (
                      <p className="rounded-md border border-emerald-100 bg-emerald-50/50 px-3 py-2 text-sm text-muted-foreground">
                        {apt.notes}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {apt.cancellation_request_status === 'pending' && (apt.status === 'pending' || apt.status === 'confirmed') && (
                      <>
                        <Button size="sm" variant="destructive" disabled={updatingId === apt.id} onClick={() => setCancellationDecision({ appointment: apt, decision: 'approved' })}>
                          Approve cancellation
                        </Button>
                        <Button size="sm" variant="outline" disabled={updatingId === apt.id} onClick={() => setCancellationDecision({ appointment: apt, decision: 'declined' })}>
                          Decline cancellation
                        </Button>
                      </>
                    )}
                    {(apt.status === 'pending' || apt.status === 'confirmed' || apt.status === 'completed') && apt.cancellation_request_status !== 'pending' && (
                      <Button
                        size="sm"
                        variant={isDoctorUnavailable ? 'default' : 'outline'}
                        className={isDoctorUnavailable ? 'bg-amber-600 hover:bg-amber-700 text-white' : ''}
                        onClick={() => {
                          setRescheduleCutoff(Date.now())
                          openRescheduleModal(apt)
                        }}
                      >
                        <CalendarSync className="mr-1.5 size-4" />
                        {isDoctorUnavailable ? 'Reassign / Reschedule' : apt.status === 'completed' ? 'Follow-up' : 'Reschedule'}
                      </Button>
                    )}

                    {apt.status === 'confirmed' && apt.cancellation_request_status !== 'pending' && (
                      <Button
                        size="sm"
                        disabled={updatingId === apt.id}
                        onClick={() => void markAsDone(apt.id)}
                        className="bg-emerald-700 hover:bg-emerald-800"
                      >
                        <CheckCircle className="mr-1 size-4" /> {updatingId === apt.id ? 'Updating' : 'Complete'}
                      </Button>
                    )}

                    {/* Accept / Approve Buttons */}
                    {apt.status === 'pending' && apt.cancellation_request_status !== 'pending' && (
                      <Button 
                        size="sm" 
                        disabled={updatingId === apt.id}
                        onClick={() => setPendingStatusUpdate({ appointment: apt, status: 'confirmed' })}
                        className="bg-emerald-700 hover:bg-emerald-800"
                      >
                        <CheckCircle className="mr-1 size-4" /> {updatingId === apt.id ? 'Updating' : 'Approve'}
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          )
        })}

        {!loadError && filteredAppointments.length === 0 && (
          <Card>
            <CardContent className="p-12 text-center text-muted-foreground">
              <CalendarDays className="mx-auto mb-4 size-12 text-emerald-200" />
              <p>No appointments found</p>
              <p className="mt-1 text-sm">
                {searchQuery || dateFilter ? 'Try changing your search or day filter.' : statusFilter === 'all' ? 'New patient appointment requests will appear here.' : `No ${tab.label.toLowerCase()} appointments to show.`}
              </p>
            </CardContent>
          </Card>
        )}
      </div>
      <AppointmentPagination {...pageInfo} onPageChange={setPage} />
          </Tabs.Panel>
        ))}
      </Tabs.Root>

      <Dialog open={cancellationDecision !== null} onOpenChange={(open) => {
        if (!open && !updatingId) setCancellationDecision(null)
      }}>
        <DialogContent role="dialog" aria-modal="true" aria-labelledby="review-cancellation-title">
          <DialogHeader>
            <DialogTitle id="review-cancellation-title">
              {cancellationDecision?.decision === 'approved' ? 'Approve cancellation?' : 'Decline cancellation?'}
            </DialogTitle>
          </DialogHeader>
          <p className="py-4 text-sm text-muted-foreground">
            {cancellationDecision?.decision === 'approved'
              ? 'The appointment will be cancelled.'
              : 'The appointment will remain active.'}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" disabled={!!updatingId} onClick={() => setCancellationDecision(null)}>Back</Button>
            <Button variant={cancellationDecision?.decision === 'approved' ? 'destructive' : 'default'} disabled={!!updatingId} onClick={() => void reviewCancellation()}>
              {updatingId ? 'Updating...' : 'Confirm decision'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={pendingStatusUpdate !== null} onOpenChange={(open) => { if (!open) setPendingStatusUpdate(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pendingStatusUpdate?.status === 'confirmed' ? 'Accept appointment request?' : 'Decline appointment request?'}
            </DialogTitle>
          </DialogHeader>
          <p className="py-4 text-sm text-muted-foreground">
            {pendingStatusUpdate?.status === 'confirmed' ? 'Confirm' : 'Decline'} the request from{' '}
            <span className="font-semibold text-foreground">{pendingStatusUpdate?.appointment.patient?.full_name || 'this patient'}</span>
            {' '}({formatScheduleId(pendingStatusUpdate?.appointment.id || '')})?
            {pendingStatusUpdate?.status === 'cancelled' ? ' The patient will be notified that the request was declined.' : ' The patient will be notified that the appointment is confirmed.'}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setPendingStatusUpdate(null)}>Keep pending</Button>
            <Button
              variant={pendingStatusUpdate?.status === 'cancelled' ? 'destructive' : 'default'}
              disabled={pendingStatusUpdate !== null && updatingId === pendingStatusUpdate.appointment.id}
              onClick={confirmPendingStatusUpdate}
            >
              {pendingStatusUpdate?.status === 'confirmed' ? 'Accept appointment' : 'Decline request'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={actionResult !== null} onOpenChange={(open) => { if (!open) setActionResult(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {actionResult?.type === 'success'
                ? <CheckCircle className="size-5 text-emerald-600" />
                : <TriangleAlert className={`size-5 ${actionResult?.type === 'warning' ? 'text-amber-600' : 'text-destructive'}`} />}
              {actionResult?.title}
            </DialogTitle>
          </DialogHeader>
          {actionResult && (
            <div className="space-y-4 pt-2">
              <p className="text-sm text-muted-foreground">{actionResult.message}</p>
              <Button className="w-full sm:w-auto" onClick={() => setActionResult(null)}>Done</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {reschedulingApt && (
        <Dialog open={!!reschedulingApt} onOpenChange={(open) => !open && setReschedulingApt(null)}>
          <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-xl text-emerald-950">
                <CalendarSync className="size-5 text-emerald-700" />
                {reschedulingApt.status === 'completed' ? 'Schedule Follow-up' : 'Reschedule or Reassign Appointment'}
              </DialogTitle>
              <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                <span>Patient:</span>
                <span className="font-semibold text-emerald-950">{reschedulingApt.patient?.full_name || 'Patient'}</span>
                <span>•</span>
                <span>Schedule ID:</span>
                <span className="font-mono font-bold text-emerald-800">{formatScheduleId(reschedulingApt.id)}</span>
              </div>
            </DialogHeader>

            <div className="space-y-5 pt-3">
              {reschedulingApt.status === 'completed' && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                  This creates a separate confirmed follow-up. The completed appointment remains in history.
                </p>
              )}
              {/* Select Doctor to Reassign */}
              <div className="space-y-2">
                <Label className="text-sm font-semibold text-emerald-950">Assign Doctor</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto pr-1">
                  {clinicDoctors.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => {
                        setSelectedDoctorId(doc.id)
                        setRescheduleDate(undefined)
                        setSelectedTimeSlot('')
                      }}
                      className={`flex flex-col items-start p-2.5 rounded-md border text-left text-xs transition-all ${
                        selectedDoctorId === doc.id
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-950 font-semibold ring-1 ring-emerald-500'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="truncate">{formatDoctorName(doc.name, 'Doctor')}</span>
                        {doc.is_available ? (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">Available</span>
                        ) : (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">Away</span>
                        )}
                      </div>
                      <span className="text-[11px] text-muted-foreground mt-0.5">{doc.specialization || 'General practice'}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Select Date */}
              <div className="space-y-2">
                <Label className="text-sm font-semibold text-emerald-950">Select Date (Philippine time)</Label>
                <div className="flex justify-center rounded-lg border border-emerald-100 bg-white p-2">
                  <Calendar
                    mode="single"
                    selected={rescheduleDate}
                    onSelect={(date) => {
                      setRescheduleDate(date)
                      setRescheduleCutoff(Date.now())
                      setSelectedTimeSlot('')
                    }}
                    disabled={(date) => calendarDateKey(date) < clinicDateKey(new Date())}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-sm font-semibold text-emerald-950">Select Session (Philippine time)</Label>
                <div className="grid gap-2 sm:grid-cols-2">
                  {APPOINTMENT_SESSIONS.map((session) => (
                    <button
                      key={session.value}
                      type="button"
                      disabled={!rescheduleDate || sessionStart(rescheduleDate, session.value).getTime() <= rescheduleCutoff}
                      aria-pressed={selectedTimeSlot === session.value}
                      onClick={() => setSelectedTimeSlot(session.value)}
                      className={`flex items-center justify-center gap-1 py-2 px-2.5 rounded-md border text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        selectedTimeSlot === session.value
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <Clock className="size-3" />
                      {session.label}
                    </button>
                  ))}
                </div>
              </div>

              {rescheduleDoctorBlocked && <p role="status" className="text-sm text-amber-800">The selected doctor is unavailable. Choose another doctor or find an alternative below.</p>}
              {reschedulingApt.doctor_id && rescheduleDate && selectedTimeSlot && (
                <DoctorRecommendations
                  key={`${reschedulingApt.id}-${calendarDateKey(rescheduleDate)}-${selectedTimeSlot}`}
                  context={{ kind: 'appointment', appointmentId: reschedulingApt.id }}
                  preferredAt={sessionStart(rescheduleDate, selectedTimeSlot).toISOString()}
                  onChoose={applyRecommendation}
                />
              )}

              {/* Note / Reason to send */}
              <div className="space-y-2">
                <Label className="text-sm font-semibold text-emerald-950">Note to Patient</Label>
                <Input
                  value={rescheduleReason}
                  onChange={(e) => setRescheduleReason(e.target.value)}
                  placeholder="e.g., Doctor is unavailable; reassigned to Dr. Smith"
                  className="text-sm"
                />
                {reschedulingApt.status === 'completed' && (
                  <p className="text-xs text-muted-foreground">This note is sent by email and SMS. Do not include sensitive medical information.</p>
                )}
              </div>

              {rescheduleError && <p role="alert" className="text-sm text-destructive">{rescheduleError}</p>}

              {/* Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t">
                <Button variant="outline" onClick={() => setReschedulingApt(null)}>
                  Cancel
                </Button>
                <Button
                  disabled={!rescheduleDate || !selectedTimeSlot || isSubmittingReschedule || rescheduleDoctorBlocked}
                  onClick={handleRescheduleSubmit}
                  className="bg-emerald-700 hover:bg-emerald-800"
                >
                  {isSubmittingReschedule
                    ? 'Saving & Sending...'
                    : reschedulingApt.status === 'completed'
                      ? 'Schedule Follow-up'
                      : 'Update & Notify Patient (Email + SMS)'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}