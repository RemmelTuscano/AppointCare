This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Gemini AI

Add a Gemini API key to your environment before using the in-app assistant:

```
GEMINI_API_KEY=your-gemini-api-key
```

## Doctor alternatives

The patient booking form and the clinic reschedule/follow-up dialog offer **Find
alternatives** after a doctor, date and session are selected. This is a local,
deterministic rules-based recommender, not Gemini or a generative AI model. Each
request reads current database records; no patient details are sent to an AI service.
Only the appointment's owning clinic may request alternatives for that appointment;
booking recommendations require a signed-in patient and a verified clinic.

The rules match the original doctor's nonempty specialization exactly after
case/whitespace normalization, within the same clinic, and require the existing
specialization-to-service mapping when a service is recorded. Unknown specialties
use the application's existing default service list; a legacy appointment without
a recorded service can only be matched by specialization. No clinical equivalence
between different specialty names is inferred. Up to five doctors are returned,
ordered by their earliest available session within 14 days, then by name and ID.
The original doctor can appear at a different session. Sundays, past sessions,
doctors marked unavailable, unavailable dates, and clinic sessions with 10 pending
or confirmed appointments are excluded. The appointment being reassigned is not
counted against its own capacity. Cancelled and completed appointments do not
consume capacity.

Selecting a suggestion refreshes its recommendation and doctor details, but does not
reserve it. Booking, rescheduling and follow-up creation perform their existing
availability and capacity checks; a conflict must be resolved by refreshing or
choosing another session. Individual doctor consultation shifts, time off within a
day, clinical suitability, and specialty equivalence are not modeled. A doctor
marked available is not necessarily working a particular session. Specializations
can also change after selection, so the clinic should confirm suitability before
acting; the final clinic reschedule operation does not enforce the recommendation's
specialty match. Do not treat suggestions as medical advice.

### Testing and latency evaluation

Run the scenario and regression tests:

```powershell
node --test scripts\test-doctor-recommendations.mjs scripts\test-patient-clinic-categories.mjs scripts\test-appointment-service.mjs scripts\test-appointment-pagination.mjs scripts\test-follow-up-reminders.mjs
```

They exercise specialization and availability changes, unavailable dates, full
sessions, reassignment, authorization, incomplete query pages, and selection in
both interfaces. Endpoint tests use mocked Supabase responses and do not verify a
live PostgREST schema or deployment. To repeat the local algorithm-only benchmark:

```powershell
$env:RECOMMENDATION_BENCHMARK = '1'
node --test scripts\test-doctor-recommendations.mjs
Remove-Item Env:\RECOMMENDATION_BENCHMARK
```

One local run measured p95 **6.35 ms** over 200 sequential samples after 20 warmups,
using 100 synthetic doctors and 280 synthetic appointments. This excludes database,
authentication, network, server load and the extra check on selection; it does not
establish deployed performance.

The target is **at least 95% of recommendation requests succeeding within 2 seconds
in a representative deployment**. It has not yet been measured there. Before release, use
authorized synthetic patient and clinic accounts and representative clinic sizes,
availability, full sessions and normal concurrent load. Measure end-to-end wall time
for at least 200 requests to `/api/appointments/recommendations` after warmup;
calculate the percentage of all requests that both succeed and finish within
2 seconds, and the nearest-rank p95 for successful requests. Report failures and
timeouts separately, and verify returned doctors and sessions against the test data.
Record the environment, concurrency, sample count, percentage, p95 and error rate.
Do not send real patient data to external load-testing services. Repeat after relevant
deployment or database changes; failed requests count against the 95% target.

### Local k6 load tests

Install [Grafana k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) separately.
Run `scripts/k6-appointcare.js` only against an authorized isolated environment with
synthetic accounts and clinic data. Each scenario runs 20 virtual users for one
minute. The AI scenario sends requests to Gemini and can consume quota and incur costs:

```powershell
$env:K6_SCENARIO = 'ai'
k6 run scripts\k6-appointcare.js
```

For `recommendations` and `booking`, set `K6_AUTH_COOKIE` to a signed-in synthetic
patient's session cookie, and set `K6_CLINIC_ID`, `K6_DOCTOR_ID`, `K6_SERVICE`, and
`K6_SCHEDULED_AT` to a verified synthetic clinic, its available doctor, a compatible
service and a future session start. `K6_BASE_URL` defaults to `http://localhost:3000`.
Keep the cookie secret: never put it in source control, logs, or shared reports, and
remove it from the shell environment after testing. The script checks authentication
before starting. The booking scenario creates real database records: reserve an empty
test session, verify its active appointment count before and after the test, and
clean up the test records according to the test environment's procedures.

Run the scenarios separately by setting `K6_SCENARIO` to `recommendations` or
`booking`. Recommendations have a threshold requiring at least 95% of requests to
succeed within two seconds. Booking expects exactly 10 successes in an initially
empty session and accepts the application's session-full conflicts thereafter.
The AI scenario treats a nonempty response or an explicit provider rate-limit
response (HTTP 429) as an acceptable outcome, reports rate limits separately, and
requires at least one successful response. It waits 10 seconds after a rate-limited
response to avoid continuously retrying against the provider. Connection errors and
other server errors still fail the test. Report successful request latency, failures,
rate limits and sample size separately; a passing k6 response check does not establish
the correctness of AI answers. The
recommendation run must still meet the sample-size and data-validation requirements
above before its result can establish the deployed target.

## Supabase OAuth

Google sign-in returns to the origin currently open in the browser. In Supabase Dashboard, go to **Authentication > URL Configuration** and allow each development callback you use:

```
http://localhost:3000/auth/callback
http://192.168.118.192:3000/auth/callback
```

When testing from another device on this network, set the **Site URL** to `http://192.168.118.192:3000`. Do not use `http://0.0.0.0:3000` as a Site URL; it is a server bind address and browsers cannot navigate to it. The Google provider redirect URI remains the Supabase callback URL shown in the provider configuration.

## Administrator access

Administrator pages, clinic verification, and backups require the authenticated user's
Supabase Auth **app metadata** to contain `"role": "admin"`. The profile role and user
metadata are not sufficient because users can modify them. Existing administrators must
be explicitly provisioned by a trusted operator using the Supabase Auth Admin API; merge
`role: 'admin'` into their existing `app_metadata` with `updateUserById`. Never grant this
role using a browser client. The development `scripts/seed-admin.js` script provisions its
demo administrator accordingly.

For an existing administrator, a trusted operator can run the following in the Supabase SQL
Editor after verifying the account's UUID. Preserve the existing metadata and replace the
placeholder with that UUID:

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
where id = 'REPLACE-WITH-VERIFIED-USER-UUID'::uuid;
```

Do not grant administrator access automatically based on `profiles.role` or user metadata.

## Changing a password

The patient and clinic account pages send a six-digit PIN to the confirmed account
email before changing a password. The server verifies the PIN using a separate
Supabase recovery session for the signed-in user and then updates the password;
the browser's existing session is not replaced. A PIN is single-use. If the
password update is rejected after verification, request a new PIN. If the result
is uncertain, try signing in before retrying.

Before deploying, configure the Supabase **Reset password** email template to
include `{{ .Token }}` as the PIN, set the email OTP length to six digits, and
ensure the SMTP provider delivers the message. Preserve any recovery links needed
by other clients. Supabase controls PIN expiration and resend/verification rate
limits. Sending a PIN uses the password-recovery flow and may invalidate an earlier
recovery request. Test email delivery, invalid and expired PINs, and an actual
password change with a test account in each environment. If the Supabase project
requires the current password for password changes, that policy must be reconciled
with this flow; rejected updates are shown to the user.

Supabase Auth sends these emails through its own SMTP configuration; the app's
`RESEND_API_KEY` and `RESEND_FROM_EMAIL` settings do not configure Auth SMTP.
If delivery fails, inspect the Supabase Auth logs and SMTP provider logs, and check
the SMTP credentials and verified sender. Keep credentials and PINs out of logs
and support requests.

This PIN requirement is enforced by AppointCare's change-password endpoint, not
globally by Supabase for direct Auth API calls. Supabase's **Secure password change**
setting requires reauthentication only for sessions older than 24 hours; it does
not enforce a PIN for every direct password update from a recent session.

## Daily accommodation priority

Before deploying, apply `scripts/migrations/20261202050000_appointment_confirmation_time.sql`
in the Supabase SQL Editor for each environment and verify the `confirmed_at` column and
`record_appointment_confirmation_time` trigger exist on `public.appointments`.
Daily Accommodation shows today's confirmed appointments by session, service, and doctor;
the most recently confirmed appointments and their groups appear first. Existing confirmations
have no recorded approval time and appear after timed approvals, ordered by schedule and ID.
Confirmation times are recorded when an appointment becomes confirmed, including clinic-created
follow-ups, and do not change when an already-confirmed appointment is edited or rescheduled.

## Clinic registration

### Specialization document review

Before deploying, apply `scripts/migrations/20261202090000_clinic_supporting_documents.sql`
after the audit migration and verify that the supporting-document bucket is private and its
restrictive storage policy and clinic verification guard are active. Clinic owners can upload
up to 10 supporting documents from their account; administrators review the general permit
and select a supporting document relevant to the registered specialization on the clinic details
page before approving. The server checks that both reviewed files still exist and that the
permit has not changed. Existing verified clinics remain verified when documents are changed
or removed; revoking verification remains an administrator decision. A failed or interrupted
supporting upload/removal remains visible for the clinic to remove or retry; monitor server logs
and storage for abandoned files. Supporting documents are retained until removed by the clinic.

### Permit OCR for administrators

On the admin clinic review page, **Scan document text** reads the existing permit in the
administrator's browser using Tesseract. OCR assets are prepared from installed packages
before `npm run dev` and `npm run build`; document contents are not sent to an OCR service.
English image permits and PDFs of up to 20 pages are supported. OCR can be inaccurate and
does not verify a document's authenticity. Administrators must review the original permit
and make the clinic verification decision separately.

### User identity verification

Before deploying, apply `scripts/migrations/20261202040000_user_identity_verification.sql`
in the Supabase SQL Editor for each environment and verify that the identity bucket is private
and its restrictive policy is active. Patients can submit a JPG, PNG, GIF or PDF (maximum 4 MB)
from their account. Administrators review the original document and optional browser-local OCR
on the user detail page. OCR is not proof of authenticity. Only administrator approval plus
confirmed email grants the badge; changing the profile name requires a new ID review.

The private ID is retained until 90 days after review, or removed during account deletion.
Pending IDs remain until reviewed or the account is deleted. Set `IDENTITY_CLEANUP_SECRET`
to a unique random secret of at least 32 characters and configure a trusted external scheduler
to POST to `/api/admin/identity/cleanup` with `Authorization: Bearer <secret>` at least every
five minutes. Configure this **before enabling ID uploads**. Cleanup is asynchronous and may run
late if the scheduler or storage fails; monitor failures and the response's `backlog` flag, retry
until the backlog is clear, and alert on missed runs. The endpoint removes expired IDs, previous
versions, and abandoned uploads. Its stale-upload recovery assumes the Vercel upload function's
60-second maximum duration. Account deletion waits if an ID upload is still being finalized.
Uploads are disabled unless the cleanup secret is configured and a backlog-free cleanup has
succeeded in the preceding 15 minutes. OCR text is not stored by the application.

### Email verification for manual signup

Patient and clinic email/password registrations use Supabase's six-digit signup code.
Before deploying, enable **Confirm email** in Supabase Authentication's Email provider
settings and configure the **Confirm signup** email template to include `{{ .Token }}`
as the verification code. Ensure the project's email OTP length is six digits and its
SMTP provider can deliver authentication emails. For example:

```html
<h2>Verify your AppointCare account</h2>
<p>Enter this verification code in AppointCare: <strong>{{ .Token }}</strong></p>
<p>If you did not sign up, you can ignore this email.</p>
```

Supabase controls code expiry and resend rate limits. Users who leave the signup screen
can return to it and choose **Already have a verification code?** to verify or resend.
If signup reports an existing account, the code-entry screen lets users finish an
unconfirmed signup or resend its code; sign in instead if the email is already confirmed. Verification does not
change an existing account's role or replace its original signup details; patient and clinic
accounts require separate email addresses.
Email confirmation must be enabled in Supabase itself: the app cannot enforce it if
the provider automatically confirms new accounts. Test delivery and verification in each
environment. Google sign-in and existing accounts are unchanged.

Apply `scripts/migrations/20261202020000_clinic_types.sql` in the Supabase SQL Editor
for each environment before deploying the clinic-type dropdown. Apply it after
`scripts/migrations/20261119000000_fix_signup_profile_details.sql`, which also defines
the signup trigger. New clinic registrations save the selected type in `clinics.clinic_type`;
existing clinics remain unclassified until their owners choose a category under
**Account & settings > Edit clinic details**. Changing the category does not change
the clinic's verification status.
Patients browse all registered clinics by type. Verified clinics have a check mark and
only verified clinics accept patient appointment requests. The directory exposes clinic
names, addresses, types, and verification status; it does not expose unverified clinics'
owner IDs or doctor details. To enforce the booking restriction
for direct database inserts and concurrent verification changes, apply
`scripts/migrations/20261202030000_verified_clinic_bookings.sql` in the Supabase SQL
Editor for each environment after the follow-up appointment migration. Existing
appointments and clinic-created follow-ups are unaffected. Clinics without a recognized
type remain visible under **Unclassified**. Direct clinic links continue to open the clinic.
If the clinic-type column is missing, the directory warns patients and temporarily lists
clinics as unclassified. Apply the migration to restore their categories.

### Clinic ratings

Before deploying, apply `scripts/migrations/20261202060000_clinic_ratings.sql` in the
Supabase SQL Editor for each environment and verify the table, validation trigger, and
service-role-only grants. A patient with a completed appointment may submit one editable
1–5 star rating per clinic and an optional review of up to 1,000 characters. Signed-in users
can read ratings and reviews without reviewer names; clinics can view their own ratings and
administrators can view them on clinic details. Reviews are user-supplied and may still
identify someone or contain sensitive information; the form asks patients not to include it.
Ratings are deleted when the patient account or clinic is deleted; existing backups may
retain them until backup retention expires. New administrator backup exports include ratings.

## Inactive sessions

Dashboard sessions show a warning after 29 minutes without activity and sign out the current
browser session after 30 minutes. Activity is shared between tabs in the same browser. If a
tab is suspended or closed, the timeout is checked when the dashboard is resumed or reopened.
Storage or sign-out errors are reported and require the user to sign in again.

This browser-side timeout is not a server-enforced security boundary and does not revoke a
session while all app tabs are closed. For server-side session limits, configure Supabase Auth
[session controls](https://supabase.com/docs/guides/auth/sessions); its inactivity option
requires a Pro plan and checks inactivity on token refresh. Existing access tokens can remain
valid until they expire.

## Required Supabase security migrations

Before deploying the application changes, run `scripts/activity-log.sql` and
`scripts/clinic-permits.sql` in the Supabase SQL Editor for each environment. These
migrations restrict profile role changes and activity-log access, and make the permit bucket
private with clinic-scoped access. Existing public permit links will stop working; the app
uses short-lived signed links instead. Review the deployed database's other policies and grants
as well, since these scripts cannot remove unrelated policies created outside this repository.
Never apply the demo repair script to production.

### User and clinic audit log

After `scripts/activity-log.sql`, the doctor calendar, identity verification, and clinic
ratings migrations, apply `scripts/migrations/20261202070000_user_clinic_audit.sql` in
the Supabase SQL Editor for each environment. Verify the triggers and service-role writes
and cleanup function in the deployed schema. After applying the patient privacy migration,
raw audit records are service-role-only; the administrator view omits legacy summaries and
metadata that may contain personal information. Do not
re-run the older administrator-only migration afterwards: it discards non-admin events.

Administrators can view the last 90 days of recorded changes to profiles, clinics,
appointments, doctors, doctor unavailable dates, identity verification, and clinic ratings.
The database records an actor ID, role at the time, record ID, operation, and timestamp
without copying changed field values. Service-role operations without a trusted actor are
labeled system or unattributed; sign-ins, record reads, and external Auth operations are
not covered. Existing records cannot reconstruct missing actors or historical roles, and
older manually recorded metadata may contain personal information.
Server-side service-role clients must set the audit actor only from `getUser()` after
authentication, never from request data.

On Vercel, configure `CRON_SECRET` (at least 32 characters) for the daily cleanup in
`vercel.json`. Else configure `AUDIT_CLEANUP_SECRET` and a trusted scheduler to POST to
`/api/admin/activity/cleanup` with `Authorization: Bearer <secret>` daily. Each run deletes
up to 5,000 events older than 90 days and reports `backlog` when the limit is reached.
Monitor failures and backlog, and retry until clear. Cleanup can run late during outages;
the admin view hides expired records even before deletion. Protect audit data and backups
as sensitive data.

## Doctor calendar of activities

Before deploying, apply `scripts/migrations/20261201000000_doctor_unavailable_dates.sql`
in the Supabase SQL Editor for each environment. On the clinic doctors page, each doctor has
a calendar for selecting one or more dates to mark unavailable or restore to default availability.
Dates and booking times use Asia/Manila. The existing availability switch remains the default
for all other dates. Existing appointments are not cancelled or automatically notified when
a date is blocked; clinics should review those appointments and contact patients as needed.
Bookings and rescheduling to an unavailable date are rejected.

## Clinic follow-up appointments

After applying the doctor-calendar and appointment-session migrations below, apply
`scripts/migrations/20261202010000_follow_up_appointments.sql` in the Supabase SQL
Editor before deploying this workflow. Clinics can select **Follow-up** for a completed
appointment in the Done tab. It creates a separate confirmed appointment with a new Schedule ID,
linked to the completed visit, which remains in history. The doctor must offer the original
service and be available on the selected date; the session capacity still applies.

If follow-up creation reports that `follow_up_of` is missing from the schema cache, verify
that the migration was applied to the Supabase project used by the app. In its SQL Editor,
check for the column and validation trigger:

```sql
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'appointments' and column_name = 'follow_up_of';

select tgname from pg_trigger
where tgrelid = 'public.appointments'::regclass
  and tgname = 'validate_follow_up_appointment' and not tgisinternal;
```

If either is absent, apply the complete migration, not just the column. If both are present,
run `notify pgrst, 'reload schema';` in the SQL Editor and retry after the cache reloads.

## Appointment sessions

Apply `scripts/migrations/20261201000000_doctor_unavailable_dates.sql` first, then
`scripts/migrations/20261201220000_appointment_sessions.sql` in the Supabase SQL Editor
before deploying. Back up the database first. The session migration converts all existing
appointments, including history, by Philippine time: before noon becomes morning and noon
onward becomes afternoon. The original timestamp is retained in `previous_scheduled_at`.
Existing patients are not automatically notified of this conversion; clinics should contact
them before using the new schedules. Existing sessions with more than 10 active appointments
are retained but will not accept additional bookings until below the limit.

Appointments use morning (8 AM–12 PM) or afternoon (1–5 PM) Philippine-time sessions.
Each clinic can have up to 10 pending or confirmed appointments per session. Bookings and
rescheduling close when the chosen session starts; appointment history includes a session
once it ends. The stored `scheduled_at` timestamp represents the session start, not an
individual appointment time.

Follow-up email and SMS identify the new session as a follow-up rather than
a reschedule; an optional clinic note is included in both.

The clinic **Daily Accommodation** navigation tab displays today’s confirmed appointments
in separate morning and afternoon sections, grouped by service and doctor, using Philippine
time. It refreshes every minute;
pending, completed and cancelled appointments remain available on the appointments page.
Clinic and user dashboards show the four most recently created appointments. On the clinic dashboard,
recent appointments appear below today's confirmed appointments; on the user dashboard, they appear
above the statistics.
The user-facing account label is **User**; the existing `patient` role and routes remain
unchanged internally for compatibility. Appointment participants may still be called patients.

Clinic dashboard insights show services selected at that clinic. Admin insights show services
and clinics across the platform. Counts include every appointment status, including cancelled
requests, so clinic counts do not represent completed visits. The period filter uses appointment
creation time, and entries without a recorded service are counted separately.

Clinic and patient appointment lists display 10 loaded records per page after filtering;
their history pages retrieve 10 records per page from the database. Main-list pagination
does not increase the number of records fetched or bypass database response limits.
The patient clinic directory paginates each category after loading the directory;
administrator clinic and user directories retrieve 10 records per page from the database.
User appointments can be filtered by status; search and pagination apply within the selected
status. The separate appointment history remains available.

Apply `scripts/migrations/20261202100000_patient_privacy.sql` after the audit migration and
verify the restrictive profile and appointment policies in each environment. Direct profile
reads are limited to the owner; direct appointment reads and updates are limited to the
patient or the owning clinic. Existing permissive policies are still needed to grant access.
Clinic appointment responses include care notes and masked patient contacts, but not the
patient's other profile details. Administrators see names, roles and masked contacts; identity
review is an explicit exception allowing administrators to view submitted IDs. Automated
notifications use original contact details only on the server. Care notes and other patient
details must not be put into public clinic reviews or other free-text fields.

## AI assistant scope

The assistant provides guidance about AppointCare and clinic discovery; it cannot perform
appointments, access accounts, or provide medical advice. Chat messages and the clinic
directory of verified clinics, their default specialty-based booking services, and registered
clinic types (including unverified clinics) are sent to Gemini. Clinic suggestions can be
selected to open their directory page. Service lists are booking defaults, not confirmation
that a clinic provides them; confirm with the clinic. Doctor listings reflect default setups,
not live availability; booking checks current availability. General requests for all available
clinics list the verified directory, including clinics without a doctor marked available.
For clinic hours, walk-ins, fees, on-duty doctors, and other details not in the directory,
the assistant directs users to confirm with the clinic; it cannot book through chat or
provide verified transit directions.
For unrelated questions, it is instructed to explain that they are outside its scope.
The assistant retains the latest five complete exchanges as conversation context;
failed exchanges are excluded from later requests. Gemini can impose request or token
limits, including after consecutive questions. If a limit is reached, the assistant
reports it and users should wait before retrying; a longer quota window may require
waiting longer or reviewing the project's Gemini quota and billing settings.
The assistant's interpretation and matches are generated by the model and may be incomplete
or inaccurate. Users should not include medical records, identifying details,
credentials or payment information. These instructions are model guidance, not a guarantee
against unsafe responses or a technical filter for sensitive data.

## Appointment cancellation requests

Before deploying cancellation requests, apply
`scripts/migrations/20261119030000_appointment_cancellation_requests.sql` in the Supabase SQL
Editor for each environment. Patients can submit a required reason for pending or confirmed
appointments; the clinic must approve the request to cancel the appointment, or decline it
to leave the appointment active. Both parties can see the decision on the appointments page.
When the clinic approves a cancellation, the patient receives an in-app notification and
email and SMS, subject to their preferences and provider availability.

## Appointment notifications

The app sends appointment notifications from server-verified appointment and recipient data.
The old direct email and SMS endpoints return HTTP 410; they must not be used to send arbitrary
messages. The dispatch endpoint accepts only an appointment ID and event type and verifies the
signed-in patient or clinic owner and the appointment state.
Booking requests produce in-app notifications only; confirmation sends an in-app notification
and email and SMS, subject to the patient's preferences and provider availability.

Configure these server-only environment variables (never use the `NEXT_PUBLIC_` prefix):

- `RESEND_API_KEY`: a Resend API key.
- `RESEND_FROM_EMAIL`: a sender address on a verified Resend domain, optionally formatted
  as `AppointCare <appointments@example.com>`. Resend's test sender has recipient restrictions.
- `TEXTBEE_API_KEY`: a TextBee API key.
- `TEXTBEE_DEVICE_ID` (optional): a registered TextBee device ID. If omitted, TextBee selects
  the default or most recently active enabled device.

TextBee needs a registered Android phone with the app online and a working SIM. Save patient
phone numbers with a country code when needed (for example `+15551234567`); local numbers are
interpreted by the sending SIM's carrier. Patients can enable or disable email and SMS in
account preferences. Missing credentials and provider failures are reported rather than
simulated. A provider accepting a request does not guarantee delivery.

When an administrator confirms a clinic verification, the app sends a verification email to
the clinic owner's Supabase account email using the same Resend configuration. If the email
fails, the clinic remains verified and the administrator is warned to notify the clinic
manually. Revoking verification does not send an email.

Patient and clinic signup accept Philippine mobile numbers in `09XXXXXXXXX` or
`+639XXXXXXXXX` format and store them as `+639XXXXXXXXX`. Existing account numbers are not
changed automatically. If your Supabase project uses the signup trigger from
`scripts/separate-patient-clinic-accounts.sql`, the signup trigger also creates the
role-specific account records.

Run `scripts/migrations/20261119000000_fix_signup_profile_details.sql` in the Supabase SQL
Editor after setting up the schema. It updates the signup trigger to copy addresses and phone
numbers into profiles and clinics, and restores missing contact details from signup metadata
for existing accounts. Existing non-null profile values and clinic addresses other than
`Address pending` are preserved; review the backfill before running it if a cleared field
should remain empty. Run it again after any older script that replaces `handle_new_user`.

Run `scripts/migrations/20261119020000_add_appointment_service.sql` before deploying the
appointment service display. New bookings retain the selected service; older bookings show
`Not recorded` because the selection was not previously saved.

For an end-to-end check, use a test patient with contact details you control, enable the desired
notification channels, and create or update an appointment in the app. Check the displayed
channel status and the provider dashboards; this sends real messages and may incur charges.
Run `node --test scripts/test-notifications.mjs` for offline mocked provider tests.

To run reminders, set `REMINDER_CRON_SECRET` to a randomly generated secret of at least 32
characters in the server environment. Configure a trusted scheduler to send a POST request to
`/api/notifications/reminders` with `Authorization: Bearer <secret>` at least hourly. The endpoint is disabled
when the secret is missing or too short. Protect the secret like a password and never put it in
client-side code. The response contains only aggregate counts, not patient details.

For follow-up reminders, first apply
`scripts/migrations/20261202080000_follow_up_reminders.sql` in the Supabase SQL Editor
and verify its table and service-role-only claim function. The scheduler attempts each
confirmed follow-up once per scheduled session within 24 hours of its start, including
late-created follow-ups. A rescheduled session can receive a new reminder. The clinic
appointment list shows whether providers accepted the request, notifications were skipped,
or attention is needed; provider acceptance is not proof of delivery. A claimed reminder is
not automatically retried, even after a worker crash or uncertain provider response, to
avoid duplicate messages. Clinics should contact the patient when delivery is unconfirmed.
An appointment can still change after the final eligibility check and before a provider
accepts the request; cancellation or rescheduling cannot recall an already submitted message.
The scheduler handles at most 100 follow-ups per run; monitor `followUps.backlog`, failures,
and scheduler outages. Ordinary appointments retain their existing reminder behavior.

## Database backups and administrator exports

Use [Supabase managed database backups](https://supabase.com/docs/guides/platform/backups)
for restorable PostgreSQL backups. A project operator must verify the project is on an
eligible Pro, Team, or Enterprise plan, open **Database > Backups** in the Supabase
dashboard, and confirm recent backups and the required retention. Daily backup retention
depends on the plan; point-in-time recovery is an optional paid add-on. Monitor backup
availability and regularly test recovery in an isolated project using Supabase's documented
procedure. Restoring over the active project replaces its current database and causes downtime.
Deleting a Supabase project also deletes its managed backups.

Database backups contain storage metadata, **not uploaded storage objects**. Deleted permits,
identity documents, and other files are not recovered by restoring the database; a separate
secure file-backup strategy is required. Free projects do not receive these managed daily
backups. The app cannot enable or verify the provider's backup plan.

### Scheduled XLSX exports

Apply `scripts/migrations/20261120131500_automated_admin_backups.sql` in the Supabase SQL
Editor for each environment. On Vercel, set `CRON_SECRET` to a random secret of at least 32
characters; Vercel sends it as the authorization header for the weekly GET job configured in
`vercel.json` (Sunday at 04:00 UTC). The protected endpoint is `/api/admin/backup/automated`.
For an external scheduler, set `BACKUP_CRON_SECRET` and send a POST request to
`/api/admin/backup` with `Authorization: Bearer <secret>`. These are XLSX exports of selected
application data, stored in the private `admin_backups` bucket; each weekly run removes files
older than 30 days. Admins can browse and download the latest backups from the Backup Center.
Protect the scheduler secret and backup files as sensitive patient data; do not expose the
secret in client-side code. These exports do not replace restorable database backups. New
exports redact patient contact details, care notes, notification messages, and other personal
fields; older full exports are no longer available through the application and are removed
by the existing retention job. Previously downloaded files and previously issued signed
URLs remain outside this restriction. Protect or dispose of old copies appropriately.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
