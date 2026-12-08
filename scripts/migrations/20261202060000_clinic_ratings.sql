begin;

create table if not exists public.clinic_ratings (
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  patient_id uuid not null references auth.users(id) on delete cascade,
  stars smallint not null check (stars between 1 and 5),
  review text check (review is null or char_length(review) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (clinic_id, patient_id)
);

alter table public.clinic_ratings enable row level security;
revoke all on public.clinic_ratings from public, anon, authenticated;
grant all on public.clinic_ratings to service_role;

create index if not exists clinic_ratings_recent_idx
  on public.clinic_ratings (clinic_id, updated_at desc, patient_id);

create or replace function public.validate_clinic_rating()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.clinic_id is distinct from old.clinic_id or new.patient_id is distinct from old.patient_id) then
    raise exception 'Rating ownership cannot be changed' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.appointments a
    join public.profiles p on p.id = a.patient_id
    where a.patient_id = new.patient_id and a.clinic_id = new.clinic_id
      and a.status::text = 'completed' and p.role::text = 'patient'
  ) then
    raise exception 'A completed appointment is required to rate this clinic' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;

drop trigger if exists validate_clinic_rating on public.clinic_ratings;
create trigger validate_clinic_rating
  before insert or update on public.clinic_ratings
  for each row execute function public.validate_clinic_rating();

create or replace function public.clinic_rating_summary(target_clinic uuid)
returns table (rating_count bigint, average_rating numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select count(*), avg(stars) from public.clinic_ratings where clinic_id = target_clinic;
$$;
revoke all on function public.clinic_rating_summary(uuid) from public, anon, authenticated;
grant execute on function public.clinic_rating_summary(uuid) to service_role;

notify pgrst, 'reload schema';
commit;
