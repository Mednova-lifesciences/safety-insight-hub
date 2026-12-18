-- Phase 1: private product document library and immutable version metadata.
-- Additive only: no existing product, registration, PSUR or tenant data is changed.

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'product-documents',
  'product-documents',
  false,
  26214400,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/png',
    'image/jpeg'
  ]
)
 on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.pv_product_documents (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id text not null,
  title text not null,
  category text not null check (category in (
    'SMPC',
    'NAFDAC_REGISTRATION_CERTIFICATE',
    'PATIENT_INFORMATION_LEAFLET',
    'PREVIOUS_PSUR',
    'RISK_MANAGEMENT_PLAN',
    'OTHER'
  )),
  description text,
  current_version_id text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pv_product_document_versions (
  id text primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  document_id text not null references public.pv_product_documents(id) on delete cascade,
  version_number integer not null,
  original_filename text not null,
  storage_path text not null,
  mime_type text not null,
  file_extension text not null,
  file_size_bytes bigint not null check (file_size_bytes >= 0),
  sha256_hash text,
  upload_status text not null default 'UPLOADING' check (
    upload_status in ('UPLOADING', 'UPLOADED', 'FAILED')
  ),
  uploaded_by text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (document_id, version_number)
);

create unique index if not exists uq_pv_products_id_organization
  on public.pv_products(id, organization_id);
create unique index if not exists uq_pv_product_documents_id_organization
  on public.pv_product_documents(id, organization_id);
create unique index if not exists uq_pv_product_document_versions_id_organization
  on public.pv_product_document_versions(id, organization_id);

alter table public.pv_product_documents
  add constraint pv_product_documents_product_fk
  foreign key (product_id, organization_id)
  references public.pv_products(id, organization_id)
  on delete restrict;

alter table public.pv_product_document_versions
  add constraint pv_product_document_versions_document_fk
  foreign key (document_id, organization_id)
  references public.pv_product_documents(id, organization_id)
  on delete cascade;

alter table public.pv_product_documents
  add constraint pv_product_documents_current_version_fk
  foreign key (current_version_id, organization_id)
  references public.pv_product_document_versions(id, organization_id)
  on delete set null;

create index if not exists idx_pv_product_documents_org_product
  on public.pv_product_documents(organization_id, product_id);
create index if not exists idx_pv_product_document_versions_org_document
  on public.pv_product_document_versions(organization_id, document_id, version_number desc);
create index if not exists idx_pv_product_document_versions_status
  on public.pv_product_document_versions(upload_status);

create or replace function public.validate_product_document_association()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.pv_products p
    where p.id = new.product_id
      and p.organization_id = new.organization_id
  ) then
    raise exception 'Product document product must belong to the same organization';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_validate_product_document_association on public.pv_product_documents;
create trigger trg_validate_product_document_association
before insert or update of product_id, organization_id
on public.pv_product_documents
for each row execute function public.validate_product_document_association();

create or replace function public.validate_product_document_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_document public.pv_product_documents;
begin
  select * into v_document
  from public.pv_product_documents
  where id = new.document_id
  for update;

  if v_document.id is null then
    raise exception 'Document not found';
  end if;
  if v_document.organization_id <> new.organization_id then
    raise exception 'Document version organization does not match document organization';
  end if;

  perform pg_advisory_xact_lock(hashtext(new.document_id));
  select coalesce(max(version_number), 0) + 1
  into new.version_number
  from public.pv_product_document_versions
  where document_id = new.document_id;

  return new;
end;
$$;

drop trigger if exists trg_validate_product_document_version on public.pv_product_document_versions;
create trigger trg_validate_product_document_version
before insert
on public.pv_product_document_versions
for each row execute function public.validate_product_document_version();

create or replace function public.validate_product_document_version_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.upload_status <> 'UPLOADING' then
      raise exception 'New versions must start in UPLOADING status';
    end if;
    if new.completed_at is not null then
      raise exception 'A new version cannot have a completed_at timestamp';
    end if;
    return new;
  end if;

  if row(new.document_id, new.organization_id, new.version_number, new.original_filename,
         new.storage_path, new.mime_type, new.file_extension, new.file_size_bytes,
         new.sha256_hash, new.uploaded_by, new.created_at)
     is distinct from
     row(old.document_id, old.organization_id, old.version_number, old.original_filename,
         old.storage_path, old.mime_type, old.file_extension, old.file_size_bytes,
         old.sha256_hash, old.uploaded_by, old.created_at) then
    raise exception 'Immutable product document version fields cannot be changed';
  end if;

  if old.upload_status = 'UPLOADING'
     and new.upload_status not in ('UPLOADED', 'FAILED') then
    raise exception 'Invalid product document version status transition';
  end if;
  if old.upload_status <> 'UPLOADING'
     and new.upload_status <> old.upload_status then
    raise exception 'Terminal product document version status cannot change';
  end if;
  if new.upload_status = 'UPLOADED' and new.completed_at is null then
    raise exception 'UPLOADED versions must have completed_at';
  end if;
  if new.upload_status = 'FAILED' and new.completed_at is not null then
    raise exception 'FAILED versions cannot have completed_at';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_product_document_version_lifecycle on public.pv_product_document_versions;
create trigger trg_validate_product_document_version_lifecycle
before insert or update
on public.pv_product_document_versions
for each row execute function public.validate_product_document_version_lifecycle();

create or replace function public.validate_product_document_current_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version public.pv_product_document_versions;
begin
  if new.current_version_id is null then
    return new;
  end if;

  select * into v_version
  from public.pv_product_document_versions
  where id = new.current_version_id;

  if v_version.id is null
     or v_version.document_id <> new.id
     or v_version.organization_id <> new.organization_id
     or v_version.upload_status <> 'UPLOADED' then
    raise exception 'Current document version is invalid';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_validate_product_document_current_version on public.pv_product_documents;
create trigger trg_validate_product_document_current_version
before insert or update of current_version_id, organization_id
on public.pv_product_documents
for each row execute function public.validate_product_document_current_version();

alter table public.pv_product_documents enable row level security;
alter table public.pv_product_document_versions enable row level security;

revoke all on public.pv_product_documents from anon;
revoke all on public.pv_product_document_versions from anon;
revoke delete, truncate on public.pv_product_documents from authenticated;
revoke delete, truncate on public.pv_product_document_versions from authenticated;
grant select, insert, update on public.pv_product_documents to authenticated;
grant select, insert on public.pv_product_document_versions to authenticated;
revoke update on public.pv_product_document_versions from authenticated;

drop policy if exists product_documents_staff_read on public.pv_product_documents;
create policy product_documents_staff_read
on public.pv_product_documents for select to authenticated
using (
  organization_id = public.current_org_id()
  and (select role from public.profiles where id = auth.uid())
    in ('FIELD_ASSOCIATE', 'PV_COORDINATOR', 'PV_MANAGER')
);

drop policy if exists product_documents_manage_insert on public.pv_product_documents;
create policy product_documents_manage_insert
on public.pv_product_documents for insert to authenticated
with check (
  organization_id = public.current_org_id()
  and (select role from public.profiles where id = auth.uid())
    in ('PV_COORDINATOR', 'PV_MANAGER')
);

drop policy if exists product_documents_manage_update on public.pv_product_documents;
create policy product_documents_manage_update
on public.pv_product_documents for update to authenticated
using (
  organization_id = public.current_org_id()
  and (select role from public.profiles where id = auth.uid())
    in ('PV_COORDINATOR', 'PV_MANAGER')
)
with check (
  organization_id = public.current_org_id()
  and (select role from public.profiles where id = auth.uid())
    in ('PV_COORDINATOR', 'PV_MANAGER')
);

drop policy if exists product_document_versions_staff_read on public.pv_product_document_versions;
create policy product_document_versions_staff_read
on public.pv_product_document_versions for select to authenticated
using (
  organization_id = public.current_org_id()
  and (select role from public.profiles where id = auth.uid())
    in ('FIELD_ASSOCIATE', 'PV_COORDINATOR', 'PV_MANAGER')
);

drop policy if exists product_document_versions_manage_insert on public.pv_product_document_versions;
create policy product_document_versions_manage_insert
on public.pv_product_document_versions for insert to authenticated
with check (
  organization_id = public.current_org_id()
  and (select role from public.profiles where id = auth.uid())
    in ('PV_COORDINATOR', 'PV_MANAGER')
);

drop policy if exists product_document_versions_manage_update on public.pv_product_document_versions;

create or replace function public.complete_product_document_version(
  p_document_id text,
  p_version_id text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_role text;
  v_document public.pv_product_documents;
  v_version public.pv_product_document_versions;
  v_product public.pv_products;
  v_object_name text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  v_org_id := public.current_org_id();
  if v_org_id is null then
    raise exception 'Organisation membership required';
  end if;

  select role into v_role
  from public.profiles
  where id = auth.uid()
    and organization_id = v_org_id;
  if v_role not in ('PV_COORDINATOR', 'PV_MANAGER') then
    raise exception 'Not authorised to complete product document uploads';
  end if;

  select * into v_document
  from public.pv_product_documents
  where id = p_document_id
    and organization_id = v_org_id
  for update;

  if v_document.id is null then
    raise exception 'Product document not found in the current organisation';
  end if;

  select * into v_product
  from public.pv_products
  where id = v_document.product_id
    and organization_id = v_org_id;
  if v_product.id is null then
    raise exception 'Product document is not associated with a product in the current organisation';
  end if;

  select * into v_version
  from public.pv_product_document_versions
  where id = p_version_id
    and document_id = p_document_id
    and organization_id = v_org_id
  for update;

  if v_version.id is null then
    if v_document.current_version_id is null
       and not exists (
         select 1
         from public.pv_product_document_versions
         where document_id = p_document_id
           and organization_id = v_org_id
       ) then
      delete from public.pv_product_documents
      where id = p_document_id
        and organization_id = v_org_id
        and current_version_id is null;
      return;
    end if;
    raise exception 'Product document version not found in the current organisation';
  end if;
  if v_version.upload_status <> 'UPLOADING' then
    raise exception 'Only an UPLOADING version can be completed';
  end if;

  v_object_name := v_org_id::text || '/' || v_document.product_id || '/' || v_document.id || '/' || v_version.id || '/';
  if v_version.storage_path not like v_object_name || '%' then
    raise exception 'Storage path does not match the organisation/product/document/version structure';
  end if;

  if not exists (
    select 1
    from storage.objects o
    where o.bucket_id = 'product-documents'
      and o.name = v_version.storage_path
  ) then
    raise exception 'Product document storage object does not exist';
  end if;

  update public.pv_product_document_versions
  set upload_status = 'UPLOADED', completed_at = now()
  where id = v_version.id
    and document_id = p_document_id
    and organization_id = v_org_id
    and upload_status = 'UPLOADING';

  if not found then
    raise exception 'Product document version upload could not be completed';
  end if;

  update public.pv_product_documents
  set current_version_id = v_version.id, updated_at = now()
  where id = p_document_id
    and organization_id = v_org_id;
end;
$$;

revoke all on function public.complete_product_document_version(text, text) from public;
revoke all on function public.complete_product_document_version(text, text) from anon;
grant execute on function public.complete_product_document_version(text, text) to authenticated;

create or replace function public.cancel_product_document_upload(
  p_document_id text,
  p_version_id text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_role text;
  v_document public.pv_product_documents;
  v_version public.pv_product_document_versions;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  v_org_id := public.current_org_id();
  if v_org_id is null then
    raise exception 'Organisation membership required';
  end if;

  select role into v_role
  from public.profiles
  where id = auth.uid()
    and organization_id = v_org_id;
  if v_role not in ('PV_COORDINATOR', 'PV_MANAGER') then
    raise exception 'Not authorised to cancel product document uploads';
  end if;

  select * into v_document
  from public.pv_product_documents
  where id = p_document_id
    and organization_id = v_org_id
  for update;
  if v_document.id is null then
    raise exception 'Product document not found in the current organisation';
  end if;

  select * into v_version
  from public.pv_product_document_versions
  where id = p_version_id
    and document_id = p_document_id
    and organization_id = v_org_id
  for update;

  if v_version.id is null then
    raise exception 'Product document version not found in the current organisation';
  end if;
  if v_version.upload_status <> 'UPLOADING' then
    raise exception 'Only an UPLOADING version can be cancelled';
  end if;
  if v_document.current_version_id = v_version.id then
    raise exception 'The current version cannot be cancelled';
  end if;

  delete from public.pv_product_document_versions
  where id = v_version.id
    and organization_id = v_org_id
    and document_id = p_document_id
    and upload_status = 'UPLOADING'
    and id <> v_document.current_version_id;

  if v_document.current_version_id is null
     and not exists (
       select 1 from public.pv_product_document_versions
       where document_id = p_document_id
         and organization_id = v_org_id
     ) then
    delete from public.pv_product_documents
    where id = p_document_id
      and organization_id = v_org_id
      and current_version_id is null;
  end if;
end;
$$;

revoke all on function public.cancel_product_document_upload(text, text) from public;
revoke all on function public.cancel_product_document_upload(text, text) from anon;
grant execute on function public.cancel_product_document_upload(text, text) to authenticated;

revoke all on table public.pv_product_documents from anon;
revoke all on table public.pv_product_document_versions from anon;

-- Storage object access is constrained by organisation segment, product/document metadata,
-- and the existing organisation role helper. Files are never public.
drop policy if exists product_documents_storage_select on storage.objects;
create policy product_documents_storage_select
on storage.objects for select to authenticated
using (
  bucket_id = 'product-documents'
  and (storage.foldername(name))[1] = public.current_org_id()::text
  and exists (
    select 1
    from public.pv_product_document_versions v
    join public.pv_product_documents d on d.id = v.document_id
    join public.pv_products p on p.id = d.product_id
    where v.organization_id = public.current_org_id()
      and d.organization_id = public.current_org_id()
      and p.organization_id = public.current_org_id()
      and v.id = (storage.foldername(name))[4]
      and d.id = (storage.foldername(name))[3]
      and p.id = (storage.foldername(name))[2]
      and v.storage_path = name
      and v.upload_status = 'UPLOADED'
  )
);

drop policy if exists product_documents_storage_insert on storage.objects;
create policy product_documents_storage_insert
on storage.objects for insert to authenticated
with check (
  bucket_id = 'product-documents'
  and (storage.foldername(name))[1] = public.current_org_id()::text
  and (select role from public.profiles where id = auth.uid())
    in ('PV_COORDINATOR', 'PV_MANAGER')
  and exists (
    select 1
    from public.pv_product_document_versions v
    join public.pv_product_documents d on d.id = v.document_id
    join public.pv_products p on p.id = d.product_id
    where v.organization_id = public.current_org_id()
      and d.organization_id = public.current_org_id()
      and p.organization_id = public.current_org_id()
      and v.id = (storage.foldername(name))[4]
      and d.id = (storage.foldername(name))[3]
      and p.id = (storage.foldername(name))[2]
      and v.storage_path = name
      and v.upload_status = 'UPLOADING'
  )
);

drop policy if exists product_documents_storage_cleanup on storage.objects;
create policy product_documents_storage_cleanup
on storage.objects for delete to authenticated
using (
  bucket_id = 'product-documents'
  and (storage.foldername(name))[1] = public.current_org_id()::text
  and (select role from public.profiles where id = auth.uid())
    in ('PV_COORDINATOR', 'PV_MANAGER')
  and exists (
    select 1
    from public.pv_product_document_versions v
    join public.pv_product_documents d on d.id = v.document_id
    where v.organization_id = public.current_org_id()
      and d.organization_id = public.current_org_id()
      and v.id = (storage.foldername(name))[4]
      and d.id = (storage.foldername(name))[3]
      and v.storage_path = name
      and v.upload_status in ('UPLOADING', 'FAILED')
  )
);
