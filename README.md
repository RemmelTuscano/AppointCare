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
existing clinics remain unclassified.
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

To restrict the administrator activity log to administrator actions, run
`scripts/migrations/20261119010000_admin_only_activity.sql` in the Supabase SQL Editor
before deploying the updated app. Existing entries are retained, but only entries attributable
to current administrators at migration time are displayed; historical roles cannot be
reconstructed. New entries are classified using trusted Auth app metadata at the time of
the action. Changes made through service-role database operations without an administrator
actor are not recorded as administrator actions.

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
User appointments can be filtered by status; search and pagination apply within the selected
status. The separate appointment history remains available.

Patient email addresses and phone numbers are masked in clinic appointment responses and
admin user views. Clinic appointment searches use the displayed masked email, not the full
address. Automated notifications still use the original contact details on the server.
This does not redact free-text fields, existing notifications, or administrative backups;
database access policies must also be configured and verified separately.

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
`/api/notifications/reminders` with `Authorization: Bearer <secret>`. The endpoint is disabled
when the secret is missing or too short. Protect the secret like a password and never put it in
client-side code. The response contains only aggregate counts, not patient details.

## Automated administrator backups

Apply `scripts/migrations/20261120131500_automated_admin_backups.sql` in the Supabase SQL
Editor for each environment. On Vercel, set `CRON_SECRET` to a random secret of at least 32
characters; Vercel sends it as the authorization header for the weekly GET job configured in
`vercel.json` (Sunday at 04:00 UTC). The protected endpoint is `/api/admin/backup/automated`.
For an external scheduler, set `BACKUP_CRON_SECRET` and send a POST request to
`/api/admin/backup` with `Authorization: Bearer <secret>`. Backups are XLSX exports of
application data, stored in the private `admin_backups` bucket; each weekly run removes files
older than 30 days. Admins can browse and download the latest backups from the Backup Center.
Protect the scheduler secret and backup files as sensitive patient data; do not expose the
secret in client-side code.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
