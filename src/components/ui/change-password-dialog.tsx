'use client'

import { useEffect, useState } from 'react'
import { format } from 'date-fns'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function ChangePasswordDialog({ triggerLabel = 'Change password' }: { triggerLabel?: string }) {
  const supabase = createClient()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ newPassword: '', confirmPassword: '', pin: '' })
  const [saving, setSaving] = useState(false)
  const [pinSent, setPinSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [lastChangedAt, setLastChangedAt] = useState<string | null>(null)

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getUser().then(({ data }: { data: { user: { user_metadata?: Record<string, unknown> } | null } }) => {
      const changedAt = data.user?.user_metadata?.password_changed_at
      if (typeof changedAt === 'string' && !Number.isNaN(new Date(changedAt).getTime())) setLastChangedAt(changedAt)
    }).catch((caught: unknown) => console.error('Could not load password change date:', caught))
  }, [supabase])

  const reset = () => {
    setForm({ newPassword: '', confirmPassword: '', pin: '' })
    setPinSent(false)
    setError(null)
  }

  const sendPin = async () => {
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch('/api/account/change-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'send' }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not send the verification PIN.')
      setForm((current) => ({ ...current, pin: '' }))
      setPinSent(true)
      setNotice('A verification PIN was sent to your account email. Enter it below.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not send the verification PIN. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const changePassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!pinSent || !/^[0-9]{6}$/.test(form.pin) || form.newPassword.length < 8 || form.newPassword !== form.confirmPassword) {
      setError('Enter the six-digit PIN and matching passwords of at least 8 characters.')
      return
    }
    setSaving(true)
    setError(null)
    setNotice(null)
    let responseReceived = false
    try {
      const response = await fetch('/api/account/change-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update', pin: form.pin, password: form.newPassword }),
      })
      const data = await response.json()
      responseReceived = true
      if (!response.ok) {
        if (data.code === 'PIN_USED' || response.status >= 500) {
          setPinSent(false)
          setForm((current) => ({ ...current, pin: '' }))
        }
        throw new Error(data.error || 'Could not update your password.')
      }
      if (typeof data.changedAt !== 'string' || Number.isNaN(new Date(data.changedAt).getTime())) {
        throw new Error('The password may have changed, but confirmation was incomplete. Try signing in before requesting a new PIN.')
      }
      setLastChangedAt(data.changedAt)
      reset()
      setOpen(false)
      setNotice('Password updated.')
    } catch (caught) {
      if (!responseReceived) {
        setPinSent(false)
        setForm((current) => ({ ...current, pin: '' }))
        setError('We could not confirm whether your password changed. Try signing in before requesting a new PIN.')
      } else {
        setError(caught instanceof Error ? caught.message : 'Could not update your password. Please try again.')
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">Last changed: {lastChangedAt ? format(new Date(lastChangedAt), 'PPP p') : 'Not recorded'}</p>
      {!open && notice && <p role="status" className="mb-4 text-sm text-emerald-700">{notice}</p>}
      <Dialog open={open} onOpenChange={(next) => {
        if (saving) return
        setOpen(next)
        reset()
        setNotice(null)
      }}>
        <DialogTrigger><Button variant="outline">{triggerLabel}</Button></DialogTrigger>
        <DialogContent>
          <DialogHeader><DialogTitle>Change password</DialogTitle></DialogHeader>
          <form className="space-y-4 pt-4" onSubmit={changePassword}>
            <p className="text-sm text-muted-foreground">We will send a six-digit PIN to your confirmed account email.</p>
            {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <Button type="button" variant="outline" className="w-full" disabled={saving} onClick={() => void sendPin()}>
              {saving ? 'Please wait...' : pinSent ? 'Resend PIN' : 'Send PIN'}
            </Button>
            {pinSent && <>
              <div className="space-y-2">
                <Label htmlFor="account-password-pin">Email PIN *</Label>
                <Input id="account-password-pin" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={form.pin} onChange={(event) => setForm((current) => ({ ...current, pin: event.target.value }))} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="account-new-password">New password *</Label>
                <Input id="account-new-password" type="password" autoComplete="new-password" value={form.newPassword} onChange={(event) => setForm((current) => ({ ...current, newPassword: event.target.value }))} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="account-confirm-new-password">Confirm new password *</Label>
                <Input id="account-confirm-new-password" type="password" autoComplete="new-password" value={form.confirmPassword} onChange={(event) => setForm((current) => ({ ...current, confirmPassword: event.target.value }))} required />
              </div>
              {form.newPassword.length > 0 && form.newPassword.length < 8 && <p className="text-sm text-amber-700">Password must be at least 8 characters.</p>}
              {form.confirmPassword.length > 0 && form.newPassword !== form.confirmPassword && <p className="text-sm text-amber-700">Passwords do not match.</p>}
              <Button type="submit" className="w-full" disabled={saving || !/^[0-9]{6}$/.test(form.pin) || form.newPassword.length < 8 || form.newPassword !== form.confirmPassword}>
                {saving ? 'Please wait...' : 'Verify PIN and update password'}
              </Button>
            </>}
            <Button type="button" variant="outline" className="w-full" disabled={saving} onClick={() => { setOpen(false); reset(); setNotice(null) }}>Cancel</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
