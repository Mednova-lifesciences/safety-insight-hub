-- Include the Oxus-held products in the PSUR calendar. The Abacavir schedule
-- is anchored to its existing authored PSUR draft; no IBD or DLP is inferred
-- for products without a source record.
do $$
declare
  v_org_id uuid;
  v_product_id text;
  v_product_name text;
  v_draft jsonb;
  v_interval integer;
  v_schedule jsonb;
begin
  select id
  into v_org_id
  from public.organizations
  where slug = 'pharma-demo'
    and name = 'Oxus Pharma Ltd'
  limit 1;

  if v_org_id is null then
    raise notice 'Oxus pharma-demo tenant not found; PSUR calendar setup skipped';
    return;
  end if;

  update public.pv_products
  set data = coalesce(data, '{}'::jsonb) || jsonb_build_object(
        'ownBrand', true,
        'holder', 'Oxus Pharma Ltd'
      ),
      updated_at = now()
  where organization_id = v_org_id
    and data ->> 'nafdacRegistrationNumber' in (
      'A4-100486', 'A4-100887', 'A4-100885', 'A4-100886',
      'A4-100884', 'C4-1704', 'A4-101566'
    );

  select id, data ->> 'name'
  into v_product_id, v_product_name
  from public.pv_products
  where organization_id = v_org_id
    and data ->> 'nafdacRegistrationNumber' = 'A4-101566'
  limit 1;

  if v_product_id is null then
    raise exception 'Oxus Abacavir/Lamivudine catalog product was not found';
  end if;

  select data
  into v_draft
  from public.pv_psur_drafts
  where organization_id = v_org_id
    and coalesce(data ->> 'status', 'DRAFT') <> 'ARCHIVED'
    and (
      data ->> 'productId' = v_product_id
      or lower(trim(data ->> 'productName')) = lower(trim(v_product_name))
    )
  order by updated_at desc
  limit 1;

  if v_draft is null then
    raise notice 'No existing Abacavir/Lamivudine PSUR draft found; calendar schedule left unset';
    return;
  end if;

  if coalesce(v_draft ->> 'intervalMonths', '') !~ '^(6|12|36|60)$'
     or coalesce(v_draft ->> 'periodStart', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(v_draft ->> 'dlp', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise notice 'Existing Abacavir/Lamivudine draft lacks valid schedule dates; calendar schedule left unset';
    return;
  end if;

  v_interval := (v_draft ->> 'intervalMonths')::integer;
  if ((v_draft ->> 'periodStart')::date + make_interval(months => v_interval))::date
      <> (v_draft ->> 'dlp')::date then
    raise notice 'Existing Abacavir/Lamivudine draft interval does not match calendar date arithmetic; schedule left unset';
    return;
  end if;

  v_schedule := jsonb_build_object(
    'intervalMonths', v_interval,
    'lastDlp', v_draft ->> 'periodStart'
  );
  if nullif(v_draft ->> 'ibd', '') is not null then
    v_schedule := v_schedule || jsonb_build_object('ibd', v_draft ->> 'ibd');
  end if;
  if nullif(v_draft ->> 'ibdUnavailableReason', '') is not null then
    v_schedule := v_schedule || jsonb_build_object(
      'ibdUnavailableReason',
      v_draft ->> 'ibdUnavailableReason'
    );
  end if;

  update public.pv_products
  set data = jsonb_set(
        data,
        '{psur}',
        (coalesce(data -> 'psur', '{}'::jsonb) - 'ibd' - 'ibdUnavailableReason')
          || v_schedule,
        true
      ),
      updated_at = now()
  where id = v_product_id
    and organization_id = v_org_id;
end $$;
