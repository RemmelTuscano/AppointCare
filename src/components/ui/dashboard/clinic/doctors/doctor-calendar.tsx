'use client'

import { useEffect, useState } from 'react'
import { Calendar } from '@/components/ui/calendar'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { calendarDateKey, clinicDateKey } from '@/lib/doctor-calendar'
import type { Doctor } from '@/types/database'

export function DoctorCalendar({ doctor }: { doctor: Doctor }) {
  const [dates, setDates] = useState<string[]>([])
  const [selected, setSelected] = useState<Date[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const { data, error } = await createClient().from('doctor_unavailable_dates')
          .select('unavailable_date').eq('doctor_id', doctor.id)
        if (error) throw error
        if (active) setDates((data || []).map((entry: { unavailable_date: string }) => entry.unavailable_date))
      } catch (error) {
        console.error('Could not load doctor calendar:', error)
        if (active) {
          setLoadError(true)
          setMessage('Could not load the calendar. Please close it and try again.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [doctor.id])

  const selectedKeys = selected.map(calendarDateKey)

  const save = async (unavailable: boolean) => {
    if (!selectedKeys.length) return
    setSaving(true)
    setMessage(null)
    try {
      const supabase = createClient()
      const { error } = unavailable
        ? await supabase.from('doctor_unavailable_dates').upsert(
          selectedKeys.map((date) => ({ doctor_id: doctor.id, unavailable_date: date })),
          { onConflict: 'doctor_id,unavailable_date', ignoreDuplicates: true },
        )
        : await supabase.from('doctor_unavailable_dates').delete().eq('doctor_id', doctor.id).in('unavailable_date', selectedKeys)
      if (error) throw error
      setDates((current) => unavailable
        ? Array.from(new Set([...current, ...selectedKeys]))
        : current.filter((date) => !selectedKeys.includes(date)))
      setSelected([])
      setMessage(unavailable
        ? 'Selected dates marked unavailable. Existing appointments remain scheduled; review and contact affected patients as needed.'
        : 'Selected dates restored to the doctor’s default availability.')
    } catch (error) {
      console.error('Could not update doctor calendar:', error)
      setMessage('Could not update the selected dates. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Select one or more dates to mark them unavailable or restore the default availability switch. Dates use Philippine time.
        Existing appointments are not changed or automatically notified.
      </p>
      {!doctor.is_available && <p className="text-sm text-amber-700">The doctor’s default availability switch is off, so restoring a date will not enable bookings.</p>}
      {loading ? <p className="text-sm">Loading calendar...</p> : (
        <>
          <Calendar selectedDates={selected} onSelect={(date) => {
            if (!date) return
            const key = calendarDateKey(date)
            setSelected((current) => current.some((item) => calendarDateKey(item) === key)
              ? current.filter((item) => calendarDateKey(item) !== key)
              : [...current, date])
          }}
            marked={(date) => dates.includes(calendarDateKey(date))}
            disabled={(date) => saving || loadError || calendarDateKey(date) < clinicDateKey(new Date())}
            className="rounded-md border border-emerald-100" />
          <p className="text-sm text-muted-foreground">Red dates are unavailable; green dates are selected. Select a date again to deselect it.</p>
          <p className="text-sm" aria-live="polite">
            {selectedKeys.length ? `${selectedKeys.length} selected: ${[...selectedKeys].sort().join(', ')}` : 'No dates selected.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={!selected.length || saving || loadError} onClick={() => void save(true)}>
              {saving ? 'Saving...' : 'Mark unavailable'}
            </Button>
            <Button type="button" variant="outline" disabled={!selected.length || saving || loadError} onClick={() => void save(false)}>
              Restore default availability
            </Button>
            <Button type="button" variant="ghost" disabled={!selected.length || saving} onClick={() => setSelected([])}>
              Clear selection
            </Button>
          </div>
        </>
      )}
      {message && <p role="status" className="text-sm">{message}</p>}
    </div>
  )
}
