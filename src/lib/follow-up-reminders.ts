import type { SupabaseClient } from '@supabase/supabase-js'
import { dispatchAutomatedNotifications } from '@/lib/notifications'

const BATCH_SIZE = 100

type Claim = { reminder_id: string; appointment_id: string; scheduled_at: string }
type FollowUpAppointment = {
  id: string
  patient_id: string
  scheduled_at: string
  patient: { email: string | null; phone: string | null; full_name: string | null } | null
  clinic: { name: string | null; address: string | null } | null
  doctor: { name: string | null } | null
}

export async function processFollowUpReminders(admin: SupabaseClient) {
  let processed = 0
  let needsAttention = 0
  while (processed < BATCH_SIZE) {
    const { data: claim, error: claimError } = await admin.rpc('claim_follow_up_reminder')
      .maybeSingle().overrideTypes<Claim, { merge: false }>()
    if (claimError) throw new Error(`Could not claim follow-up reminder: ${claimError.message}`)
    if (!claim) return { processed, needsAttention, backlog: false }
    processed++
    const { data: appointment, error: lookupError } = await admin.from('appointments')
      .select('id, patient_id, scheduled_at, patient:profiles(email, phone, full_name), clinic:clinics(name, address), doctor:doctors(name)')
      .eq('id', claim.appointment_id).eq('scheduled_at', claim.scheduled_at)
      .eq('status', 'confirmed').not('follow_up_of', 'is', null).maybeSingle()
      .overrideTypes<FollowUpAppointment, { merge: false }>()
    if (lookupError) throw new Error(`Could not check follow-up reminder appointment: ${lookupError.message}`)

    let status: 'accepted' | 'skipped' | 'needs_attention' | 'cancelled' = 'cancelled'
    let emailStatus: 'accepted' | 'skipped' | 'failed' | null = null
    let smsStatus: 'accepted' | 'skipped' | 'failed' | 'warning' | null = null
    if (appointment) {
      try {
        const result = await dispatchAutomatedNotifications({
          type: 'reminder', isFollowUp: true, appointmentId: appointment.id,
          patientUserId: appointment.patient_id, patientEmail: appointment.patient?.email,
          patientPhone: appointment.patient?.phone, patientName: appointment.patient?.full_name,
          clinicName: appointment.clinic?.name, clinicAddress: appointment.clinic?.address,
          doctorName: appointment.doctor?.name, scheduledAt: appointment.scheduled_at,
        })
        emailStatus = result.email.skipped ? 'skipped' : result.email.sent && !result.email.simulated ? 'accepted' : 'failed'
        smsStatus = result.sms.warning ? 'warning' : result.sms.skipped ? 'skipped' : result.sms.sent && !result.sms.simulated ? 'accepted' : 'failed'
        status = emailStatus === 'failed' || smsStatus === 'failed' || smsStatus === 'warning'
          ? 'needs_attention'
          : emailStatus === 'skipped' && smsStatus === 'skipped' ? 'skipped' : 'accepted'
      } catch (error) {
        console.error('Follow-up reminder dispatch failed:', error)
        status = 'needs_attention'
      }
    }
    if (status === 'needs_attention') needsAttention++
    const { data: saved, error: saveError } = await admin.from('follow_up_reminders')
      .update({ status, email_status: emailStatus, sms_status: smsStatus, updated_at: new Date().toISOString() })
      .eq('id', claim.reminder_id).eq('status', 'processing').select('id').maybeSingle()
    if (saveError || !saved) throw new Error(`Could not record follow-up reminder status: ${saveError?.message || 'Claim no longer exists.'}`)
  }
  return { processed, needsAttention, backlog: true }
}
