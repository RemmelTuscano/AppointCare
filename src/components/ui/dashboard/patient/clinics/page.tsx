'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Activity, ArrowLeft, Baby, BadgeCheck, Building2, CalendarDays, CheckCircle2, ChevronRight, CircleAlert, ClipboardList, Clock3, FlaskConical, HeartPulse, MapPin, PersonStanding, ScanLine, Smile, Stethoscope, UserCheck, UserRound, type LucideIcon } from 'lucide-react'
import { getServicesBySpecialization } from '@/lib/services'
import { calendarDateKey, clinicDateKey } from '@/lib/doctor-calendar'
import { APPOINTMENT_SESSIONS, sessionForDate, sessionLabel, sessionStart, type AppointmentSession } from '@/lib/appointment-session'
import { CLINIC_TYPES, UNCLASSIFIED_CLINIC_TYPE, clinicCategory, type ClinicCategory } from '@/lib/clinic-types'
import { ClinicRatings } from '@/components/ui/clinic-ratings'
import { getAppointmentPage } from '@/lib/appointment-pagination'
import { AppointmentPagination } from '@/components/ui/dashboard/appointment-pagination'
import { DoctorRecommendations } from '@/components/ui/doctor-recommendations'
import { normalizedSpecialization, type DoctorRecommendation } from '@/lib/doctor-recommendations'

const categoryDetails: Record<ClinicCategory, { icon: LucideIcon; description: string; surface: string; accent: string }> = {
  'General Medicine': { icon: Stethoscope, description: 'Everyday care and consultations', surface: 'border-emerald-200 bg-emerald-50', accent: 'bg-emerald-100 text-emerald-800' },
  Dental: { icon: Smile, description: 'Oral health and dental care', surface: 'border-sky-200 bg-sky-50', accent: 'bg-sky-100 text-sky-800' },
  Pediatrics: { icon: Baby, description: 'Care for children and families', surface: 'border-amber-200 bg-amber-50', accent: 'bg-amber-100 text-amber-800' },
  'OB-GYN': { icon: HeartPulse, description: 'Obstetric and gynecologic care', surface: 'border-rose-200 bg-rose-50', accent: 'bg-rose-100 text-rose-800' },
  'Specialty Medicine': { icon: Activity, description: 'Explore specialized care', surface: 'border-violet-200 bg-violet-50', accent: 'bg-violet-100 text-violet-800' },
  'Diagnostic Laboratory': { icon: FlaskConical, description: 'Laboratory and diagnostic services', surface: 'border-cyan-200 bg-cyan-50', accent: 'bg-cyan-100 text-cyan-800' },
  'Medical Imaging': { icon: ScanLine, description: 'Imaging and diagnostic services', surface: 'border-indigo-200 bg-indigo-50', accent: 'bg-indigo-100 text-indigo-800' },
  'Physical Therapy': { icon: PersonStanding, description: 'Movement and rehabilitation care', surface: 'border-teal-200 bg-teal-50', accent: 'bg-teal-100 text-teal-800' },
  Unclassified: { icon: ClipboardList, description: 'Clinics without a listed type', surface: 'border-slate-200 bg-slate-50', accent: 'bg-slate-200 text-slate-800' },
}

type ClinicDoctor = {
  id: string
  name: string
  specialization: string | null
  is_available: boolean
  doctor_unavailable_dates: { unavailable_date: string }[]
}

type Clinic = {
  id: string
  name: string
  address: string
  clinic_type: string | null
  is_verified: boolean | null
  doctors: ClinicDoctor[] | null
}

type BookingResult = {
  type: 'success' | 'error'
  title: string
  message: string
  scheduledAt?: string
}

export default function PatientClinics() {
  const [selectedTime, setSelectedTime] = useState<AppointmentSession | ''>('')
  const [sessionCutoff, setSessionCutoff] = useState(0)
  const [clinics, setClinics] = useState<Clinic[]>([])
  const [selectedCategory, setSelectedCategory] = useState<ClinicCategory | null>(null)
  const [clinicPage, setClinicPage] = useState(1)
  const [selectedClinic, setSelectedClinic] = useState<Clinic | null>(null)
  const [doctors, setDoctors] = useState<ClinicDoctor[]>([])
  const [selectedDate, setSelectedDate] = useState<Date>()
  const [selectedDoctor, setSelectedDoctor] = useState('')
  const [bookingStarted, setBookingStarted] = useState(false)
  const [notes, setNotes] = useState('')
  const [selectedService, setSelectedService] = useState('')
  const [availableServices, setAvailableServices] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState<string | null>(null)
  const [directoryWarning, setDirectoryWarning] = useState<string | null>(null)
  const [isBookingConfirmationOpen, setIsBookingConfirmationOpen] = useState(false)
  const [isBooking, setIsBooking] = useState(false)
  const [bookingResult, setBookingResult] = useState<BookingResult | null>(null)
  const supabase = createClient()
  const router = useRouter()
  const categories: ClinicCategory[] = [...CLINIC_TYPES]
  if (clinics.some((clinic) => clinicCategory(clinic.clinic_type) === UNCLASSIFIED_CLINIC_TYPE)) {
    categories.push(UNCLASSIFIED_CLINIC_TYPE)
  }
  const categoryClinics = clinics.filter((clinic) => clinicCategory(clinic.clinic_type) === selectedCategory)
  const categoryPage = getAppointmentPage(categoryClinics, clinicPage)
  const SelectedCategoryIcon = selectedCategory ? categoryDetails[selectedCategory].icon : null
  const selectedDoctorBlocked = !!selectedDate && !!doctors.find((doctor) => doctor.id === selectedDoctor)
    ?.doctor_unavailable_dates.some((entry) => entry.unavailable_date === calendarDateKey(selectedDate))

  useEffect(() => {
    const fetchClinics = async () => {
      try {
        const response = await fetch('/api/clinics')
        const payload = await response.json()
        if (!response.ok) throw new Error(payload.error || 'Unable to load the clinic directory.')

        setClinics(payload.clinics || [])
        setMessage(null)
        setDirectoryWarning(typeof payload.warning === 'string' ? payload.warning : null)
        const requestedClinic = new URLSearchParams(window.location.search).get('clinic')
        const match = requestedClinic ? (payload.clinics || []).find((clinic: Clinic) => clinic.id === requestedClinic) : null
        if (match) {
          setSelectedCategory(clinicCategory(match.clinic_type))
          setSelectedClinic(match)
          setDoctors(match.doctors?.filter((doctor: ClinicDoctor) => doctor.is_available) || [])
        }
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Unable to load the clinic directory.')
      } finally {
        setLoading(false)
      }
    }
    fetchClinics()
  }, [])

  const loadDoctors = (clinic: Clinic) => {
    setSelectedClinic(clinic)
    const availableDocs = clinic.doctors?.filter((doctor) => doctor.is_available) || []
    setDoctors(availableDocs)
    setSelectedDoctor('')
    setSelectedDate(undefined)
    setSelectedTime('')
    setNotes('')
    setSelectedService('')
    setAvailableServices([])
    setBookingStarted(false)
  }

  const handleDoctorSelection = (doctorId: string) => {
    const selected = doctors.find((d) => d.id === doctorId)
    
    // Load services based on doctor's specialization only
    let services: string[] = []
    
    if (selected?.specialization) {
      services = getServicesBySpecialization(selected.specialization)
      console.log(`[ServiceDebug] Doctor: ${selected.name}, Specialization: "${selected.specialization}", Services:`, services)
    } else {
      console.log('[ServiceDebug] Doctor has no specialization assigned')
    }
    
    console.log('[ServiceDebug] Setting services state:', services)
    
    setSelectedDoctor(doctorId)
    setAvailableServices(services)
    
    if (services.length > 0) {
      setSelectedService(services[0])
      console.log('[ServiceDebug] Pre-selecting first service:', services[0])
    } else {
      setSelectedService('')
      console.log('[ServiceDebug] No services available for this doctor')
    }
  }

  const bookAppointment = async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user || !selectedClinic || !selectedDate || !selectedDoctor || !selectedTime || !selectedService) {
      setBookingResult({
        type: 'error',
        title: 'Appointment request not sent',
        message: !user ? 'Your session has expired. Please sign in again.' : 'Please complete all required fields: clinic, doctor, date, session, and service.',
      })
      return
    }
    setIsBooking(true)
    setIsBookingConfirmationOpen(false)

    const scheduledAt = sessionStart(selectedDate, selectedTime)

    const chosenDoctor = doctors.find((d) => d.id === selectedDoctor)

    let bookingResponse: Response
    let bookingPayload: { error?: string; code?: string; appointment?: { id: string; scheduled_at: string } }
    try {
      bookingResponse = await fetch('/api/appointments/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clinicId: selectedClinic.id,
          doctorId: selectedDoctor,
          scheduledAt: scheduledAt.toISOString(),
          notes,
          service: selectedService,
        }),
      })
      bookingPayload = await bookingResponse.json()
    } catch (error) {
      setBookingResult({
        type: 'error',
        title: 'Appointment request not sent',
        message: error instanceof Error ? error.message : 'We could not request this appointment. Please try again.',
      })
      setIsBooking(false)
      return
    }

    if (!bookingResponse.ok || !bookingPayload.appointment) {
      setBookingResult({
        type: 'error',
        title: 'Appointment request not sent',
        message: bookingPayload.error || 'We could not request this appointment. Please try again.',
      })
      if (bookingResponse.status === 409 && bookingPayload.code === 'CLINIC_UNAVAILABLE') {
        setSelectedClinic(null)
        setDoctors([])
        setSelectedDoctor('')
        setSelectedDate(undefined)
        setBookingStarted(false)
      }
      setIsBooking(false)
      return
    }

    const apt = bookingPayload.appointment

    let notificationMessage = 'Email and SMS will be sent after clinic confirmation, according to your notification preferences.'
    try {
      const notificationResponse = await fetch('/api/notifications/dispatch', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'created', appointmentId: apt.id }),
      })
      const notificationResult = await notificationResponse.json()
      if (!notificationResponse.ok || !notificationResult.success) {
        notificationMessage += ' In-app notifications could not be saved; please check your appointments for updates.'
      }
    } catch (error) {
      console.error('Failed to dispatch booking in-app notifications:', error)
      notificationMessage += ' In-app notifications could not be saved; please check your appointments for updates.'
    }

    setSelectedClinic(null)
    setSelectedDate(undefined)
    setSelectedDoctor('')
    setNotes('')
    setBookingResult({
      type: 'success',
      title: 'Appointment requested',
      message: `Your request has been sent to ${selectedClinic.name}${chosenDoctor?.name ? ` with ${chosenDoctor.name}` : ''}. ${notificationMessage}`,
      scheduledAt: apt.scheduled_at,
    })
    setIsBooking(false)
  }

  const applyRecommendation = async (recommendation: DoctorRecommendation, signal: AbortSignal) => {
    if (!selectedClinic) throw new Error('The clinic is no longer selected.')
    const response = await fetch('/api/clinics', { cache: 'no-store', signal })
    const payload = await response.json()
    if (!response.ok || !Array.isArray(payload.clinics)) throw new Error(payload.error || 'Could not refresh the clinic directory.')
    const currentClinic = payload.clinics.find((clinic: Clinic) => clinic.id === selectedClinic.id) as Clinic | undefined
    const original = currentClinic?.doctors?.find((doctor) => doctor.id === selectedDoctor)
    const doctor = currentClinic?.doctors?.find((item) => item.id === recommendation.doctorId)
    const specialty = normalizedSpecialization(recommendation.specialization)
    const day = clinicDateKey(new Date(recommendation.scheduledAt))
    if (signal.aborted) return
    if (!currentClinic?.is_verified || !original || normalizedSpecialization(original.specialization) !== specialty ||
      !doctor?.is_available || normalizedSpecialization(doctor.specialization) !== specialty ||
      doctor.doctor_unavailable_dates.some((date) => date.unavailable_date === day) ||
      !getServicesBySpecialization(doctor.specialization).includes(selectedService)) {
      throw new Error('Doctor details or availability changed. Refresh alternatives and try again.')
    }
    const [year, month, date] = day.split('-').map(Number)
    setSelectedClinic(currentClinic)
    setDoctors(currentClinic.doctors?.filter((item) => item.is_available) || [])
    setSelectedDoctor(doctor.id)
    setAvailableServices(getServicesBySpecialization(doctor.specialization))
    setSelectedDate(new Date(year, month - 1, date))
    setSelectedTime(sessionForDate(new Date(recommendation.scheduledAt)))
    setSessionCutoff(Date.now())
  }

  return (
    <div className="space-y-7">
      {!selectedClinic && (
        <header>
          <p className="text-[10px] font-bold uppercase text-primary sm:text-xs">Book your next visit</p>
          <h1 className="mt-1 font-heading text-2xl font-medium text-foreground sm:text-3xl md:text-4xl">Find a clinic</h1>
          <p className="mt-2 text-xs text-muted-foreground sm:text-sm">Browse clinics and request an appointment with an available doctor at a verified clinic.</p>
        </header>
      )}

      {message && (
        <div role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {message}
        </div>
      )}

      {directoryWarning && (
        <div role="status" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {directoryWarning}
        </div>
      )}

      {loading && <div className="py-12 text-center text-muted-foreground">Loading clinic directory...</div>}

      {!loading && !message && !selectedClinic && !selectedCategory && (
        <section aria-labelledby="clinic-categories-heading">
          <Card>
            <CardHeader className="px-4 py-4 sm:px-6 sm:py-5">
              <CardTitle id="clinic-categories-heading" className="font-heading text-base text-foreground sm:text-lg">Choose a clinic type</CardTitle>
              <p className="text-xs text-muted-foreground sm:text-sm">Select a category to explore clinics.</p>
            </CardHeader>
            <CardContent className="grid gap-3 px-4 pb-4 sm:grid-cols-2 sm:px-6 sm:pb-6 xl:grid-cols-3">
              {categories.map((category) => {
                const { icon: Icon, description, surface, accent } = categoryDetails[category]
                const count = clinics.filter((clinic) => clinicCategory(clinic.clinic_type) === category).length
                return (
                  <button
                    key={category}
                    type="button"
                    onClick={() => { setSelectedCategory(category); setClinicPage(1) }}
                    className={`group flex items-start gap-3 rounded-xl border p-4 text-left transition-all hover:shadow-md motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${surface}`}
                  >
                    <span className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${accent}`}>
                      <Icon aria-hidden="true" className="size-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-slate-950">{category}</span>
                      <span className="mt-1 block text-xs text-slate-600">{description}</span>
                      <span className={`mt-3 inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${accent}`}>{count} clinic{count === 1 ? '' : 's'}</span>
                    </span>
                    <ChevronRight aria-hidden="true" className="mt-1 size-4 shrink-0 text-slate-600 transition-transform motion-safe:group-hover:translate-x-0.5 motion-reduce:transition-none" />
                  </button>
                )
              })}
            </CardContent>
          </Card>
        </section>
      )}

      {!loading && !selectedClinic && selectedCategory && <section className="space-y-5">
        <Button variant="ghost" className="px-0 text-emerald-800" onClick={() => setSelectedCategory(null)}>
          <ArrowLeft className="mr-2 size-4" /> Back to clinic types
        </Button>
        <div className={`flex items-center gap-4 rounded-xl border p-4 sm:p-5 ${categoryDetails[selectedCategory].surface}`}>
          <span className={`flex size-12 shrink-0 items-center justify-center rounded-lg ${categoryDetails[selectedCategory].accent}`}>
            {SelectedCategoryIcon && <SelectedCategoryIcon aria-hidden="true" className="size-6" />}
          </span>
          <div>
            <h2 className="font-heading text-xl font-medium text-slate-950 sm:text-2xl">{selectedCategory}</h2>
            <p className="mt-1 text-sm text-slate-700">{categoryClinics.length} clinic{categoryClinics.length === 1 ? '' : 's'} in this category</p>
          </div>
        </div>
        <div className="grid max-h-[min(70vh,48rem)] gap-4 overflow-y-auto overflow-x-hidden pb-4 pr-2 md:grid-cols-2">
          {categoryPage.items.map((clinic) => (
            <Card key={clinic.id} className="flex h-full flex-col">
              <CardHeader className="flex flex-row items-start gap-3 space-y-0 p-5 pb-0">
                <span className={`flex size-10 shrink-0 items-center justify-center rounded-md ${categoryDetails[selectedCategory].accent}`}><Building2 aria-hidden="true" className="size-5" /></span>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">{clinic.is_verified ? 'Verified clinic' : 'Pending verification'}</p>
                  <CardTitle className="mt-1 break-words font-heading text-base text-foreground sm:text-lg">
                    {clinic.name}
                    {clinic.is_verified && <><BadgeCheck aria-hidden="true" className="ml-1 inline-block size-4 text-primary" /><span className="sr-only"> (verified)</span></>}
                  </CardTitle>
                </div>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-4 p-5">
                <div className="flex items-start gap-2 text-sm text-muted-foreground">
                  <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span className="break-words">{clinic.address}</span>
                </div>
                {clinic.is_verified && <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <UserCheck aria-hidden="true" className="size-4 shrink-0" />
                  {clinic.doctors?.filter((doctor) => doctor.is_available).length || 0} doctors available
                </div>}
                <ClinicRatings clinicId={clinic.id} clinicName={clinic.name} />
                <Button className="mt-auto w-full" disabled={!clinic.is_verified || !clinic.doctors?.some((doctor) => doctor.is_available)} onClick={() => loadDoctors(clinic)}>
                  {!clinic.is_verified ? 'Pending verification' : clinic.doctors?.some((doctor) => doctor.is_available) ? 'View clinic' : 'No doctors available'}
                </Button>
              </CardContent>
            </Card>
          ))}
          {!message && categoryClinics.length === 0 && (
            <Card className="w-full md:col-span-2">
              <CardContent className="flex flex-col items-center p-8 text-center sm:p-12">
                <span className="flex size-10 items-center justify-center rounded-md bg-muted text-primary"><Building2 aria-hidden="true" className="size-5" /></span>
                <p className="mt-4 font-heading text-base font-semibold text-foreground">No clinics here yet</p>
                <p className="mt-1 text-sm text-muted-foreground">No clinics are available in this category yet.</p>
                <Button variant="outline" className="mt-5" onClick={() => setSelectedCategory(null)}>
                  Explore other types <ChevronRight aria-hidden="true" className="ml-1 size-4" />
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
        <AppointmentPagination {...categoryPage} ariaLabel="Clinic pages" onPageChange={setClinicPage} />
      </section>
      }

      {!loading && selectedClinic && (
        <section className="space-y-5 sm:space-y-6">
          <Button variant="outline" size="lg" className="gap-2.5 px-3 text-primary" onClick={() => setSelectedClinic(null)}>
            <span className="flex size-7 items-center justify-center rounded-md bg-primary/10">
              <ArrowLeft aria-hidden="true" className="size-4" />
            </span>
            Back to clinics
          </Button>

          <div className="border-b border-emerald-100 pb-4 sm:pb-5">
            <p className="text-[10px] sm:text-xs md:text-sm font-medium text-emerald-700">Clinic information</p>
            <h2 className="mt-1 text-2xl sm:text-3xl md:text-4xl font-bold text-emerald-950">
              {selectedClinic.name}
              {selectedClinic.is_verified && <><BadgeCheck aria-hidden="true" className="ml-1 inline-block size-5 text-primary" /><span className="sr-only"> (verified)</span></>}
            </h2>
            <div className="mt-2 sm:mt-3 flex items-center gap-2 text-xs sm:text-sm text-muted-foreground">
              <MapPin className="size-3 sm:size-4 flex-shrink-0" /> {selectedClinic.address}
            </div>
            <div className="mt-4"><ClinicRatings clinicId={selectedClinic.id} clinicName={selectedClinic.name} /></div>
          </div>

          {!selectedClinic.is_verified ? (
            <p className="text-sm text-muted-foreground">This clinic is pending verification and cannot accept appointment requests yet.</p>
          ) : !bookingStarted ? (
            <Card>
              <CardHeader className="px-4 sm:px-6 py-4 sm:py-5">
                <CardTitle className="text-base sm:text-lg">Choose a doctor</CardTitle>
                <p className="text-xs sm:text-sm text-muted-foreground">Select an available doctor to continue with your appointment request.</p>
              </CardHeader>
              <CardContent className="space-y-4 sm:space-y-5 px-4 sm:px-6 py-4 sm:py-5">
                <div className="grid gap-2 sm:gap-3 grid-cols-1 sm:grid-cols-2">
                  {doctors.map((doctor) => (
                    <button
                      key={doctor.id}
                      onClick={() => handleDoctorSelection(doctor.id)}
                      className={cn(
                        'rounded-md border p-4 text-left transition-colors focus:outline-none focus:ring-3 focus:ring-emerald-100',
                        selectedDoctor === doctor.id
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-950'
                          : 'border-border hover:border-emerald-300 hover:bg-emerald-50/40',
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <UserRound className="mt-0.5 size-5 text-emerald-700" />
                        <div>
                          <p className="font-medium">{doctor.name}</p>
                          <p className="mt-1 text-sm text-muted-foreground">{doctor.specialization || 'General practice'}</p>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
                <Button disabled={!selectedDoctor} onClick={() => setBookingStarted(true)}>Continue to booking</Button>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>Request an appointment</CardTitle>
                <p className="text-sm text-muted-foreground">
                  Booking with {doctors.find((doctor) => doctor.id === selectedDoctor)?.name}
                </p>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:gap-8">
                  <section className="min-w-0" aria-labelledby="booking-date-heading">
                    <h3 id="booking-date-heading" className="flex items-center gap-2 font-semibold text-emerald-950"><CalendarDays className="size-4 text-emerald-700" /> Select a date</h3>
                    <p className="mt-1 text-sm text-muted-foreground">Appointments are available Monday to Saturday. Select a date to check options; times are Philippine time.</p>
                    <Calendar
                      mode="single"
                      selected={selectedDate}
                      onSelect={(date) => {
                        setSelectedDate(date)
                        setSelectedTime('')
                        setSessionCutoff(Date.now())
                      }}
                      disabled={(date) => calendarDateKey(date) < clinicDateKey(new Date()) || date.getDay() === 0}
                      className="mt-4 rounded-md border border-emerald-100 bg-white"
                    />
                  </section>
                  <section className="min-w-0" aria-labelledby="booking-time-heading">
                    <h3 id="booking-time-heading" className="flex items-center gap-2 font-semibold text-emerald-950"><Clock3 className="size-4 text-emerald-700" /> Select a session</h3>
                    <p className="mt-1 text-sm text-muted-foreground">{selectedDate ? selectedDate.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : 'Choose a date for your appointment.'}</p>
                    <div className="mt-4 grid gap-2">
                      {APPOINTMENT_SESSIONS.map((session) => (
                        <Button
                          key={session.value}
                          type="button"
                          variant={selectedTime === session.value ? 'default' : 'outline'}
                          aria-pressed={selectedTime === session.value}
                          disabled={!selectedDate || sessionStart(selectedDate, session.value).getTime() <= sessionCutoff}
                          className="w-full"
                          onClick={() => setSelectedTime(session.value)}
                        >
                          {session.label}
                        </Button>
                      ))}
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">Each session accepts up to 10 appointments per clinic and closes when it starts.</p>
                    {selectedDoctorBlocked && <p role="status" className="mt-2 text-sm text-amber-800">This doctor is unavailable on the selected date. Choose another date or find an alternative below.</p>}
                  </section>
                </div>
                <div>
                  <label htmlFor="appointment-service" className="mb-3 block font-medium text-emerald-950">
                    Service <span className="text-destructive">*</span>
                  </label>
                  {availableServices.length > 0 ? (
                    <select
                      id="appointment-service"
                      name="service"
                      className="w-full rounded-md border border-input bg-white px-3 py-2.5 outline-none focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100"
                      value={selectedService}
                      onChange={(e) => setSelectedService(e.target.value)}
                    >
                      <option value="">-- Select a service --</option>
                      {availableServices.map((service) => (
                        <option key={service} value={service}>{service}</option>
                      ))}
                    </select>
                  ) : (
                    <div className="w-full rounded-md border border-input bg-muted px-3 py-2.5 text-muted-foreground">
                      Select a doctor first to see available services
                    </div>
                  )}
                </div>
                {selectedDoctor && selectedDate && selectedTime && selectedService && (
                  <DoctorRecommendations
                    key={`${selectedClinic.id}-${selectedDoctor}-${calendarDateKey(selectedDate)}-${selectedTime}-${selectedService}`}
                    context={{ kind: 'booking', clinicId: selectedClinic.id, doctorId: selectedDoctor, service: selectedService }}
                    preferredAt={sessionStart(selectedDate, selectedTime).toISOString()}
                    onChoose={applyRecommendation}
                  />
                )}
                <div>
                  <label htmlFor="appointment-notes" className="mb-3 block font-medium text-emerald-950">Notes (optional)</label>
                  <textarea
                    id="appointment-notes"
                    name="notes"
                    className="h-24 w-full resize-none rounded-md border border-input p-3 outline-none focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100"
                    placeholder="Any specific concerns..."
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button variant="outline" className="sm:flex-1" onClick={() => setBookingStarted(false)}>Back to doctor selection</Button>
                  <Button className="sm:flex-1" disabled={!selectedDate || !selectedTime || !selectedService || selectedDoctorBlocked} onClick={() => setIsBookingConfirmationOpen(true)}>
                    <CheckCircle2 className="mr-2 size-4" /> Review request
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </section>
      )}

      <Dialog open={isBookingConfirmationOpen} onOpenChange={setIsBookingConfirmationOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm appointment request</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 pt-2 text-sm">
            <p className="text-muted-foreground">Please review the details before sending your request.</p>
            <dl className="grid gap-3 rounded-md border border-border/70 bg-muted/40 p-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs font-semibold uppercase text-muted-foreground">Clinic</dt>
                <dd className="mt-1 font-medium text-foreground">{selectedClinic?.name}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-muted-foreground">Doctor</dt>
                <dd className="mt-1 font-medium text-foreground">{doctors.find((doctor) => doctor.id === selectedDoctor)?.name || 'To be assigned'}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-muted-foreground">Date</dt>
                <dd className="mt-1 font-medium text-foreground">{selectedDate?.toLocaleDateString()}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-muted-foreground">Session</dt>
                <dd className="mt-1 font-medium text-foreground">{selectedTime ? sessionLabel(selectedTime) : ''}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-muted-foreground">Service</dt>
                <dd className="mt-1 font-medium text-foreground">{selectedService}</dd>
              </div>
              {notes.trim() && (
                <div className="sm:col-span-2">
                  <dt className="text-xs font-semibold uppercase text-muted-foreground">Notes</dt>
                  <dd className="mt-1 whitespace-pre-wrap text-foreground">{notes}</dd>
                </div>
              )}
            </dl>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" disabled={isBooking} onClick={() => setIsBookingConfirmationOpen(false)}>Back</Button>
              <Button disabled={isBooking} onClick={() => void bookAppointment()}>
                {isBooking ? 'Sending request...' : 'Confirm request'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={bookingResult !== null} onOpenChange={(open) => { if (!open) setBookingResult(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              {bookingResult?.type === 'success'
                ? <CheckCircle2 className="size-5 text-emerald-600" />
                : <CircleAlert className="size-5 text-destructive" />}
              {bookingResult?.title}
            </DialogTitle>
          </DialogHeader>
          {bookingResult && (
            <div className="space-y-4 pt-2 text-sm">
              <p className="text-muted-foreground">{bookingResult.message}</p>
              {bookingResult.scheduledAt && (
                <p className="text-muted-foreground">
                  Requested date: <span className="font-medium text-foreground">{new Date(bookingResult.scheduledAt).toLocaleDateString(undefined, { timeZone: 'Asia/Manila' })}</span>
                </p>
              )}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button variant="outline" onClick={() => setBookingResult(null)}>Close</Button>
                {bookingResult.type === 'success' && (
                  <Button onClick={() => { setBookingResult(null); router.push('/patient/appointments') }}>View my appointments</Button>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function cn(...classes: string[]) {
  return classes.filter(Boolean).join(' ')
}