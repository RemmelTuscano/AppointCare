begin;

alter table public.activity_logs add column if not exists actor_identifier uuid;
alter table public.activity_logs add column if not exists actor_role text;
update public.activity_logs
set actor_identifier = actor_id, actor_role = case when actor_is_admin then 'admin' else 'unknown' end
where actor_identifier is null and actor_id is not null;

drop trigger if exists activity_logs_admin_only on public.activity_logs;

create or replace function public.classify_activity_actor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.actor_identifier := coalesce(new.actor_identifier, new.actor_id);
  select case when u.raw_app_meta_data->>'role' = 'admin' then 'admin'
              when p.role::text in ('patient', 'clinic') then p.role::text
              else 'unknown' end
    into new.actor_role
    from auth.users u left join public.profiles p on p.id = u.id
    where u.id = new.actor_identifier;
  new.actor_role := coalesce(new.actor_role, case when new.actor_identifier is null then 'system' else 'unknown' end);
  new.actor_is_admin := new.actor_role = 'admin';
  return new;
end;
$$;

drop trigger if exists classify_activity_actor on public.activity_logs;
create trigger classify_activity_actor before insert on public.activity_logs
  for each row execute function public.classify_activity_actor();

alter table public.activity_logs enable row level security;
revoke all on public.activity_logs from public, anon, authenticated;
grant select on public.activity_logs to authenticated;
grant insert, select, delete on public.activity_logs to service_role;

drop policy if exists "Admins can view activity logs" on public.activity_logs;
create policy "Admins can view activity logs" on public.activity_logs for select to authenticated
  using (auth.jwt()->'app_metadata'->>'role' = 'admin');
drop policy if exists "Enforce admin-only activity log access" on public.activity_logs;
create policy "Enforce admin-only activity log access" on public.activity_logs as restrictive for select
  using (coalesce(auth.jwt()->'app_metadata'->>'role' = 'admin', false));

create or replace function public.log_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid;
  actor_profile uuid;
  changed_id uuid;
  kind text;
  headers jsonb;
begin
  if coalesce(auth.role(), '') = 'service_role' then
    headers := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
    if coalesce(headers->>'x-appointcare-actor-id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      actor := (headers->>'x-appointcare-actor-id')::uuid;
    end if;
  else
    actor := auth.uid();
  end if;
  select id into actor_profile from public.profiles where id = actor;

  if tg_table_name = 'doctor_unavailable_dates' then
    changed_id := coalesce(new.doctor_id, old.doctor_id);
    kind := 'doctor';
  elsif tg_table_name = 'user_identity_verifications' then
    changed_id := coalesce(new.user_id, old.user_id);
    kind := 'profile';
  elsif tg_table_name in ('clinic_ratings', 'clinic_supporting_documents') then
    changed_id := coalesce(new.clinic_id, old.clinic_id);
    kind := 'clinic';
  else
    changed_id := coalesce(new.id, old.id);
    kind := case tg_table_name when 'profiles' then 'profile' when 'clinics' then 'clinic'
      when 'doctors' then 'doctor' else 'appointment' end;
  end if;

  insert into public.activity_logs (actor_id, actor_identifier, action, entity_type, entity_id, summary, metadata)
  values (actor_profile, actor, lower(tg_op) || '_' || tg_table_name, kind, changed_id,
    initcap(kind) || ' record ' || lower(tg_op), jsonb_build_object('table', tg_table_name));
  return coalesce(new, old);
end;
$$;

drop trigger if exists profiles_activity_trigger on public.profiles;
create trigger profiles_activity_trigger after insert or update or delete on public.profiles
  for each row execute function public.log_activity();
drop trigger if exists clinics_activity_trigger on public.clinics;
create trigger clinics_activity_trigger after insert or update or delete on public.clinics
  for each row execute function public.log_activity();
drop trigger if exists appointments_activity_trigger on public.appointments;
create trigger appointments_activity_trigger after insert or update or delete on public.appointments
  for each row execute function public.log_activity();
drop trigger if exists doctors_activity_trigger on public.doctors;
create trigger doctors_activity_trigger after insert or update or delete on public.doctors
  for each row execute function public.log_activity();
drop trigger if exists doctor_unavailable_dates_activity_trigger on public.doctor_unavailable_dates;
create trigger doctor_unavailable_dates_activity_trigger after insert or update or delete on public.doctor_unavailable_dates
  for each row execute function public.log_activity();
drop trigger if exists clinic_ratings_activity_trigger on public.clinic_ratings;
create trigger clinic_ratings_activity_trigger after insert or update or delete on public.clinic_ratings
  for each row execute function public.log_activity();
drop trigger if exists user_identity_verifications_activity_trigger on public.user_identity_verifications;
create trigger user_identity_verifications_activity_trigger after insert or update or delete on public.user_identity_verifications
  for each row execute function public.log_activity();

create or replace function public.cleanup_expired_activity()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  with expired as (
    select id from public.activity_logs where created_at < now() - interval '90 days'
    order by created_at limit 5000
  )
  delete from public.activity_logs where id in (select id from expired);
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.cleanup_expired_activity() from public, anon, authenticated;
grant execute on function public.cleanup_expired_activity() to service_role;

notify pgrst, 'reload schema';
commit;
