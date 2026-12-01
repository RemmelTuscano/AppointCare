'use client'

import Link from 'next/link'
import { useEffect, useEffectEvent, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { notificationsAccepted } from '@/lib/notification-status'
import { formatDoctorName } from '@/lib/doctor-name'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Building2, Calendar, CheckCircle, ChevronDown, Clock, MapPin, Pencil, Plus, Trash2, UserCheck, UserRound, UserX, X, type LucideIcon } from 'lucide-react'
import type { Doctor } from '@/types/database'
import { DoctorCalendar } from './doctor-calendar'

type RegisteredClinic = {
  id: string
  name: string
  address: string
}

const SPECIALIZATIONS = [
  'General Practice',
  'Cardiology',
  'Dermatology',
  'Dentistry',
  'Family Medicine',
  'Internal Medicine',
  'Neurology',
  'Obstetrics and Gynecology',
  'Oncology',
  'Ophthalmology',
  'Orthopedics',
  'Pediatrics',
  'Psychiatry',
  'Radiology',
  'Surgery',
  'Other',
]

export default function ClinicDoctors() {
  const [doctors, setDoctors] = useState<Doctor[]>([])
  const [clinic, setClinic] = useState<RegisteredClinic | null>(null)
  const [newDoctor, setNewDoctor] = useState({ name: '', specialization: '' })
  const [specializationOpen, setSpecializationOpen] = useState(false)
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingDoctorId, setEditingDoctorId] = useState<string | null>(null)
  const [doctorToDelete, setDoctorToDelete] = useState<Doctor | null>(null)
  const [calendarDoctor, setCalendarDoctor] = useState<Doctor | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [updatingDoctorId, setUpdatingDoctorId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState<string | null>(null)
  const supabase = createClient()

  const fetchData = useEffectEvent(async () => {
    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser()
      if (userError || !user) {
        setMessage('Your session has expired. Please sign in again.')
        return
      }

      const { data: ownedClinic, error: clinicError } = await supabase
        .from('clinics')
        .select('id, name, address')
        .eq('user_id', user.id)
        .maybeSingle()

      if (clinicError) {
        setMessage('We could not load your clinic profile. Please try again.')
        return
      }
      const clinic = ownedClinic

      if (!clinic) {
        setMessage('No clinic profile is linked to this account yet.')
        return
      }

      setClinic(clinic)
      const { data, error: doctorsError } = await supabase
        .from('doctors')
        .select('*')
        .eq('clinic_id', clinic.id)
        .order('created_at', { ascending: false })

      if (doctorsError) {
        setMessage('We could not load your doctors. Please try again.')
        return
      }
      setDoctors(data || [])
      setMessage(null)
    } finally {
      setLoading(false)
    }
  })

  useEffect(() => {
    const initialLoad = window.setTimeout(() => {
      void fetchData()
    }, 0)
    return () => window.clearTimeout(initialLoad)
  }, [supabase])

  const saveDoctor = async () => {
    if (!clinic || !newDoctor.name.trim()) return
    setIsSaving(true)

    const request = editingDoctorId
      ? supabase
          .from('doctors')
          .update({ name: newDoctor.name.trim(), specialization: newDoctor.specialization })
          .eq('id', editingDoctorId)
          .eq('clinic_id', clinic.id)
      : supabase
          .from('doctors')
          .insert({ clinic_id: clinic.id, name: newDoctor.name.trim(), specialization: newDoctor.specialization })

    const { data, error } = await request.select().single()

    if (error || !data) {
      setMessage(`We could not ${editingDoctorId ? 'update' : 'add'} this doctor. Please try again.`)
    } else {
      setDoctors((current) => editingDoctorId
        ? current.map((doctor) => doctor.id === data.id ? data : doctor)
        : [data, ...current])
      setMessage(editingDoctorId ? 'Doctor details updated.' : null)
      setNewDoctor({ name: '', specialization: '' })
      setEditingDoctorId(null)
      setSpecializationOpen(false)
      setIsDialogOpen(false)
    }
    setIsSaving(false)
  }

  const editDoctor = (doctor: Doctor) => {
    setEditingDoctorId(doctor.id)
    setNewDoctor({ name: doctor.name, specialization: doctor.specialization || '' })
    setSpecializationOpen(false)
    setMessage(null)
    setIsDialogOpen(true)
  }

  const deleteDoctor = async () => {
    if (!clinic || !doctorToDelete) return
    setIsDeleting(true)

    const { count, error: appointmentsError } = await supabase
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('doctor_id', doctorToDelete.id)
      .in('status', ['pending', 'confirmed'])

    if (appointmentsError || count === null) {
      setMessage('We could not check this doctor’s active appointments. Please try again.')
      setDoctorToDelete(null)
      setIsDeleting(false)
      return
    }

    if (count) {
      setMessage(`${formatDoctorName(doctorToDelete.name, 'Doctor')} has ${count} pending or confirmed appointment${count === 1 ? '' : 's'}. Reassign or reschedule them before deleting this doctor.`)
      setDoctorToDelete(null)
      setIsDeleting(false)
      return
    }

    const { error } = await supabase
      .from('doctors')
      .delete()
      .eq('id', doctorToDelete.id)
      .eq('clinic_id', clinic.id)

    if (error) {
      setMessage('We could not delete this doctor. Please try again.')
    } else {
      setDoctors((current) => current.filter((doctor) => doctor.id !== doctorToDelete.id))
      setMessage(`${formatDoctorName(doctorToDelete.name, 'Doctor')} was removed from your clinic.`)
    }

    setDoctorToDelete(null)
    setIsDeleting(false)
  }

  const toggleAvailability = async (id: string, current: boolean) => {
    setUpdatingDoctorId(id)
    const nextAvailability = !current
    const targetDoctor = doctors.find((d) => d.id === id)

    const { error } = await supabase
      .from('doctors')
      .update({ is_available: nextAvailability })
      .eq('id', id)
    
    if (error) {
      setMessage('We could not update availability. Please try again.')
      setUpdatingDoctorId(null)
      return
    }

    setDoctors((currentDoctors) => currentDoctors.map((doctor) => 
      doctor.id === id ? { ...doctor, is_available: nextAvailability } : doctor
    ))

    // If marked unavailable, check and automate notifications to affected scheduled patients
    if (!nextAvailability && targetDoctor) {
      try {
        const { data: affectedApts } = await supabase
          .from('appointments')
          .select('id')
          .eq('doctor_id', id)
          .in('status', ['pending', 'confirmed'])
          .gte('scheduled_at', new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString())

        if (affectedApts && affectedApts.length > 0) {
          let acceptedCount = 0
          for (const apt of affectedApts) {
            const response = await fetch('/api/notifications/dispatch', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                type: 'doctor_unavailable',
                appointmentId: apt.id,
              }),
            })
            const result = await response.json()
            if (!response.ok || !result.success) throw new Error('Patient alert could not be dispatched.')
            if (notificationsAccepted(result)) acceptedCount++
          }

          setMessage(`${formatDoctorName(targetDoctor.name, 'Doctor')} marked unavailable. Email and SMS were accepted by their providers for ${acceptedCount} of ${affectedApts.length} affected patient(s); delivery is not confirmed. Other channels may have been skipped or failed.`)
          setUpdatingDoctorId(null)
          return
        }
      } catch (err) {
        console.warn('Could not complete automated patient alerts:', err)
        setMessage(`${formatDoctorName(targetDoctor.name, 'Doctor')} was marked unavailable, but some patient alerts could not be sent. Please check the appointments.`)
        setUpdatingDoctorId(null)
        return
      }
      setMessage(`${formatDoctorName(targetDoctor.name, 'Doctor')} marked unavailable. No active upcoming appointments were affected.`)
    } else {
      setMessage(`${formatDoctorName(targetDoctor?.name, 'Doctor')} marked available for patient booking.`)
    }

    setUpdatingDoctorId(null)
  }

  if (loading) return <div className="py-8 sm:py-12 text-center text-xs sm:text-sm text-muted-foreground">Loading doctors...</div>

  const availableDoctors = doctors.filter((doctor) => doctor.is_available).length
  const unavailableDoctors = doctors.length - availableDoctors

  return (
    <div className="space-y-6 sm:space-y-7">
      <div className="flex flex-col justify-between gap-4 sm:gap-6">
        <div>
          <p className="text-[10px] sm:text-xs md:text-sm font-medium text-emerald-700">Clinic workspace</p>
          <h1 className="mt-1 text-2xl sm:text-3xl md:text-4xl font-bold text-emerald-950">Clinic overview</h1>
          <p className="mt-2 text-xs sm:text-sm text-muted-foreground">Manage your clinic profile, care team, and booking availability.</p>
        </div>
        
        <Dialog open={isDialogOpen} onOpenChange={(open) => {
          setIsDialogOpen(open)
          if (!open) {
            setEditingDoctorId(null)
            setNewDoctor({ name: '', specialization: '' })
            setSpecializationOpen(false)
          }
        }}>
          <DialogTrigger onClick={() => {
            setEditingDoctorId(null)
            setNewDoctor({ name: '', specialization: '' })
            setMessage(null)
          }}>
            <Button className="h-9 sm:h-10 text-xs sm:text-sm">
              <Plus className="mr-2 size-3 sm:size-4" /> Add doctor
            </Button>
          </DialogTrigger>
          <DialogContent className="w-[95vw] sm:w-full max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2 sm:gap-4">
              <DialogHeader>
                <DialogTitle className="text-base sm:text-lg">{editingDoctorId ? 'Edit Doctor' : 'Add New Doctor'}</DialogTitle>
              </DialogHeader>
              <button
                type="button"
                aria-label={editingDoctorId ? 'Cancel editing doctor' : 'Cancel adding doctor'}
                title="Cancel"
                onClick={() => {
                  setNewDoctor({ name: '', specialization: '' })
                  setEditingDoctorId(null)
                  setSpecializationOpen(false)
                  setIsDialogOpen(false)
                }}
                className="grid size-9 shrink-0 place-items-center rounded-md border border-red-200 bg-red-50 text-red-600 shadow-sm transition hover:border-red-300 hover:bg-red-100 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="space-y-4 pt-4">
              <div className="space-y-2">
                <Label>Name</Label>
                <Input 
                  value={newDoctor.name}
                  onChange={(e) => setNewDoctor({...newDoctor, name: e.target.value})}
                  placeholder="Dr. John Doe"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="doctor-specialization">Specialization</Label>
                <div className="relative">
                  <button
                    id="doctor-specialization"
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={specializationOpen}
                    onClick={() => setSpecializationOpen((open) => !open)}
                    className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-left text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                  >
                    <span className={newDoctor.specialization ? 'text-foreground' : 'text-muted-foreground'}>
                      {newDoctor.specialization || 'Select a specialization'}
                    </span>
                    <ChevronDown className={`size-4 text-gray-500 transition-transform ${specializationOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {specializationOpen && (
                    <div role="listbox" aria-label="Doctor specialization choices" className="absolute left-0 top-full z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-md border border-emerald-200 bg-white p-1 shadow-xl">
                      {SPECIALIZATIONS.map((specialization) => (
                        <button
                          key={specialization}
                          type="button"
                          role="option"
                          aria-selected={newDoctor.specialization === specialization}
                          onClick={() => {
                            setNewDoctor({ ...newDoctor, specialization })
                            setSpecializationOpen(false)
                          }}
                          className="block w-full rounded px-3 py-2 text-left text-sm text-emerald-950 hover:bg-emerald-50"
                        >
                          {specialization}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <Button disabled={isSaving || !newDoctor.name.trim() || !newDoctor.specialization} onClick={saveDoctor} className="w-full">
                {isSaving ? (editingDoctorId ? 'Saving changes...' : 'Adding doctor...') : (editingDoctorId ? 'Save changes' : 'Add doctor')}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        <Dialog open={doctorToDelete !== null} onOpenChange={(open) => {
          if (!open && !isDeleting) setDoctorToDelete(null)
        }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete doctor?</DialogTitle>
            </DialogHeader>
            <p className="py-4 text-sm text-muted-foreground">
              Remove {formatDoctorName(doctorToDelete?.name, 'this doctor')} from your clinic? This cannot be undone. Doctors with pending or confirmed appointments cannot be deleted.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" disabled={isDeleting} onClick={() => setDoctorToDelete(null)}>Cancel</Button>
              <Button variant="destructive" disabled={isDeleting} onClick={() => void deleteDoctor()}>
                <Trash2 className="mr-2 size-4" />{isDeleting ? 'Deleting...' : 'Delete doctor'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        <Dialog open={calendarDoctor !== null} onOpenChange={(open) => {
          if (!open) setCalendarDoctor(null)
        }}>
          <DialogContent className="w-[95vw] max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2 sm:gap-4">
              <DialogHeader><DialogTitle>Calendar of activities: {calendarDoctor?.name}</DialogTitle></DialogHeader>
              <button
                type="button"
                aria-label="Close calendar of activities"
                title="Close"
                onClick={() => setCalendarDoctor(null)}
                className="grid size-9 shrink-0 place-items-center rounded-md border border-red-200 bg-red-50 text-red-600 shadow-sm transition hover:border-red-300 hover:bg-red-100 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
              >
                <X className="size-4" />
              </button>
            </div>
            {calendarDoctor && <DoctorCalendar key={calendarDoctor.id} doctor={calendarDoctor} />}
          </DialogContent>
        </Dialog>
      </div>

      {message && (
        <div className={`rounded-md border px-4 py-3 text-sm ${message.includes('could not') || message.includes('expired') || message.includes('No clinic') ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
          {message}
        </div>
      )}

      {clinic && (
        <Card className="border-emerald-100 bg-emerald-50/35">
          <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-emerald-700 text-white">
                <Building2 className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-emerald-700">Registered clinic</p>
                <h2 className="truncate text-lg font-semibold text-emerald-950">{clinic.name}</h2>
              </div>
            </div>
            <div className="flex flex-col gap-3 sm:items-end">
              <p className="flex items-center gap-2 text-sm text-muted-foreground sm:text-right">
                <MapPin className="size-4 shrink-0 text-emerald-700" />
                <span>{clinic.address}</span>
              </p>
              <Button asChild variant="outline" size="sm"><Link href="/clinic/account">Edit clinic</Link></Button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <StatCard title="Total doctors" value={doctors.length} icon={Calendar} color="blue" />
        <StatCard title="Default available" value={availableDoctors} icon={CheckCircle} color="green" />
        <StatCard title="Default unavailable" value={unavailableDoctors} icon={Clock} color="yellow" />
      </div>

      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle className="text-emerald-950">Doctors at your clinic</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {doctors.map((doctor) => (
              <Card key={doctor.id} className="transition-transform duration-200 hover:-translate-y-0.5">
                <CardContent className="p-6">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                    <UserRound className="size-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate text-lg font-semibold text-emerald-950">{doctor.name}</h3>
                    <p className="truncate text-sm text-muted-foreground">{doctor.specialization || 'General practice'}</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button type="button" variant="ghost" size="icon-sm" title={`Edit ${doctor.name}`} aria-label={`Edit ${doctor.name}`} onClick={() => editDoctor(doctor)}>
                    <Pencil className="size-4" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" title={`Delete ${doctor.name}`} aria-label={`Delete ${doctor.name}`} className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setDoctorToDelete(doctor)}>
                    <Trash2 className="size-4" />
                  </Button>
                  <div className={cn(
                    "rounded-full p-2",
                    doctor.is_available ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-600"
                  )}>
                    {doctor.is_available ? <UserCheck className="w-5 h-5" /> : <UserX className="w-5 h-5" />}
                  </div>
                </div>
              </div>
              
              <div className="mt-5 flex items-center justify-between border-t border-emerald-100 pt-4">
                <span className="text-sm font-medium text-muted-foreground">
                  {doctor.is_available ? 'Default: available' : 'Default: unavailable'}
                </span>
                <Switch 
                  checked={doctor.is_available}
                  className={updatingDoctorId === doctor.id ? 'pointer-events-none opacity-50' : ''}
                  onCheckedChange={() => toggleAvailability(doctor.id, doctor.is_available)}
                />
              </div>
              <Button type="button" variant="outline" className="mt-4 w-full" onClick={() => setCalendarDoctor(doctor)}>
                <Calendar className="mr-2 size-4" /> Calendar of activities
              </Button>
                </CardContent>
              </Card>
            ))}
          </div>
          {!message && doctors.length === 0 && <p className="py-8 text-center text-muted-foreground">No doctors have been added yet.</p>}
        </CardContent>
      </Card>
    </div>
  )
}

function StatCard({ title, value, icon: Icon, color }: { title: string; value: number; icon: LucideIcon; color: 'blue' | 'yellow' | 'green' }) {
  const palette = {
    blue: 'bg-emerald-100 text-emerald-700',
    yellow: 'bg-amber-100 text-amber-700',
    green: 'bg-teal-100 text-teal-700',
  }

  return (
    <Card className="transition-transform duration-200 hover:-translate-y-0.5">
      <CardContent className="flex items-center justify-between p-6">
        <div>
          <p className="text-sm font-medium text-muted-foreground">{title}</p>
          <p className="mt-2 text-3xl font-bold text-emerald-950">{value}</p>
        </div>
        <div className={`rounded-lg p-3 ${palette[color]}`}><Icon className="size-6" /></div>
      </CardContent>
    </Card>
  )
}

function cn(...classes: string[]) {
  return classes.filter(Boolean).join(' ')
}