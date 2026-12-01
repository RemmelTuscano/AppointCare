create table if not exists public.doctor_unavailable_dates (
  doctor_id uuid not null references public.doctors(id) on delete cascade,
  unavailable_date date not null,
  primary key (doctor_id, unavailable_date)
);

alter table public.doctor_unavailable_dates enable row level security;

drop policy if exists "Clinic owners manage doctor unavailable dates" on public.doctor_unavailable_dates;
create policy "Clinic owners manage doctor unavailable dates"
  on public.doctor_unavailable_dates for all to authenticated
  using (exists (
    select 1 from public.doctors d
    join public.clinics c on c.id = d.clinic_id
    where d.id = doctor_unavailable_dates.doctor_id and c.user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.doctors d
    join public.clinics c on c.id = d.clinic_id
    where d.id = doctor_unavailable_dates.doctor_id and c.user_id = auth.uid()
  ));

revoke all on public.doctor_unavailable_dates from public, anon, authenticated;
grant select, insert, delete on public.doctor_unavailable_dates to authenticated;
grant all on public.doctor_unavailable_dates to service_role;

create or replace function public.check_doctor_calendar_availability()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and new.doctor_id is not distinct from old.doctor_id
    and new.scheduled_at is not distinct from old.scheduled_at then
    return new;
  end if;
  if new.doctor_id is not null and exists (
    select 1 from public.doctor_unavailable_dates
    where doctor_id = new.doctor_id
      and unavailable_date = (new.scheduled_at at time zone 'Asia/Manila')::date
  ) then
    raise exception 'Doctor is unavailable on the selected date' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists check_doctor_calendar_availability on public.appointments;
create trigger check_doctor_calendar_availability
  before insert or update of doctor_id, scheduled_at on public.appointments
  for each row execute function public.check_doctor_calendar_availability();
