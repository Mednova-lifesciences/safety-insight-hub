-- No plaintext invitation is persisted. Invite issuance is restricted to the
-- manager of the destination organization. Redemption is transactional.
create table public.pv_organization_invites (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 email text not null,
 role text not null check(role in ('PV_COORDINATOR','FIELD_ASSOCIATE')),
 token_hash text not null unique,
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 consumed_at timestamptz,
 revoked_at timestamptz
);
alter table public.pv_organization_invites enable row level security;
revoke all on public.pv_organization_invites from public,anon,authenticated;
grant select,insert,update on public.pv_organization_invites to service_role;
create index pv_organization_invites_org_email on public.pv_organization_invites(organization_id,email);

create function public.issue_organization_invite(p_email text,p_role text) returns text
language plpgsql security definer set search_path='' as $$
declare org uuid; token text; addr text:=lower(btrim(p_email));
begin
  select organization_id into org from public.profiles where id=auth.uid() and role='PV_MANAGER';
  if org is null then raise exception 'Manager permission required' using errcode='42501'; end if;
  if addr is null or length(addr)>254 or addr !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or p_role is null or p_role not in ('PV_COORDINATOR','FIELD_ASSOCIATE') then
     raise exception 'Enter a valid recipient email and role' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text||':'||addr,0));
  update public.pv_organization_invites set revoked_at=now()
    where organization_id=org and email=addr and consumed_at is null and revoked_at is null;
  token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  insert into public.pv_organization_invites(organization_id,email,role,token_hash,created_by,expires_at)
    values(org,addr,p_role,encode(sha256(convert_to(token,'UTF8')),'hex'),auth.uid(),now()+interval '24 hours');
  return token;
end $$;
create function public.revoke_organization_invites(p_email text) returns integer
language plpgsql security definer set search_path='' as $$
declare org uuid; n integer;
begin
 select organization_id into org from public.profiles where id=auth.uid() and role='PV_MANAGER';
 if org is null then raise exception 'Manager permission required' using errcode='42501';end if;
 update public.pv_organization_invites set revoked_at=now() where organization_id=org and email=lower(btrim(p_email)) and consumed_at is null and revoked_at is null;
 get diagnostics n=row_count; return n;
end $$;
create function public.check_organization_invite(p_token text,p_email text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('organization_id',organization_id,'role',role)
 from public.pv_organization_invites
 where length(p_token)=64 and token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')
   and email=lower(btrim(p_email)) and expires_at>now() and consumed_at is null and revoked_at is null
$$;
create function public.redeem_organization_invite(p_token text,p_email text,p_user_id uuid,p_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare inv public.pv_organization_invites%rowtype;
begin
 if not exists(select 1 from auth.users where id=p_user_id and lower(email)=lower(btrim(p_email))) then
   raise exception 'Invalid invitation user' using errcode='42501'; end if;
 update public.pv_organization_invites set consumed_at=now()
  where length(p_token)=64 and token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')
    and email=lower(btrim(p_email)) and expires_at>now() and consumed_at is null and revoked_at is null
  returning * into inv;
 if not found then raise exception 'Invalid or expired invitation' using errcode='22023';end if;
 insert into public.profiles(id,organization_id,full_name,email,role) values(p_user_id,inv.organization_id,left(p_name,200),inv.email,inv.role);
 return jsonb_build_object('organization_id',inv.organization_id,'role',inv.role);
end $$;
revoke all on function public.issue_organization_invite(text,text), public.revoke_organization_invites(text), public.check_organization_invite(text,text),public.redeem_organization_invite(text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.issue_organization_invite(text,text),public.revoke_organization_invites(text) to authenticated;
grant execute on function public.check_organization_invite(text,text),public.redeem_organization_invite(text,text,uuid,text) to service_role;
