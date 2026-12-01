begin;

alter table public.appointments
  add column if not exists follow_up_of uuid references public.appointments(id) on delete set null;

create or replace function public.validate_follow_up_appointment()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  original public.appointments%rowtype;
begin
  if new.follow_up_of is null then
    return new;
  end if;

  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Follow-up appointments must be created by the clinic' using errcode = 'P0001';
  end if;

  select * into original from public.appointments where id = new.follow_up_of for share;
  if not found or original.status <> 'completed'
    or original.clinic_id <> new.clinic_id or original.patient_id <> new.patient_id then
    raise exception 'Follow-up requires a completed appointment for the same patient and clinic' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_follow_up_appointment on public.appointments;
create trigger validate_follow_up_appointment
  before insert or update of follow_up_of, clinic_id, patient_id on public.appointments
  for each row execute function public.validate_follow_up_appointment();

notify pgrst, 'reload schema';

commit;
