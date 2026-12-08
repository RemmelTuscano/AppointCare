begin;

alter table public.profiles enable row level security;
drop policy if exists "Restrict profile reads to owner" on public.profiles;
create policy "Restrict profile reads to owner" on public.profiles as restrictive for select
  using (auth.uid() = id);
drop policy if exists "Restrict profile updates to owner" on public.profiles;
create policy "Restrict profile updates to owner" on public.profiles as restrictive for update
  using (auth.uid() = id) with check (auth.uid() = id);

alter table public.appointments enable row level security;
drop policy if exists "Restrict appointment reads to participants" on public.appointments;
create policy "Restrict appointment reads to participants" on public.appointments as restrictive for select
  using (patient_id = auth.uid() or exists (
    select 1 from public.clinics c where c.id = clinic_id and c.user_id = auth.uid()
  ));
drop policy if exists "Restrict appointment inserts to patient" on public.appointments;
create policy "Restrict appointment inserts to patient" on public.appointments as restrictive for insert
  with check (patient_id = auth.uid());
drop policy if exists "Restrict appointment updates to participants" on public.appointments;
create policy "Restrict appointment updates to participants" on public.appointments as restrictive for update
  using (patient_id = auth.uid() or exists (
    select 1 from public.clinics c where c.id = clinic_id and c.user_id = auth.uid()
  ))
  with check (patient_id = auth.uid() or exists (
    select 1 from public.clinics c where c.id = clinic_id and c.user_id = auth.uid()
  ));

create or replace function public.prevent_appointment_participant_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if auth.role() = 'authenticated' and (new.patient_id is distinct from old.patient_id or new.clinic_id is distinct from old.clinic_id) then
    raise exception 'Appointment participants cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists prevent_appointment_participant_change on public.appointments;
create trigger prevent_appointment_participant_change before update on public.appointments
  for each row execute function public.prevent_appointment_participant_change();

revoke select on public.activity_logs from public, anon, authenticated;

commit;
