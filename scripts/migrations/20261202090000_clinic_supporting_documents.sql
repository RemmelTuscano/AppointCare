begin;

create table if not exists public.clinic_supporting_documents (
  id uuid primary key,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  document_path text not null unique,
  description text not null check (char_length(btrim(description)) between 1 and 100),
  status text not null check (status in ('uploading', 'ready', 'deleting')),
  created_at timestamptz not null default now()
);
alter table public.clinic_supporting_documents enable row level security;
revoke all on public.clinic_supporting_documents from public, anon, authenticated;
grant all on public.clinic_supporting_documents to service_role;

insert into storage.buckets (id, name, public)
values ('clinic_supporting_documents', 'Clinic supporting documents', false)
on conflict (id) do update set public = false;

drop policy if exists "Restrict supporting document access" on storage.objects;
create policy "Restrict supporting document access" on storage.objects as restrictive for all
  using (bucket_id <> 'clinic_supporting_documents')
  with check (bucket_id <> 'clinic_supporting_documents');

drop policy if exists "Enforce server-only permit uploads" on storage.objects;
create policy "Enforce server-only permit uploads" on storage.objects as restrictive for insert
  with check (bucket_id <> 'clinic_permits');
drop policy if exists "Enforce server-only permit updates" on storage.objects;
create policy "Enforce server-only permit updates" on storage.objects as restrictive for update
  using (bucket_id <> 'clinic_permits') with check (bucket_id <> 'clinic_permits');
drop policy if exists "Enforce server-only permit removal" on storage.objects;
create policy "Enforce server-only permit removal" on storage.objects as restrictive for delete
  using (bucket_id <> 'clinic_permits');

create or replace function public.limit_clinic_supporting_documents()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.clinic_id::text, 0));
  if (select count(*) from public.clinic_supporting_documents where clinic_id = new.clinic_id) >= 10 then
    raise exception 'Maximum supporting documents reached' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists limit_clinic_supporting_documents on public.clinic_supporting_documents;
create trigger limit_clinic_supporting_documents before insert on public.clinic_supporting_documents
  for each row execute function public.limit_clinic_supporting_documents();

drop trigger if exists clinic_supporting_documents_activity_trigger on public.clinic_supporting_documents;
create trigger clinic_supporting_documents_activity_trigger after insert or update or delete on public.clinic_supporting_documents
  for each row execute function public.log_activity();

create or replace function public.guard_clinic_verification()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' and new.is_verified is true)
     or (tg_op = 'UPDATE' and new.is_verified is distinct from old.is_verified) then
    if auth.role() = 'authenticated' then
      raise exception 'Only administrators can change clinic verification' using errcode = '42501';
    end if;
    if new.is_verified is true and (
      not exists (select 1 from storage.objects o where o.bucket_id = 'clinic_permits' and o.name = new.permit_url)
      or not exists (
        select 1 from public.clinic_supporting_documents d
        join storage.objects o on o.bucket_id = 'clinic_supporting_documents' and o.name = d.document_path
        where d.clinic_id = new.id and d.status = 'ready'
      )
    ) then
      raise exception 'A general permit and supporting document are required' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_clinic_verification on public.clinics;
create trigger guard_clinic_verification before insert or update of is_verified on public.clinics
  for each row execute function public.guard_clinic_verification();

create or replace function public.verify_clinic_with_documents(target_clinic uuid, expected_permit text, supporting_document uuid)
returns table (id uuid, name text, user_id uuid)
language plpgsql security definer set search_path = ''
as $$
declare
  clinic public.clinics%rowtype;
  doc public.clinic_supporting_documents%rowtype;
begin
  select * into clinic from public.clinics c where c.id = target_clinic for update;
  if not found or clinic.is_verified is true or clinic.permit_url is distinct from expected_permit
     or expected_permit is null then
    raise exception 'Clinic or reviewed permit changed' using errcode = 'P0001';
  end if;
  select * into doc from public.clinic_supporting_documents d
    where d.id = supporting_document and d.clinic_id = target_clinic and d.status = 'ready' for share;
  if not found then
    raise exception 'A general permit and reviewed supporting document are required' using errcode = 'P0001';
  end if;
  perform 1 from storage.objects o where o.bucket_id = 'clinic_permits' and o.name = expected_permit for share;
  if not found then
    raise exception 'A general permit and reviewed supporting document are required' using errcode = 'P0001';
  end if;
  perform 1 from storage.objects o where o.bucket_id = 'clinic_supporting_documents' and o.name = doc.document_path for share;
  if not found then
    raise exception 'A general permit and reviewed supporting document are required' using errcode = 'P0001';
  end if;
  update public.clinics c set is_verified = true where c.id = target_clinic;
  return query select clinic.id, clinic.name, clinic.user_id;
end;
$$;
revoke all on function public.verify_clinic_with_documents(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.verify_clinic_with_documents(uuid, text, uuid) to service_role;

notify pgrst, 'reload schema';
commit;
