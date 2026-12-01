begin;

alter table public.appointments add column if not exists previous_scheduled_at timestamptz;

-- Existing appointments are retained even if their doctor is unavailable that day.
alter table public.appointments disable trigger check_doctor_calendar_availability;
update public.appointments
set previous_scheduled_at = scheduled_at,
    scheduled_at = (
      (scheduled_at at time zone 'Asia/Manila')::date +
      case when (scheduled_at at time zone 'Asia/Manila')::time < time '12:00'
        then time '08:00' else time '13:00' end
    ) at time zone 'Asia/Manila'
where previous_scheduled_at is null;
alter table public.appointments enable trigger check_doctor_calendar_availability;

create or replace function public.enforce_appointment_session()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  active_count integer;
begin
  if (new.scheduled_at at time zone 'Asia/Manila')::time not in (time '08:00', time '13:00') then
    raise exception 'Invalid appointment session' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' or new.scheduled_at is distinct from old.scheduled_at then
    if new.scheduled_at <= now() then
      raise exception 'Appointment session has started' using errcode = 'P0001';
    end if;
  end if;

  if new.status::text not in ('pending', 'confirmed') then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status::text in ('pending', 'confirmed')
    and old.clinic_id = new.clinic_id and old.scheduled_at = new.scheduled_at then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.clinic_id::text || ':' || extract(epoch from new.scheduled_at)::text, 0));
  select count(*) into active_count from public.appointments
  where clinic_id = new.clinic_id and scheduled_at = new.scheduled_at
    and status::text in ('pending', 'confirmed')
    and id is distinct from new.id;
  if active_count >= 10 then
    raise exception 'Appointment session is full' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_appointment_session on public.appointments;
create trigger enforce_appointment_session
  before insert or update of scheduled_at, clinic_id, status on public.appointments
  for each row execute function public.enforce_appointment_session();

commit;
