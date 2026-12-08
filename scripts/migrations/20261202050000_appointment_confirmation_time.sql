begin;

alter table public.appointments
  add column if not exists confirmed_at timestamptz;

create or replace function public.record_appointment_confirmation_time()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.confirmed_at := case when new.status::text = 'confirmed' then clock_timestamp() else null end;
  elsif new.status::text = 'confirmed' and old.status::text is distinct from 'confirmed' then
    new.confirmed_at := clock_timestamp();
  else
    new.confirmed_at := old.confirmed_at;
  end if;
  return new;
end;
$$;

drop trigger if exists record_appointment_confirmation_time on public.appointments;
create trigger record_appointment_confirmation_time
  before insert or update on public.appointments
  for each row execute function public.record_appointment_confirmation_time();

notify pgrst, 'reload schema';
commit;
