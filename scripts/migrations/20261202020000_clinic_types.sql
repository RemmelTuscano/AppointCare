begin;

alter table public.clinics add column if not exists clinic_type text;

alter table public.clinics drop constraint if exists clinics_clinic_type_check;
alter table public.clinics add constraint clinics_clinic_type_check check (
  clinic_type is null or clinic_type in (
    'General Medicine', 'Dental', 'Pediatrics', 'OB-GYN',
    'Specialty Medicine', 'Diagnostic Laboratory', 'Medical Imaging', 'Physical Therapy'
  )
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  selected_role public.user_role;
  registered_clinic_id uuid;
begin
  selected_role := case
    when new.raw_user_meta_data->>'role' = 'clinic' then 'clinic'::public.user_role
    else 'patient'::public.user_role
  end;

  insert into public.profiles (id, role, email, full_name, address, phone)
  values (
    new.id, selected_role, new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.email),
    coalesce(new.raw_user_meta_data->>'address', new.raw_user_meta_data->>'location'),
    new.raw_user_meta_data->>'phone'
  )
  on conflict (id) do nothing;

  if selected_role = 'clinic' then
    insert into public.clinics (user_id, name, address, phone, email, clinic_type)
    values (
      new.id,
      coalesce(new.raw_user_meta_data->>'clinic_name', new.raw_user_meta_data->>'full_name', 'New clinic'),
      coalesce(new.raw_user_meta_data->>'address', new.raw_user_meta_data->>'location', 'Address pending'),
      new.raw_user_meta_data->>'phone',
      new.email,
      nullif(new.raw_user_meta_data->>'clinic_type', '')
    )
    on conflict (user_id) do nothing;

    if to_regclass('public.clinic_accounts') is not null then
      select id into registered_clinic_id from public.clinics where user_id = new.id;
      insert into public.clinic_accounts (user_id, clinic_id)
      values (new.id, registered_clinic_id)
      on conflict (user_id) do nothing;
    end if;
  elsif to_regclass('public.patient_accounts') is not null then
    insert into public.patient_accounts (user_id)
    values (new.id)
    on conflict (user_id) do nothing;
  end if;

  return new;
end;
$$;

commit;
