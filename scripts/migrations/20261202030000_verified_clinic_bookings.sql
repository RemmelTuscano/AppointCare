begin;

create or replace function public.require_verified_clinic_for_booking()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  clinic_verified boolean;
begin
  if tg_op = 'UPDATE' and new.clinic_id is not distinct from old.clinic_id then
    return new;
  end if;

  if new.follow_up_of is not null and coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;

  select is_verified into clinic_verified
  from public.clinics
  where id = new.clinic_id
  for share;

  if clinic_verified is distinct from true then
    raise exception 'Clinic is not verified for booking' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists require_verified_clinic_for_booking on public.appointments;
create trigger require_verified_clinic_for_booking
  before insert or update of clinic_id on public.appointments
  for each row execute function public.require_verified_clinic_for_booking();

commit;
