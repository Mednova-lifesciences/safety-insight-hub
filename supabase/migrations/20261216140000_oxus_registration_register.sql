-- Align the pharma-demo registration register with the seven Oxus NAFDAC
-- products imported into its catalog. Existing unrelated registrations are
-- retained as withdrawn history rather than deleted.
do $$
declare
  v_org_id uuid;
  v_product_id text;
  v_registration_id text;
  v_row record;
  v_data jsonb;
begin
  select id
  into v_org_id
  from public.organizations
  where slug = 'pharma-demo'
    and name = 'Oxus Pharma Ltd'
  limit 1;

  if v_org_id is null then
    raise notice 'Oxus pharma-demo tenant not found; registration import skipped';
    return;
  end if;

  for v_row in
    select *
    from (
      values
        ('A4-100486', 'Rifampicin 150 mg + Isoniazid 75 mg + Pyrazinamide 400 mg + Ethambutol 275 mg Tablets USP', '2023-07-27', '2028-07-26'),
        ('A4-100887', 'Artesunate 100 mg + Amodiaquine 270 mg Tablets', '2024-06-27', '2029-06-26'),
        ('A4-100885', 'Artesunate 25 mg + Amodiaquine 67.5 mg Tablets', '2024-06-27', '2029-06-26'),
        ('A4-100886', 'Artesunate 50 mg + Amodiaquine 135 mg Tablets', '2024-06-27', '2029-06-26'),
        ('A4-100884', 'Dolutegravir 50 mg Tablets', '2024-06-27', '2029-06-26'),
        ('C4-1704', 'Dolutegravir/Lamivudine/Tenofovir Disoproxil Fumarate 50/300/300 mg Tablets', '2024-10-31', '2029-10-30'),
        ('A4-101566', 'Abacavir 600 mg + Lamivudine 300 mg Tablets', '2025-09-24', '2030-09-23')
    ) as products(nafdac_number, product_name, issue_date, expiry_date)
  loop
    select id
    into v_product_id
    from public.pv_products
    where organization_id = v_org_id
      and data ->> 'nafdacRegistrationNumber' = v_row.nafdac_number
    limit 1;

    if v_product_id is null then
      raise exception 'Oxus catalog product for NAFDAC number % was not found', v_row.nafdac_number;
    end if;

    select id
    into v_registration_id
    from public.pv_registrations
    where organization_id = v_org_id
      and data ->> 'registrationNumber' = v_row.nafdac_number
    order by (data ->> 'status' = 'ACTIVE') desc, created_at
    limit 1;

    v_registration_id := coalesce(
      v_registration_id,
      'reg-oxus-' || md5(v_org_id::text || ':' || v_row.nafdac_number)
    );
    v_data := jsonb_build_object(
      'productName', v_row.product_name,
      'productId', v_product_id,
      'registrationNumber', v_row.nafdac_number,
      'holder', 'Oxus Pharma Ltd',
      'issueDate', v_row.issue_date,
      'expiryDate', v_row.expiry_date,
      'status', 'ACTIVE',
      'variations', '[]'::jsonb,
      'commitments', '[]'::jsonb,
      'notes', 'Seeded from the NAFDAC Greenbook product record for the Oxus demonstration portfolio. Confirm against the current registration certificate before regulatory submission.'
    );

    insert into public.pv_registrations (id, organization_id, data)
    values (v_registration_id, v_org_id, v_data)
    on conflict (id) do update
    set organization_id = excluded.organization_id,
        data = excluded.data;

    update public.pv_registrations
    set data = jsonb_set(
      data,
      '{status}',
      to_jsonb('WITHDRAWN'::text),
      true
    )
    where organization_id = v_org_id
      and data ->> 'registrationNumber' = v_row.nafdac_number
      and id <> v_registration_id
      and coalesce(data ->> 'status', 'ACTIVE') <> 'WITHDRAWN';
  end loop;

  update public.pv_registrations
  set data = jsonb_set(
    jsonb_set(
      data,
      '{status}',
      to_jsonb('WITHDRAWN'::text),
      true
    ),
    '{notes}',
    to_jsonb(concat_ws(
      E'\n',
      nullif(data ->> 'notes', ''),
      'Retired from the active Oxus demo portfolio; the current catalog is represented by the seven NAFDAC registrations imported in this migration.'
    )),
    true
  )
  where organization_id = v_org_id
    and coalesce(data ->> 'status', 'ACTIVE') <> 'WITHDRAWN'
    and coalesce(data ->> 'registrationNumber', '') not in (
      'A4-100486', 'A4-100887', 'A4-100885', 'A4-100886',
      'A4-100884', 'C4-1704', 'A4-101566'
    );
end $$;
