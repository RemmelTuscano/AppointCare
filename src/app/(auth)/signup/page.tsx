'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { getSiteUrl } from '@/lib/utils'
import { normalizePhilippineMobileNumber } from '@/lib/phone'
import { SIGNUP_ADDRESS_SUGGESTIONS } from '@/lib/signup-addresses'
import { CLINIC_TYPES } from '@/lib/clinic-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Stethoscope, User, MapPin, Mail, Lock, Phone, ArrowLeft, AlertCircle, Check, ChevronDown, Eye, EyeOff } from 'lucide-react'

type SignupFormData = {
  fullname?: string
  clinicName?: string
  clinicType?: string
  email: string
  address: string
  phone: string
  password: string
  confirmPassword: string
}

type SignupSubmit = (event: React.FormEvent<HTMLFormElement>, role: 'patient' | 'clinic', formData: SignupFormData) => void

function digitsOnly(value: string) {
  return `${value.startsWith('+') ? '+' : ''}${value.replace(/\D/g, '')}`
}

function validateEmail(email: string): boolean {
  return /^[^\s@]+@gmail\.com$/.test(email.toLowerCase())
}

function calculatePasswordStrength(password: string): 'weak' | 'fair' | 'good' | 'strong' {
  if (password.length < 6) return 'weak'
  if (password.length < 8) return 'fair'
  if (password.length < 12) return 'good'
  if (/[A-Z]/.test(password) && /[0-9]/.test(password) && /[!@#$%^&*]/.test(password)) return 'strong'
  return 'good'
}

function getPasswordStrengthColor(strength: 'weak' | 'fair' | 'good' | 'strong'): string {
  switch (strength) {
    case 'weak':
      return 'bg-red-500'
    case 'fair':
      return 'bg-orange-500'
    case 'good':
      return 'bg-blue-500'
    case 'strong':
      return 'bg-green-500'
  }
}

function PasswordInput({ id, value, onChange, invalid, confirm = false }: {
  id: string
  value: string
  onChange: (value: string) => void
  invalid: boolean
  confirm?: boolean
}) {
  const [visible, setVisible] = useState(false)
  const name = confirm ? 'confirm password' : 'password'

  return (
    <div className="relative">
      {!confirm && <Lock className="absolute left-3 top-3 h-4 w-4 text-gray-400" />}
      <Input
        id={id}
        type={visible ? 'text' : 'password'}
        className={`${confirm ? '' : 'pl-10'} pr-10 text-xs sm:text-sm h-9 sm:h-10 ${invalid ? 'border-red-500' : ''}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="new-password"
        placeholder="••••••"
        required
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        aria-label={`${visible ? 'Hide' : 'Show'} ${name}`}
        aria-pressed={visible}
        aria-controls={id}
        className="absolute inset-y-0 right-0 flex items-center px-3 text-[#587269] transition hover:text-[#174c40] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4f9a6d]"
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  )
}

function AddressInput({ id, value, onChange, placeholder, invalid }: {
  id: string
  value: string
  onChange: (value: string) => void
  placeholder: string
  invalid: boolean
}) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const containerRef = useRef<HTMLDivElement>(null)
  const interactingWithList = useRef(false)
  const matches = SIGNUP_ADDRESS_SUGGESTIONS.filter((address) =>
    address.toLowerCase().includes(value.trim().toLowerCase()),
  )
  const listId = `${id}-suggestions`

  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])

  useEffect(() => {
    if (open && activeIndex >= 0) {
      document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex, listId, open])

  const selectAddress = (address: string) => {
    onChange(address)
    setOpen(false)
    setActiveIndex(-1)
  }

  return (
    <div ref={containerRef} onBlur={(event) => {
      if (!interactingWithList.current && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }}>
      <div className="relative">
        <MapPin className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-gray-400" />
        <Input
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
          aria-describedby={`${id}-help`}
          aria-invalid={invalid}
          className={`pl-10 pr-10 text-xs sm:text-sm h-9 sm:h-10 ${invalid ? 'border-red-500' : ''}`}
          value={value}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            onChange(event.target.value)
            setActiveIndex(-1)
            setOpen(true)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              setOpen(true)
              setActiveIndex((index) => matches.length
                ? (event.key === 'ArrowDown' ? Math.min(index + 1, matches.length - 1) : index <= 0 ? matches.length - 1 : index - 1)
                : -1)
            } else if (event.key === 'Enter' && open && activeIndex >= 0 && matches[activeIndex]) {
              event.preventDefault()
              selectAddress(matches[activeIndex])
            } else if (event.key === 'Escape' && open) {
              event.preventDefault()
              setOpen(false)
              setActiveIndex(-1)
            }
          }}
          autoComplete="street-address"
          placeholder={placeholder}
          required
        />
        <button
          type="button"
          aria-label="Show address suggestions"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { setOpen((current) => !current); setActiveIndex(-1) }}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-gray-500"
        >
          <ChevronDown className="h-4 w-4" />
        </button>
      </div>
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label="Address suggestions"
          className="mt-1 max-h-44 overflow-y-auto rounded-md border border-emerald-200 bg-white p-1 shadow-md"
          onPointerDown={() => { interactingWithList.current = true }}
          onPointerUp={() => { interactingWithList.current = false }}
          onPointerCancel={() => { interactingWithList.current = false }}
        >
          {matches.map((address, index) => (
            <button
              key={address}
              id={`${listId}-${index}`}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectAddress(address)}
              className={`block w-full rounded px-3 py-2 text-left text-xs sm:text-sm ${index === activeIndex ? 'bg-emerald-100' : 'hover:bg-emerald-50'}`}
            >
              {address}
            </button>
          ))}
          {!matches.length && <p className="px-3 py-2 text-xs text-gray-500">No suggestions found. You can type your own address.</p>}
        </div>
      )}
    </div>
  )
}

export default function SignupPage({ onSwitchToLogin }: { onSwitchToLogin?: () => void } = {}) {
  const router = useRouter()
  const supabase = createClient()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [verificationEmail, setVerificationEmail] = useState<string | null>(null)
  const [verificationError, setVerificationError] = useState('')
  const addressListId = useId()

  const handleSignup = async (e: React.FormEvent, role: 'patient' | 'clinic', formData: SignupFormData) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    setVerificationError('')

    if (!supabase) {
      setError('Supabase is not configured. Add your environment variables to enable signup.')
      setLoading(false)
      return
    }

    if (!validateEmail(formData.email)) {
      setError('Please use a @gmail.com email address')
      setLoading(false)
      return
    }

    if (role === 'clinic' && !CLINIC_TYPES.some((type) => type === formData.clinicType)) {
      setError('Please select a clinic type.')
      setLoading(false)
      return
    }

    if (formData.password !== formData.confirmPassword) {
      setError('Passwords do not match')
      setLoading(false)
      return
    }

    const phone = normalizePhilippineMobileNumber(formData.phone)
    if (!phone) {
      setError('Enter a Philippine mobile number in the format 09XXXXXXXXX or +639XXXXXXXXX.')
      setLoading(false)
      return
    }

    try {
      const email = formData.email.trim()
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password: formData.password,
        options: {
          data: {
            role,
            full_name: role === 'clinic' ? formData.clinicName : formData.fullname,
            address: formData.address,
            phone,
            ...(role === 'clinic' ? { clinic_name: formData.clinicName, clinic_type: formData.clinicType } : {}),
          },
          emailRedirectTo: `${getSiteUrl()}/auth/callback`,
        },
      })

      if (signUpError) {
        if (signUpError.code === 'user_already_exists' || signUpError.code === 'email_exists' || /^user already registered\.?$/i.test(signUpError.message)) {
          setVerificationError('We could not create a new account for this email. If signup is incomplete, enter or resend the code; otherwise, sign in. Patient and clinic accounts require separate email addresses.')
          setVerificationEmail(email)
        } else {
          setError(signUpError.message)
        }
        return
      }

      if (data.session) {
        try {
          const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
          setError(signOutError
            ? 'Email verification is not enabled, and the automatic sign-out failed. Contact support; your account may already be active.'
            : 'Email verification is not enabled. Contact support; your account may already be active.')
        } catch (signOutError) {
          console.error('Could not sign out an automatically confirmed account:', signOutError)
          setError('Email verification is not enabled, and the automatic sign-out failed. Contact support; your account may already be active.')
        }
        return
      }

      setVerificationEmail(email)
    } catch (signupError) {
      console.error('Signup request failed:', signupError)
      const message = signupError instanceof Error ? signupError.message : ''
      setError(
        /failed to fetch|network|fetch failed/i.test(message)
          ? 'Could not connect to the signup service. Check your internet connection and Supabase project settings, then try again.'
          : message || 'We could not create your account. Please try again.'
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4">
      <Button variant="ghost" className="mb-4 text-xs sm:text-sm h-9 sm:h-10" onClick={() => onSwitchToLogin ? onSwitchToLogin() : router.push('/login')}>
        <ArrowLeft className="mr-2 h-4 w-4" /> Back to Login
      </Button>

      <Card className="border-0 shadow-2xl">
        <CardHeader className="text-center px-4 py-6 sm:px-6 sm:py-8">
          <CardTitle className="text-xl sm:text-2xl">{verificationEmail !== null ? 'Verify your email' : 'Create Account'}</CardTitle>
          <CardDescription className="text-xs sm:text-sm">{verificationEmail !== null ? 'Enter your six-digit verification code' : 'Join AppointCare today'}</CardDescription>
        </CardHeader>
        <CardContent className="px-4 py-6 sm:px-6 sm:py-8">
          {verificationEmail !== null ? (
            <SignupVerification
              initialEmail={verificationEmail}
              initialError={verificationError}
              onVerified={() => {
                router.push('/login?message=Email%20verified.%20Please%20sign%20in.')
                router.refresh()
              }}
              onBack={() => { setVerificationEmail(null); setError('') }}
            />
          ) : (
            <>
              <Tabs defaultValue="patient">
                <TabsList className="mb-6 grid w-full grid-cols-2 h-10 text-xs sm:text-sm">
                  <TabsTrigger value="patient" className="flex items-center gap-1 sm:gap-2 text-xs sm:text-sm">
                    <User className="h-3 w-3 sm:h-4 sm:w-4" /> <span>User</span>
                  </TabsTrigger>
                  <TabsTrigger value="clinic" className="flex items-center gap-1 sm:gap-2 text-xs sm:text-sm">
                    <Stethoscope className="h-3 w-3 sm:h-4 sm:w-4" /> <span className="hidden sm:inline">Clinic</span><span className="sm:hidden">Clinic</span>
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="patient">
                  <PatientSignupForm onSubmit={handleSignup} loading={loading} error={error} addressListId={addressListId} />
                </TabsContent>

                <TabsContent value="clinic">
                  <ClinicSignupForm onSubmit={handleSignup} loading={loading} error={error} addressListId={addressListId} />
                </TabsContent>
              </Tabs>
              <div className="mt-5 text-center text-xs sm:text-sm">
                <button type="button" className="font-medium text-[#27684e] underline" onClick={() => { setVerificationError(''); setVerificationEmail('') }}>
                  Already have a verification code?
                </button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function SignupVerification({ initialEmail, initialError, onVerified, onBack }: {
  initialEmail: string
  initialError: string
  onVerified: () => void
  onBack: () => void
}) {
  const supabase = createClient()
  const [email, setEmail] = useState(initialEmail)
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(initialError)
  const [notice, setNotice] = useState(initialEmail
    ? 'If this address can be verified, enter the code from your email or request a new one.'
    : '')
  const [verified, setVerified] = useState(false)

  const verify = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setNotice('')
    if (!supabase) {
      setError('Supabase is not configured. Please contact support.')
      return
    }
    if (!validateEmail(email.trim()) || !/^[0-9]{6}$/.test(code)) {
      setError('Enter your signup email and the six-digit verification code.')
      return
    }
    setLoading(true)
    let verificationCompleted = false
    try {
      const { data, error: verificationError } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: code,
        type: 'signup',
      })
      if (verificationError) {
        setError(verificationError.message)
        return
      }
      if (!data.session) {
        setError('Verification did not complete. Please try again.')
        return
      }
      verificationCompleted = true
      setVerified(true)
      const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
      if (signOutError) {
        setError('Your email is verified, but automatic sign-out failed. Continue to sign in.')
        return
      }
      onVerified()
    } catch (verificationError) {
      console.error('Email verification failed:', verificationError)
      setError(verificationCompleted
        ? 'Your email is verified, but automatic sign-out failed. Continue to sign in.'
        : 'Could not verify your email. Check your connection and try again.')
    } finally {
      setLoading(false)
    }
  }

  const resend = async () => {
    setError('')
    setNotice('')
    if (!supabase) {
      setError('Supabase is not configured. Please contact support.')
      return
    }
    if (!validateEmail(email.trim())) {
      setError('Enter your signup email address to resend the code.')
      return
    }
    setLoading(true)
    try {
      const { error: resendError } = await supabase.auth.resend({ type: 'signup', email: email.trim() })
      if (resendError) {
        setError(resendError.message)
        return
      }
      setNotice('If this address can be verified, a new code has been sent. Check your inbox.')
    } catch (resendError) {
      console.error('Could not resend verification code:', resendError)
      setError('Could not resend the code. Check your connection and try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={verify} className="space-y-4">
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-600 sm:text-sm">{error}</div>}
      {notice && <p role="status" className="text-xs text-muted-foreground sm:text-sm">{notice}</p>}
      {!verified && <>
        <div className="space-y-2">
          <Label htmlFor="verification-email">Signup email</Label>
          <Input id="verification-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="verification-code">Verification code</Label>
          <Input
            id="verification-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            required
          />
        </div>
        <Button type="submit" className="w-full" disabled={loading}>{loading ? 'Please wait...' : 'Verify email'}</Button>
        <Button type="button" variant="outline" className="w-full" disabled={loading} onClick={() => { void resend() }}>Resend code</Button>
        <Button type="button" variant="ghost" className="w-full" disabled={loading} onClick={onBack}>Back to signup</Button>
      </>}
      {verified && <Button type="button" className="w-full" onClick={onVerified}>Continue to sign in</Button>}
    </form>
  )
}

function PatientSignupForm({ onSubmit, loading, error, addressListId }: { onSubmit: SignupSubmit; loading: boolean; error: string; addressListId: string }) {
  const [formData, setFormData] = useState({
    fullname: '',
    email: '',
    address: '',
    phone: '',
    password: '',
    confirmPassword: '',
  })
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({})
  const passwordStrength = calculatePasswordStrength(formData.password)

  const validateField = (name: string, value: string) => {
    const newErrors = { ...validationErrors }

    switch (name) {
      case 'fullname':
        if (!value.trim()) {
          newErrors.fullname = 'Fullname is required'
        } else if (value.trim().length < 2) {
          newErrors.fullname = 'Fullname must be at least 2 characters'
        } else {
          delete newErrors.fullname
        }
        break
      case 'email':
        if (!value) {
          newErrors.email = 'Email is required'
        } else if (!validateEmail(value)) {
          newErrors.email = 'Please use a @gmail.com email address'
        } else {
          delete newErrors.email
        }
        break
      case 'address':
        if (!value.trim()) {
          newErrors.address = 'Address is required'
        } else if (value.trim().length < 5) {
          newErrors.address = 'Please enter a valid address'
        } else {
          delete newErrors.address
        }
        break
      case 'phone':
        if (!value) {
          newErrors.phone = 'Phone number is required'
        } else if (!/^(09|[+]639)[0-9]{9}$/.test(digitsOnly(value))) {
          newErrors.phone = 'Enter a valid Philippine mobile number'
        } else {
          delete newErrors.phone
        }
        break
      case 'password':
        if (!value) {
          newErrors.password = 'Password is required'
        } else if (value.length < 6) {
          newErrors.password = 'Password must be at least 6 characters'
        } else {
          delete newErrors.password
        }
        break
      case 'confirmPassword':
        if (!value) {
          newErrors.confirmPassword = 'Please confirm your password'
        } else if (value !== formData.password) {
          newErrors.confirmPassword = 'Passwords do not match'
        } else {
          delete newErrors.confirmPassword
        }
        break
    }

    setValidationErrors(newErrors)
  }

  const handleFieldChange = (name: string, value: string) => {
    setFormData({ ...formData, [name]: value })
    validateField(name, value)
  }

  return (
    <form onSubmit={(e) => onSubmit(e, 'patient', formData)} className="space-y-3 sm:space-y-4">
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 sm:p-3 text-xs sm:text-sm text-red-600 flex items-center gap-2"><AlertCircle className="h-3 w-3 sm:h-4 sm:w-4 flex-shrink-0" /><span>{error}</span></div>}

      <div className="space-y-1.5 sm:space-y-2">
        <Label className="text-xs sm:text-sm">Fullname</Label>
        <div className="relative">
          <User className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
          <Input
            className={`pl-10 text-xs sm:text-sm h-9 sm:h-10 ${validationErrors.fullname ? 'border-red-500' : ''}`}
            value={formData.fullname}
            onChange={(e) => handleFieldChange('fullname', e.target.value)}
            autoComplete="name"
            placeholder="Your full name"
            required
          />
        </div>
        {validationErrors.fullname && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.fullname}</p>}
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label className="text-xs sm:text-sm">Email</Label>
        <div className="relative">
          <Mail className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
          <Input
            type="email"
            className={`pl-10 text-xs sm:text-sm h-9 sm:h-10 ${validationErrors.email ? 'border-red-500' : ''}`}
            value={formData.email}
            onChange={(e) => handleFieldChange('email', e.target.value)}
            autoComplete="email"
            placeholder="your@gmail.com"
            required
          />
        </div>
        {validationErrors.email && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.email}</p>}
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label htmlFor={`${addressListId}-patient-address`} className="text-xs sm:text-sm">Address</Label>
        <AddressInput
          id={`${addressListId}-patient-address`}
          value={formData.address}
          onChange={(value) => handleFieldChange('address', value)}
          placeholder="Your address"
          invalid={!!validationErrors.address}
        />
        <p id={`${addressListId}-patient-address-help`} className="text-[10px] sm:text-xs text-gray-500">Choose a suggested location or type your full address.</p>
        {validationErrors.address && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.address}</p>}
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label htmlFor="patient-phone" className="text-xs sm:text-sm">Phone number</Label>
        <div className="relative">
          <Phone className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
          <Input
            id="patient-phone"
            type="tel"
            inputMode="tel"
            pattern="(09[0-9]{9}|[+]639[0-9]{9})"
            maxLength={13}
            title="Enter 09XXXXXXXXX or +639XXXXXXXXX."
            aria-describedby="patient-phone-help"
            className={`pl-10 text-xs sm:text-sm h-9 sm:h-10 ${validationErrors.phone ? 'border-red-500' : ''}`}
            value={formData.phone}
            onChange={(e) => handleFieldChange('phone', digitsOnly(e.target.value))}
            autoComplete="tel"
            placeholder="09171234567"
            required
          />
        </div>
        {validationErrors.phone && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.phone}</p>}
        <p id="patient-phone-help" className="text-[10px] sm:text-xs text-gray-500">Philippine mobile number: 09XXXXXXXXX or +639XXXXXXXXX.</p>
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label htmlFor="patient-password" className="text-xs sm:text-sm">Password</Label>
        <PasswordInput
          id="patient-password"
          value={formData.password}
          onChange={(value) => handleFieldChange('password', value)}
          invalid={!!validationErrors.password}
        />
        {formData.password && (
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs">
              <div className={`h-2 flex-1 rounded-full ${getPasswordStrengthColor(passwordStrength)}`}></div>
              <span className="capitalize text-gray-600">{passwordStrength}</span>
            </div>
          </div>
        )}
        {validationErrors.password && <p className="text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3" />{validationErrors.password}</p>}
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label htmlFor="patient-confirm-password" className="text-xs sm:text-sm">Confirm Password</Label>
        <PasswordInput
          id="patient-confirm-password"
          value={formData.confirmPassword}
          onChange={(value) => handleFieldChange('confirmPassword', value)}
          invalid={!!validationErrors.confirmPassword}
          confirm
        />
        {validationErrors.confirmPassword && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.confirmPassword}</p>}
      </div>

      <Button type="submit" className="w-full h-9 sm:h-10 text-xs sm:text-sm" disabled={loading || Object.keys(validationErrors).length > 0}>
        {loading ? 'Creating Account...' : 'Sign Up'}
      </Button>
    </form>
  )
}

function ClinicSignupForm({ onSubmit, loading, error, addressListId }: { onSubmit: SignupSubmit; loading: boolean; error: string; addressListId: string }) {
  const [formData, setFormData] = useState({
    clinicName: '',
    clinicType: '',
    email: '',
    address: '',
    phone: '',
    password: '',
    confirmPassword: '',
  })
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({})
  const passwordStrength = calculatePasswordStrength(formData.password)

  const validateField = (name: string, value: string) => {
    const newErrors = { ...validationErrors }

    switch (name) {
      case 'clinicName':
        if (!value.trim()) {
          newErrors.clinicName = 'Clinic name is required'
        } else if (value.trim().length < 2) {
          newErrors.clinicName = 'Clinic name must be at least 2 characters'
        } else {
          delete newErrors.clinicName
        }
        break
      case 'email':
        if (!value) {
          newErrors.email = 'Email is required'
        } else if (!validateEmail(value)) {
          newErrors.email = 'Please use a @gmail.com email address'
        } else {
          delete newErrors.email
        }
        break
      case 'address':
        if (!value.trim()) {
          newErrors.address = 'Address is required'
        } else if (value.trim().length < 5) {
          newErrors.address = 'Please enter a valid address'
        } else {
          delete newErrors.address
        }
        break
      case 'phone':
        if (!value) {
          newErrors.phone = 'Phone number is required'
        } else if (!/^(09|[+]639)[0-9]{9}$/.test(digitsOnly(value))) {
          newErrors.phone = 'Enter a valid Philippine mobile number'
        } else {
          delete newErrors.phone
        }
        break
      case 'password':
        if (!value) {
          newErrors.password = 'Password is required'
        } else if (value.length < 6) {
          newErrors.password = 'Password must be at least 6 characters'
        } else {
          delete newErrors.password
        }
        break
      case 'confirmPassword':
        if (!value) {
          newErrors.confirmPassword = 'Please confirm your password'
        } else if (value !== formData.password) {
          newErrors.confirmPassword = 'Passwords do not match'
        } else {
          delete newErrors.confirmPassword
        }
        break
    }

    setValidationErrors(newErrors)
  }

  const handleFieldChange = (name: string, value: string) => {
    setFormData({ ...formData, [name]: value })
    validateField(name, value)
  }

  return (
    <form onSubmit={(e) => onSubmit(e, 'clinic', formData)} className="space-y-3 sm:space-y-4">
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2 sm:p-3 text-xs sm:text-sm text-red-600 flex items-center gap-2"><AlertCircle className="h-3 w-3 sm:h-4 sm:w-4 flex-shrink-0" /><span>{error}</span></div>}

      <div className="space-y-1.5 sm:space-y-2">
        <Label className="text-xs sm:text-sm">Clinic Name</Label>
        <div className="relative">
          <Stethoscope className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
          <Input
            className={`pl-10 text-xs sm:text-sm h-9 sm:h-10 ${validationErrors.clinicName ? 'border-red-500' : ''}`}
            value={formData.clinicName}
            onChange={(e) => handleFieldChange('clinicName', e.target.value)}
            autoComplete="organization"
            placeholder="Your clinic name"
            required
          />
        </div>
        {validationErrors.clinicName && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.clinicName}</p>}
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label htmlFor="clinic-type" className="text-xs sm:text-sm">Clinic Type</Label>
        <select
          id="clinic-type"
          name="clinicType"
          value={formData.clinicType}
          onChange={(event) => handleFieldChange('clinicType', event.target.value)}
          className="h-9 w-full rounded-md border border-input bg-white px-3 text-xs outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 sm:h-10 sm:text-sm"
          required
        >
          <option value="">Select a clinic type</option>
          {CLINIC_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label className="text-xs sm:text-sm">Email</Label>
        <div className="relative">
          <Mail className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
          <Input
            type="email"
            className={`pl-10 text-xs sm:text-sm h-9 sm:h-10 ${validationErrors.email ? 'border-red-500' : ''}`}
            value={formData.email}
            onChange={(e) => handleFieldChange('email', e.target.value)}
            autoComplete="email"
            placeholder="clinic@gmail.com"
            required
          />
        </div>
        {validationErrors.email && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.email}</p>}
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label htmlFor={`${addressListId}-clinic-address`} className="text-xs sm:text-sm">Address</Label>
        <AddressInput
          id={`${addressListId}-clinic-address`}
          value={formData.address}
          onChange={(value) => handleFieldChange('address', value)}
          placeholder="Clinic address"
          invalid={!!validationErrors.address}
        />
        <p id={`${addressListId}-clinic-address-help`} className="text-[10px] sm:text-xs text-gray-500">Choose a suggested location or type your full address.</p>
        {validationErrors.address && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.address}</p>}
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label htmlFor="clinic-phone" className="text-xs sm:text-sm">Phone number</Label>
        <div className="relative">
          <Phone className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
          <Input
            id="clinic-phone"
            type="tel"
            inputMode="tel"
            pattern="(09[0-9]{9}|[+]639[0-9]{9})"
            maxLength={13}
            title="Enter 09XXXXXXXXX or +639XXXXXXXXX."
            aria-describedby="clinic-phone-help"
            className={`pl-10 text-xs sm:text-sm h-9 sm:h-10 ${validationErrors.phone ? 'border-red-500' : ''}`}
            value={formData.phone}
            onChange={(e) => handleFieldChange('phone', digitsOnly(e.target.value))}
            autoComplete="tel"
            placeholder="09171234567"
            required
          />
        </div>
        {validationErrors.phone && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.phone}</p>}
        <p id="clinic-phone-help" className="text-[10px] sm:text-xs text-gray-500">Philippine mobile number: 09XXXXXXXXX or +639XXXXXXXXX.</p>
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label htmlFor="clinic-password" className="text-xs sm:text-sm">Password</Label>
        <PasswordInput
          id="clinic-password"
          value={formData.password}
          onChange={(value) => handleFieldChange('password', value)}
          invalid={!!validationErrors.password}
        />
        {formData.password && (
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[10px] sm:text-xs">
              <div className={`h-2 flex-1 rounded-full ${getPasswordStrengthColor(passwordStrength)}`}></div>
              <span className="capitalize text-gray-600">{passwordStrength}</span>
            </div>
          </div>
        )}
        {validationErrors.password && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.password}</p>}
      </div>

      <div className="space-y-1.5 sm:space-y-2">
        <Label htmlFor="clinic-confirm-password" className="text-xs sm:text-sm">Confirm Password</Label>
        <PasswordInput
          id="clinic-confirm-password"
          value={formData.confirmPassword}
          onChange={(value) => handleFieldChange('confirmPassword', value)}
          invalid={!!validationErrors.confirmPassword}
          confirm
        />
        {validationErrors.confirmPassword && <p className="text-[10px] sm:text-xs text-red-500 flex items-center gap-1"><AlertCircle className="h-3 w-3 flex-shrink-0" />{validationErrors.confirmPassword}</p>}
      </div>

      <Button type="submit" className="w-full h-9 sm:h-10 text-xs sm:text-sm" disabled={loading || Object.keys(validationErrors).length > 0}>
        {loading ? 'Creating Account...' : 'Register Clinic'}
      </Button>
    </form>
  )
}
