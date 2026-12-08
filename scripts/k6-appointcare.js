import http from 'k6/http'
import { check, sleep } from 'k6'
import { Counter, Rate, Trend } from 'k6/metrics'

const scenario = __ENV.K6_SCENARIO || 'ai'
const baseUrl = (__ENV.K6_BASE_URL || 'http://localhost:3000').replace(/\/$/, '')
const cookie = __ENV.K6_AUTH_COOKIE
const clinicId = __ENV.K6_CLINIC_ID
const doctorId = __ENV.K6_DOCTOR_ID
const service = __ENV.K6_SERVICE
const scheduledAt = __ENV.K6_SCHEDULED_AT
const outcome = new Rate('acceptable_responses')
const aiSuccessful = new Rate('ai_successful_responses')
const withinTwoSeconds = new Rate('recommendations_success_within_2s')
const successfulDuration = new Trend('successful_request_wall_ms', true)
const rateLimited = new Counter('provider_rate_limited')
const bookingSuccess = new Counter('booking_successes')
const bookingFull = new Counter('booking_session_full')
let history = []
let questionIndex = 0

if (!['ai', 'recommendations', 'booking'].includes(scenario)) {
  throw new Error('K6_SCENARIO must be ai, recommendations or booking.')
}
if (scenario !== 'ai' && (!cookie || !clinicId || !doctorId || !service || !scheduledAt)) {
  throw new Error('Authenticated scenarios require K6_AUTH_COOKIE, K6_CLINIC_ID, K6_DOCTOR_ID, K6_SERVICE and K6_SCHEDULED_AT.')
}
if (scenario === 'ai') http.setResponseCallback(http.expectedStatuses(200, 429))
if (scenario === 'booking') http.setResponseCallback(http.expectedStatuses(200, 409))

export const options = {
  scenarios: {
    load: { executor: 'constant-vus', vus: 20, duration: '1m', gracefulStop: '15s' },
  },
  thresholds: scenario === 'recommendations'
    ? { recommendations_success_within_2s: ['rate>=0.95'] }
    : scenario === 'booking'
      ? { acceptable_responses: ['rate==1'], booking_successes: ['count==10'] }
      : {
          acceptable_responses: ['rate==1'],
          ai_successful_responses: ['rate>0'],
        },
}

const headers = { 'Content-Type': 'application/json', ...(scenario !== 'ai' && cookie ? { Cookie: cookie } : {}) }

export function setup() {
  if (scenario === 'ai') return
  const response = http.post(`${baseUrl}/api/appointments/recommendations`, JSON.stringify({
    clinicId, doctorId, service, preferredAt: scheduledAt,
  }), { headers, timeout: '20s' })
  if (response.status !== 200 || !Array.isArray(response.json('recommendations'))) {
    throw new Error(`Authenticated preflight failed (HTTP ${response.status}). Verify the test account, clinic, doctor, service and session.`)
  }
}

export default function runScenario() {
  let endpoint
  let body
  if (scenario === 'ai') {
    const questions = [
      'How do I request an appointment?',
      'What happens after I submit my request?',
      'How can I cancel an appointment?',
      'Who won the football match?',
    ]
    endpoint = '/api/ai/chat'
    body = { message: questions[questionIndex++ % questions.length], history }
  } else if (scenario === 'recommendations') {
    endpoint = '/api/appointments/recommendations'
    body = { clinicId, doctorId, service, preferredAt: scheduledAt }
  } else {
    endpoint = '/api/appointments/book'
    body = { clinicId, doctorId, service, scheduledAt, notes: 'Synthetic k6 load test' }
  }
  const started = Date.now()
  const response = http.post(`${baseUrl}${endpoint}`, JSON.stringify(body), { headers, timeout: '20s' })
  const elapsed = Date.now() - started
  let success = false
  if (scenario === 'ai') {
    success = response.status === 200 && typeof response.body === 'string' && response.body.trim().length > 0
    const limited = response.status === 429
    rateLimited.add(limited ? 1 : 0)
    aiSuccessful.add(success)
    if (success) {
      history = [...history, { role: 'user', content: body.message }, { role: 'assistant', content: response.body }].slice(-10)
    }
    outcome.add(success || limited)
    check(response, { 'request succeeds or provider rate-limits explicitly': () => success || limited })
  } else if (scenario === 'recommendations') {
    try {
      success = response.status === 200 && Array.isArray(response.json('recommendations'))
    } catch {
      success = false
    }
    withinTwoSeconds.add(success && elapsed <= 2000)
  } else {
    let full = false
    try {
      success = response.status === 200 && Boolean(response.json('appointment.id'))
      full = response.status === 409 && response.json('code') === 'SESSION_FULL'
    } catch {
      success = false
    }
    bookingSuccess.add(success ? 1 : 0)
    bookingFull.add(full ? 1 : 0)
    outcome.add(success || full)
    check(response, { 'booking succeeds or correctly reports a full session': () => success || full })
    if (success) successfulDuration.add(elapsed)
    sleep(1)
    return
  }
  if (scenario !== 'ai') {
    outcome.add(success)
    check(response, { 'request returns a usable response': () => success })
  }
  if (success) successfulDuration.add(elapsed)
  sleep(scenario === 'ai' && response.status === 429 ? 10 : 1)
}
