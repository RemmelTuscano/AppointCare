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

function fixture(clinicType) {
  const calls = []
  const errors = []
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
    '@/lib/supabase/client': { createClient: () => ({ auth: { signUp: async data => { calls.push(data); return { error: null } } } }) },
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
  return { calls, errors, clinicForm: clinic.type(clinic.props), patientForm: patient.type(patient.props) }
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

test('clinic registration submits its type without changing patient registration', async () => {
  const { clinicForm, patientForm, calls } = fixture('Dental')
  await clinicForm.props.onSubmit({ preventDefault() {} })
  assert.equal(calls[0].options.data.clinic_type, 'Dental')
  assert.equal(calls[0].options.data.role, 'clinic')
  await patientForm.props.onSubmit({ preventDefault() {} })
  assert.equal(calls[1].options.data.role, 'patient')
  assert.equal('clinic_type' in calls[1].options.data, false)
})
