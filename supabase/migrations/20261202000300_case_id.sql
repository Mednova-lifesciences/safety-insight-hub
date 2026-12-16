create sequence public.pv_case_number minvalue 900001 start with 900001;
select setval('public.pv_case_number', greatest(900001, coalesce(max(split_part(id,'-',3)::bigint)+1,900001)),false)
from public.pv_cases where id ~ '^MN-[0-9]{4}-[0-9]{6,12}$';
grant usage on sequence public.pv_case_number to authenticated;
create function public.pv_create_case(p_data jsonb) returns text
language plpgsql security invoker set search_path=public,pg_temp as $$
declare case_key text;
begin
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Invalid case data'; end if;
  loop
    case_key := 'MN-'||to_char(current_date,'YYYY')||'-'||nextval('public.pv_case_number');
    insert into pv_cases (id,data) values(case_key,p_data||jsonb_build_object('id',case_key)) on conflict(id) do nothing;
    if found then return case_key; end if;
  end loop;
end $$;
revoke all on function public.pv_create_case(jsonb) from public;
grant execute on function public.pv_create_case(jsonb) to authenticated;
