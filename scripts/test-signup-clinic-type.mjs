import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const source = fs.readFileSync(path.join(root, 'src', 'app', '(auth)', 'signup', 'page.tsx'), 'utf8')
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const require = createRequire(import.meta.url)
const clinicTypesSource = fs.readFileSync(path.join(root, 'src', 'lib', 'clinic-types.ts'), 'utf8')
const clinicTypesModule = { exports: {} }
vm.runInNewContext(ts.transpileModule(clinicTypesSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: clinicTypesModule, exports: clinicTypesModule.exports })

function find(element, predicate) {
  if (!element || typeof element !== 'object') return null
  if (predicate(element)) return element
  for (const child of [element.props?.children].flat(Infinity)) {
    const match = find(child, predicate)
    if (match) return match
  }
  return null
}

function fixture(clinicType, session = null, signUpError = null) {
  const calls = []
  const errors = []
  const signOuts = []
  const mocks = {
    react: {
      useState: initial => {
        if (initial && typeof initial === 'object' && 'clinicName' in initial) {
          initial = { ...initial, clinicName: 'Clinic', clinicType, email: 'clinic@gmail.com', address: 'Address',
            phone: '09171234567', password: 'password', confirmPassword: 'password' }
        } else if (initial && typeof initial === 'object' && 'fullname' in initial) {
          initial = { ...initial, fullname: 'Patient', email: 'patient@gmail.com', address: 'Address',
            phone: '09171234567', password: 'password', confirmPassword: 'password' }
        }
        return [initial, value => { if (typeof value === 'string') errors.push(value) }]
      },
      useEffect() {}, useId: () => 'signup', useRef: () => ({ current: null }),
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'next/navigation': { useRouter: () => ({ push() {} }) },
    '@/lib/supabase/client': { createClient: () => ({ auth: {
      signUp: async data => { calls.push(data); return { data: { session }, error: signUpError } },
      signOut: async options => { signOuts.push(options); return { error: null } },
    } }) },
    '@/lib/utils': { getSiteUrl: () => 'https://example.test' },
    '@/lib/phone': { normalizePhilippineMobileNumber: () => '+639171234567' },
    '@/lib/signup-addresses': { SIGNUP_ADDRESS_SUGGESTIONS: [] },
    '@/lib/clinic-types': clinicTypesModule.exports,
    'lucide-react': new Proxy({}, { get: () => () => null }),
  }
  for (const component of ['button', 'input', 'label', 'card', 'tabs']) {
    mocks[`@/components/ui/${component}`] = new Proxy({}, { get: () => () => null })
  }
  const loaded = { exports: {} }
  vm.runInNewContext(output, {
    module: loaded, exports: loaded.exports, console,
    require: name => {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  })
  const page = loaded.exports.default()
  const clinic = find(page, node => node.type?.name === 'ClinicSignupForm')
  const patient = find(page, node => node.type?.name === 'PatientSignupForm')
  return { calls, errors, signOuts, clinicForm: clinic.type(clinic.props), patientForm: patient.type(patient.props) }
}

test('clinic registration requires a choice from the requested clinic types', async () => {
  const { clinicForm, calls, errors } = fixture('')
  const select = find(clinicForm, node => node.type === 'select' && node.props.id === 'clinic-type')
  assert.equal(select.props.required, true)
  assert.deepEqual(Array.from(select.props.children[1], option => option.props.value), [
    'General Medicine', 'Dental', 'Pediatrics', 'OB-GYN', 'Specialty Medicine',
    'Diagnostic Laboratory', 'Medical Imaging', 'Physical Therapy',
  ])
  await clinicForm.props.onSubmit({ preventDefault() {} })
  assert.equal(calls.length, 0)
  assert.ok(errors.includes('Please select a clinic type.'))
  const invalid = fixture('Not a clinic type')
  await invalid.clinicForm.props.onSubmit({ preventDefault() {} })
  assert.equal(invalid.calls.length, 0)
})

test('both account types start email verification after signup', async () => {
  const { clinicForm, patientForm, calls, errors } = fixture('Dental')
  await clinicForm.props.onSubmit({ preventDefault() {} })
  assert.equal(calls[0].options.data.clinic_type, 'Dental')
  assert.equal(calls[0].options.data.role, 'clinic')
  assert.ok(errors.includes('clinic@gmail.com'))
  await patientForm.props.onSubmit({ preventDefault() {} })
  assert.equal(calls[1].options.data.role, 'patient')
  assert.equal('clinic_type' in calls[1].options.data, false)
  assert.ok(errors.includes('patient@gmail.com'))
})

test('reports when Supabase automatically confirms signup instead of sending a code', async () => {
  const { patientForm, errors, signOuts } = fixture('Dental', {})
  await patientForm.props.onSubmit({ preventDefault() {} })
  assert.equal(signOuts[0].scope, 'local')
  assert.ok(errors.some(error => error.includes('Email verification is not enabled')))
})

test('only duplicate signup errors offer recovery; other provider errors remain visible', async () => {
  for (const signUpError of [
    { code: 'email_exists', message: 'Email exists' },
    { message: 'User already registered' },
  ]) {
    const { clinicForm, errors } = fixture('Dental', null, signUpError)
    await clinicForm.props.onSubmit({ preventDefault() {} })
    assert.ok(errors.includes('clinic@gmail.com'))
    assert.ok(errors.some(error => error.includes('enter or resend the code')))
  }
  const { clinicForm, errors } = fixture('Dental', null, { code: 'over_email_send_rate_limit', message: 'Too many requests' })
  await clinicForm.props.onSubmit({ preventDefault() {} })
  assert.ok(errors.includes('Too many requests'))
  assert.ok(!errors.includes('clinic@gmail.com'))
})

function verificationFixture({ verifyError = null, signOutError = null, resendError = null, session = {}, signUpError = null, startInVerification = true } = {}) {
  const pageState = []
  const verificationState = []
  const clinicState = []
  const patientState = []
  const calls = []
  const navigations = []
  let state = pageState
  let index = 0
  const mocks = {
    react: {
      useState(initial) {
        const currentState = state
        const position = index++
        if (currentState === clinicState && initial && typeof initial === 'object' && 'clinicName' in initial) {
          initial = { ...initial, clinicName: 'Clinic', clinicType: 'Dental', email: 'clinic@gmail.com', address: 'Address',
            phone: '09171234567', password: 'password', confirmPassword: 'password' }
        } else if (currentState === patientState && initial && typeof initial === 'object' && 'fullname' in initial) {
          initial = { ...initial, fullname: 'Patient', email: 'patient@gmail.com', address: 'Address',
            phone: '09171234567', password: 'password', confirmPassword: 'password' }
        }
        if (!(position in currentState)) currentState[position] = initial
        return [currentState[position], value => { currentState[position] = value }]
      },
      useEffect() {}, useId: () => 'signup', useRef: () => ({ current: null }),
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'next/navigation': { useRouter: () => ({ push: path => navigations.push(path), refresh() {} }) },
    '@/lib/supabase/client': { createClient: () => ({ auth: {
      signUp: async params => { calls.push(['signUp', params]); return { data: { session: null }, error: signUpError } },
      verifyOtp: async params => { calls.push(['verify', params]); return { data: { session }, error: verifyError } },
      signOut: async params => { calls.push(['signOut', params]); return { error: signOutError } },
      resend: async params => { calls.push(['resend', params]); return { error: resendError } },
    } }) },
    '@/lib/utils': { getSiteUrl: () => 'https://example.test' },
    '@/lib/phone': { normalizePhilippineMobileNumber: () => '+639171234567' },
    '@/lib/signup-addresses': { SIGNUP_ADDRESS_SUGGESTIONS: [] },
    '@/lib/clinic-types': clinicTypesModule.exports,
    'lucide-react': new Proxy({}, { get: () => () => null }),
  }
  for (const component of ['button', 'input', 'label', 'card', 'tabs']) {
    mocks[`@/components/ui/${component}`] = new Proxy({}, { get: () => () => null })
  }
  const loaded = { exports: {} }
  vm.runInNewContext(output, {
    module: loaded, exports: loaded.exports, console,
    require: name => {
      if (!(name in mocks)) throw new Error(`Unexpected import: ${name}`)
      return mocks[name]
    },
  })
  function renderPage() {
    state = pageState
    index = 0
    return loaded.exports.default()
  }
  const page = renderPage()
  if (startInVerification) {
    find(page, node => node.type === 'button' && node.props.children === 'Already have a verification code?').props.onClick()
  }
  function renderClinicForm() {
    const clinic = find(renderPage(), node => node.type?.name === 'ClinicSignupForm')
    state = clinicState
    index = 0
    return clinic.type(clinic.props)
  }
  function renderPatientForm() {
    const patient = find(renderPage(), node => node.type?.name === 'PatientSignupForm')
    state = patientState
    index = 0
    return patient.type(patient.props)
  }
  function renderVerification() {
    const verification = find(renderPage(), node => node.type?.name === 'SignupVerification')
    state = verificationState
    index = 0
    return verification.type(verification.props)
  }
  return { renderPage, renderClinicForm, renderPatientForm, renderVerification, calls, navigations }
}

function enterVerification(fixture, email, code) {
  let form = fixture.renderVerification()
  find(form, node => node.props?.id === 'verification-email').props.onChange({ target: { value: email } })
  form = fixture.renderVerification()
  find(form, node => node.props?.id === 'verification-code').props.onChange({ target: { value: code } })
  return fixture.renderVerification()
}

test('an existing unconfirmed clinic signup can proceed to code recovery without creating another account', async () => {
  const fixture = verificationFixture({
    signUpError: { code: 'user_already_exists', message: 'User already registered' },
    startInVerification: false,
  })
  await fixture.renderClinicForm().props.onSubmit({ preventDefault() {} })
  let form = fixture.renderVerification()
  assert.match(find(form, node => node.props?.role === 'alert').props.children, /signup is incomplete/)
  assert.equal(find(form, node => node.props?.id === 'verification-email').props.value, 'clinic@gmail.com')
  assert.match(find(form, node => node.props?.role === 'status').props.children, /enter the code.*or request a new one/)
  find(form, node => node.props?.children === 'Resend code').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(fixture.calls[1][0], 'resend')
  assert.equal(fixture.calls[1][1].type, 'signup')
  assert.equal(fixture.calls[1][1].email, 'clinic@gmail.com')
  form = enterVerification(fixture, 'clinic@gmail.com', '012345')
  await form.props.onSubmit({ preventDefault() {} })
  assert.deepEqual(fixture.calls.map(call => call[0]), ['signUp', 'resend', 'verify', 'signOut'])
  assert.match(fixture.navigations[0], /^\/login\?message=/)
})

test('successful patient and clinic signups open the code input directly', async () => {
  for (const [formName, email] of [['renderPatientForm', 'patient@gmail.com'], ['renderClinicForm', 'clinic@gmail.com']]) {
    const fixture = verificationFixture({ startInVerification: false })
    await fixture[formName]().props.onSubmit({ preventDefault() {} })
    const form = fixture.renderVerification()
    assert.equal(find(form, node => node.props?.id === 'verification-email').props.value, email)
    assert.ok(find(form, node => node.props?.id === 'verification-code'))
    assert.ok(find(form, node => node.props?.children === 'Resend code'))
  }
})

test('verifies a six-digit signup code including a leading zero and signs out before login', async () => {
  const fixture = verificationFixture()
  const form = enterVerification(fixture, 'patient@gmail.com', '012345')
  await form.props.onSubmit({ preventDefault() {} })
  assert.equal(fixture.calls[0][0], 'verify')
  assert.equal(fixture.calls[0][1].email, 'patient@gmail.com')
  assert.equal(fixture.calls[0][1].token, '012345')
  assert.equal(fixture.calls[0][1].type, 'signup')
  assert.equal(fixture.calls[1][0], 'signOut')
  assert.equal(fixture.calls[1][1].scope, 'local')
  assert.match(fixture.navigations[0], /^\/login\?message=/)
})

test('does not verify an incomplete code and displays an expired-code error', async () => {
  const fixture = verificationFixture({ verifyError: { message: 'Token has expired' } })
  let form = enterVerification(fixture, 'clinic@gmail.com', '12345')
  await form.props.onSubmit({ preventDefault() {} })
  assert.equal(fixture.calls.length, 0)
  assert.match(find(fixture.renderVerification(), node => node.props?.role === 'alert').props.children, /six-digit/)
  form = enterVerification(fixture, 'clinic@gmail.com', '123456')
  await form.props.onSubmit({ preventDefault() {} })
  assert.equal(fixture.calls.length, 1)
  assert.equal(find(fixture.renderVerification(), node => node.props?.role === 'alert').props.children, 'Token has expired')
  assert.equal(fixture.navigations.length, 0)
})

test('resends signup codes and reports provider errors', async () => {
  const fixture = verificationFixture({ resendError: { message: 'Please wait before retrying' } })
  const form = enterVerification(fixture, 'clinic@gmail.com', '')
  find(form, node => node.props?.children === 'Resend code').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(fixture.calls[0][0], 'resend')
  assert.equal(fixture.calls[0][1].type, 'signup')
  assert.equal(fixture.calls[0][1].email, 'clinic@gmail.com')
  assert.equal(find(fixture.renderVerification(), node => node.props?.role === 'alert').props.children, 'Please wait before retrying')
})

test('resend gives a generic delivery message without claiming the account exists', async () => {
  const fixture = verificationFixture()
  const form = enterVerification(fixture, 'clinic@gmail.com', '')
  find(form, node => node.props?.children === 'Resend code').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.match(find(fixture.renderVerification(), node => node.props?.role === 'status').props.children, /If this address can be verified/)
})

test('does not report verification success without a session', async () => {
  const fixture = verificationFixture({ session: null })
  const form = enterVerification(fixture, 'patient@gmail.com', '123456')
  await form.props.onSubmit({ preventDefault() {} })
  assert.match(find(fixture.renderVerification(), node => node.props?.role === 'alert').props.children, /did not complete/)
  assert.equal(fixture.calls.length, 1)
  assert.equal(fixture.navigations.length, 0)
})

test('retains the verified state if sign-out fails', async () => {
  const fixture = verificationFixture({ signOutError: { message: 'Sign-out failed' } })
  const form = enterVerification(fixture, 'patient@gmail.com', '123456')
  await form.props.onSubmit({ preventDefault() {} })
  const result = fixture.renderVerification()
  assert.match(find(result, node => node.props?.role === 'alert').props.children, /email is verified/)
  assert.ok(find(result, node => node.props?.children === 'Continue to sign in'))
  assert.equal(fixture.navigations.length, 0)
})
