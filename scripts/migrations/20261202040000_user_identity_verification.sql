create table if not exists public.user_identity_verifications (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null check (status in ('pending', 'approved', 'rejected', 'deleting')),
  document_path text,
  previous_document_path text,
  upload_path text,
  upload_reserved_at timestamptz,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  check (status not in ('approved', 'rejected') or reviewed_at is not null),
  check ((upload_path is null) = (upload_reserved_at is null))
);

alter table public.user_identity_verifications enable row level security;
revoke all on public.user_identity_verifications from public, anon, authenticated;
grant select (user_id, status, submitted_at, reviewed_at) on public.user_identity_verifications to authenticated;
grant all on public.user_identity_verifications to service_role;
create index if not exists user_identity_reviewed_at_idx
  on public.user_identity_verifications (reviewed_at) where document_path is not null;
create index if not exists user_identity_upload_reserved_at_idx
  on public.user_identity_verifications (upload_reserved_at) where upload_path is not null;

create table if not exists public.identity_cleanup_state (
  id boolean primary key default true check (id),
  last_success_at timestamptz
);
alter table public.identity_cleanup_state enable row level security;
revoke all on public.identity_cleanup_state from public, anon, authenticated;
grant all on public.identity_cleanup_state to service_role;
insert into public.identity_cleanup_state (id) values (true) on conflict (id) do nothing;

drop policy if exists "Users read their own identity status" on public.user_identity_verifications;
create policy "Users read their own identity status" on public.user_identity_verifications
  for select to authenticated using (user_id = auth.uid());

insert into storage.buckets (id, name, public)
values ('user_identity_documents', 'User identity documents', false)
on conflict (id) do update set public = false;

drop policy if exists "Enforce user identity document access" on storage.objects;
create policy "Enforce user identity document access" on storage.objects as restrictive for all
  using (bucket_id <> 'user_identity_documents')
  with check (bucket_id <> 'user_identity_documents');

create or replace function public.invalidate_identity_on_name_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.full_name is distinct from old.full_name then
    update public.user_identity_verifications
      set status = 'rejected', reviewed_at = coalesce(reviewed_at, now()), reviewed_by = null
      where user_id = new.id and status in ('pending', 'approved');
  end if;
  return new;
end;
$$;
revoke all on function public.invalidate_identity_on_name_change() from public, anon, authenticated;
drop trigger if exists profiles_invalidate_identity_on_name_change on public.profiles;
create trigger profiles_invalidate_identity_on_name_change
  after update of full_name on public.profiles
  for each row execute function public.invalidate_identity_on_name_change();
