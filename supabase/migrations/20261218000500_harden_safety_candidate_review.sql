drop policy if exists pv_safety_candidates_manage_update on public.pv_safety_candidates;
create policy pv_safety_candidates_manage_update
on public.pv_safety_candidates for update to authenticated
using (
  organization_id = public.current_org_id()
  and (select role from public.profiles where id = auth.uid())
    in ('PV_COORDINATOR','PV_MANAGER')
)
with check (
  organization_id = public.current_org_id()
  and (select role from public.profiles where id = auth.uid())
    in ('PV_COORDINATOR','PV_MANAGER')
);
