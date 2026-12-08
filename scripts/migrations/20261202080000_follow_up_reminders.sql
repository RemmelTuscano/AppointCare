begin;

create table if not exists public.follow_up_reminders (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  scheduled_at timestamptz not null,
  status text not null default 'processing' check (status in ('processing', 'accepted', 'skipped', 'needs_attention', 'cancelled')),
  email_status text check (email_status in ('accepted', 'skipped', 'failed')),
  sms_status text check (sms_status in ('accepted', 'skipped', 'failed', 'warning')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (appointment_id, scheduled_at)
);

alter table public.follow_up_reminders enable row level security;
revoke all on public.follow_up_reminders from public, anon, authenticated;
grant all on public.follow_up_reminders to service_role;

create or replace function public.claim_follow_up_reminder()
returns table (reminder_id uuid, appointment_id uuid, scheduled_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_id uuid;
  selected_time timestamptz;
  claimed_id uuid;
begin
  select a.id, a.scheduled_at into selected_id, selected_time
  from public.appointments a
  where a.follow_up_of is not null and a.status::text = 'confirmed'
    and a.scheduled_at > now() and a.scheduled_at <= now() + interval '24 hours'
    and not exists (
      select 1 from public.follow_up_reminders r
      where r.appointment_id = a.id and r.scheduled_at = a.scheduled_at
    )
  order by a.scheduled_at, a.id
  for update of a skip locked
  limit 1;
  if selected_id is null then return; end if;
  insert into public.follow_up_reminders (appointment_id, scheduled_at)
  values (selected_id, selected_time) returning id into claimed_id;
  return query select claimed_id, selected_id, selected_time;
end;
$$;
revoke all on function public.claim_follow_up_reminder() from public, anon, authenticated;
grant execute on function public.claim_follow_up_reminder() to service_role;

notify pgrst, 'reload schema';
commit;
