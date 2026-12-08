import { sendEmail } from './send-email'
import {
  formatScheduleId,
  getConfirmationEmailHtml,
  getRescheduledEmailHtml,
  getDoctorUnavailableEmailHtml,
  getCancelledEmailHtml,
  getReminderEmailHtml,
} from './email-templates'
import { sendSmsNotification } from './sms'
import { formatDoctorName } from './doctor-name'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export { formatScheduleId }

export interface NotificationPayload {
  type: 'created' | 'confirmed' | 'rescheduled' | 'follow_up' | 'doctor_unavailable' | 'cancelled' | 'reminder'
  appointmentId: string
  patientEmail?: string | null
  patientPhone?: string | null
  patientName?: string | null
  patientUserId?: string
  clinicUserId?: string
  clinicName?: string | null
  clinicAddress?: string | null
  clinicPhone?: string | null
  doctorName?: string | null
  doctorSpecialization?: string | null
  scheduledAt: string | Date
  oldScheduledAt?: string | Date
  notes?: string | null
  reason?: string | null
  cancellationRequestApproved?: boolean
  isFollowUp?: boolean
  rescheduleUrl?: string
}

export interface DispatchResult {
  email: { sent: boolean; error?: string; simulated?: boolean; skipped?: boolean }
  sms: { sent: boolean; messageId?: string; simulated?: boolean; warning?: string; error?: string; skipped?: boolean }
  scheduleId: string
  inAppNotifications: Array<{ userId: string; title: string; message: string }>
}

export async function dispatchAutomatedNotifications(
  payload: NotificationPayload
): Promise<DispatchResult> {
  const scheduleId = formatScheduleId(payload.appointmentId)
  const result: DispatchResult = {
    email: { sent: false },
    sms: { sent: false },
    scheduleId,
    inAppNotifications: [],
  }

  let preferences: { email?: boolean; sms?: boolean } | undefined
  let preferencesError = false
  if (payload.type !== 'created' && payload.patientUserId && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
      const [profileResult, authResult] = await Promise.all([
        supabase.from('profiles').select('notification_preferences').eq('id', payload.patientUserId).maybeSingle(),
        supabase.auth.admin.getUserById(payload.patientUserId),
      ])
      preferences = profileResult.data?.notification_preferences || authResult.data.user?.user_metadata?.notification_preferences
      if (!preferences && (profileResult.error || authResult.error)) {
        console.warn('Could not load patient notification preferences.')
        preferencesError = true
      }
    } catch (error) {
      console.warn('Could not load patient notification preferences:', error)
      preferencesError = true
    }
  } else if (payload.type !== 'created' && payload.patientUserId) {
    console.warn('Patient notification preferences cannot be checked: database service is not configured.')
    preferencesError = true
  }

  // 1. Generate Email HTML & Subject
  let emailSubject = ''
  let emailHtml = ''

  switch (payload.type) {
    case 'created':
      emailSubject = `Appointment Request Received [${scheduleId}] - ${payload.clinicName || 'AppointCare'}`
      emailHtml = getConfirmationEmailHtml({
        scheduleId,
        patientName: payload.patientName,
        clinicName: payload.clinicName,
        clinicAddress: payload.clinicAddress,
        clinicPhone: payload.clinicPhone,
        doctorName: payload.doctorName,
        doctorSpecialization: payload.doctorSpecialization,
        scheduledAt: payload.scheduledAt,
        notes: payload.notes,
        isPending: true,
      })
      break

    case 'confirmed':
      emailSubject = `Appointment Confirmed [${scheduleId}] - ${payload.clinicName || 'AppointCare'}`
      emailHtml = getConfirmationEmailHtml({
        scheduleId,
        patientName: payload.patientName,
        clinicName: payload.clinicName,
        clinicAddress: payload.clinicAddress,
        clinicPhone: payload.clinicPhone,
        doctorName: payload.doctorName,
        doctorSpecialization: payload.doctorSpecialization,
        scheduledAt: payload.scheduledAt,
        notes: payload.notes,
        isPending: false,
      })
      break

    case 'rescheduled':
    case 'follow_up':
      emailSubject = `${payload.type === 'follow_up' ? 'Follow-up Appointment Confirmed' : 'Appointment Rescheduled'} [${scheduleId}] - ${payload.clinicName || 'AppointCare'}`
      emailHtml = getRescheduledEmailHtml({
        scheduleId,
        patientName: payload.patientName,
        clinicName: payload.clinicName,
        clinicAddress: payload.clinicAddress,
        doctorName: payload.doctorName,
        doctorSpecialization: payload.doctorSpecialization,
        oldScheduledAt: payload.oldScheduledAt,
        scheduledAt: payload.scheduledAt,
        reason: payload.reason,
        isFollowUp: payload.type === 'follow_up',
      })
      break

    case 'doctor_unavailable':
      emailSubject = `Action Needed: Doctor Unavailable for Appointment [${scheduleId}] - ${payload.clinicName || 'AppointCare'}`
      emailHtml = getDoctorUnavailableEmailHtml({
        scheduleId,
        patientName: payload.patientName,
        clinicName: payload.clinicName,
        doctorName: payload.doctorName,
        scheduledAt: payload.scheduledAt,
        rescheduleUrl: payload.rescheduleUrl || '/patient/appointments',
      })
      break

    case 'cancelled':
      emailSubject = `${payload.cancellationRequestApproved ? 'Appointment Cancellation Approved' : 'Appointment Request Declined'} [${scheduleId}] - ${payload.clinicName || 'AppointCare'}`
      emailHtml = getCancelledEmailHtml({
        scheduleId,
        patientName: payload.patientName,
        clinicName: payload.clinicName,
        doctorName: payload.doctorName,
        scheduledAt: payload.scheduledAt,
        reason: payload.reason,
        cancellationRequestApproved: payload.cancellationRequestApproved,
      })
      break

    case 'reminder':
      emailSubject = `${payload.isFollowUp ? 'Follow-up Appointment' : 'Appointment'} Reminder [${scheduleId}] - ${payload.clinicName || 'AppointCare'}`
      emailHtml = getReminderEmailHtml({
        scheduleId,
        patientName: payload.patientName,
        clinicName: payload.clinicName,
        clinicAddress: payload.clinicAddress,
        doctorName: payload.doctorName,
        scheduledAt: payload.scheduledAt,
      })
      break

    default:
      emailSubject = `Appointment Update [${scheduleId}] - AppointCare`
      emailHtml = getConfirmationEmailHtml({
        scheduleId,
        patientName: payload.patientName,
        clinicName: payload.clinicName,
        doctorName: payload.doctorName,
        scheduledAt: payload.scheduledAt,
        notes: payload.notes,
        isPending: false,
      })
  }

  // 2. Dispatch Email
  if (payload.type === 'created') {
    result.email = { sent: false, skipped: true, error: 'Email is not sent when a request is placed.' }
  } else if (preferencesError) {
    result.email = { sent: false, error: 'Unable to verify patient notification preferences.' }
  } else if (preferences?.email === false) {
    result.email = { sent: false, skipped: true, error: 'Patient has disabled email notifications.' }
  } else if (!payload.patientEmail) {
    result.email = { sent: false, skipped: true, error: 'Patient email address is missing.' }
  } else {
    result.email = await sendEmail({ to: payload.patientEmail, subject: emailSubject, html: emailHtml })
  }

  // 3. Dispatch SMS only when the patient opted in and has a phone number.
  if (payload.type === 'created') {
    result.sms = { sent: false, skipped: true, error: 'SMS is not sent when a request is placed.' }
  } else if (preferencesError) {
    result.sms = { sent: false, error: 'Unable to verify patient notification preferences.' }
  } else if (preferences?.sms === false) {
    result.sms = { sent: false, skipped: true, error: 'Patient has disabled SMS notifications.' }
  } else if (!payload.patientPhone) {
    result.sms = { sent: false, skipped: true, error: 'Patient phone number is missing.' }
  } else {
    const smsRes = await sendSmsNotification({
      to: payload.patientPhone,
      scheduleId,
      type: payload.type,
      patientName: payload.patientName,
      clinicName: payload.clinicName,
      doctorName: payload.doctorName,
      scheduledAt: payload.scheduledAt,
      reason: payload.reason,
    })
    result.sms = {
      sent: smsRes.success,
      messageId: smsRes.messageId,
      warning: smsRes.warning,
      error: smsRes.error,
    }
  }

  // 4. In-App Notifications structures
  if (payload.patientUserId) {
    let patientTitle = ''
    let patientMsg = ''

    if (payload.type === 'created') {
      patientTitle = `Appointment Request Sent (${scheduleId})`
      patientMsg = `Your appointment request for ${payload.clinicName || 'the clinic'} has been received and is pending confirmation.`
    } else if (payload.type === 'confirmed') {
      patientTitle = `Appointment Confirmed (${scheduleId})`
      patientMsg = `Your visit at ${payload.clinicName || 'the clinic'} with ${formatDoctorName(payload.doctorName, 'the assigned doctor')} is confirmed.`
    } else if (payload.type === 'doctor_unavailable') {
      patientTitle = `Doctor Unavailable Notice (${scheduleId})`
      patientMsg = `${formatDoctorName(payload.doctorName, 'Your doctor')} is currently unavailable. The clinic is arranging a reschedule or doctor reassignment and will notify you with the updated session.`
    } else if (payload.type === 'rescheduled') {
      patientTitle = `Appointment Rescheduled (${scheduleId})`
      patientMsg = `Your appointment with ${formatDoctorName(payload.doctorName, 'the doctor')} at ${payload.clinicName || 'the clinic'} is updated.`
    } else if (payload.type === 'follow_up') {
      patientTitle = `Follow-up Appointment Confirmed (${scheduleId})`
      patientMsg = `Your follow-up appointment with ${formatDoctorName(payload.doctorName, 'the doctor')} at ${payload.clinicName || 'the clinic'} is confirmed.`
    } else if (payload.type === 'cancelled') {
      patientTitle = `Appointment Cancelled (${scheduleId})`
      patientMsg = `Your appointment at ${payload.clinicName || 'the clinic'} was cancelled.`
    }

    if (patientTitle) {
      result.inAppNotifications.push({
        userId: payload.patientUserId,
        title: patientTitle,
        message: patientMsg,
      })
    }
  }

  if (payload.clinicUserId && (payload.type === 'created' || payload.type === 'rescheduled' || payload.type === 'follow_up')) {
    result.inAppNotifications.push({
      userId: payload.clinicUserId,
      title: payload.type === 'created' ? `New Booking Request (${scheduleId})` : payload.type === 'follow_up' ? `Follow-up Appointment Confirmed (${scheduleId})` : `Appointment Rescheduled (${scheduleId})`,
      message: `${payload.patientName || 'A patient'} ${payload.type === 'created' ? 'requested an appointment' : payload.type === 'follow_up' ? 'has a follow-up appointment scheduled' : 'rescheduled their appointment'} (Ref: ${scheduleId}).`,
    })
  }

  return result
}

export async function storeInAppNotifications(
  client: SupabaseClient,
  appointmentId: string,
  event: NotificationPayload['type'],
  result: DispatchResult,
) {
  if (!result.inAppNotifications.length) return
  const { error } = await client.from('notifications').insert(
    result.inAppNotifications.map((item) => ({
      user_id: item.userId,
      type: 'in_app',
      title: item.title,
      message: item.message,
      metadata: { appointment_id: appointmentId, schedule_id: result.scheduleId, event },
    })),
  )
  if (error) throw new Error(`Failed to store in-app notifications: ${error.message}`)
}
