-- Convert the existing MedNova pharma-demo tenant into the Oxus Pharma Ltd
-- demonstration tenant. This changes only the pharma-demo organization.

do $$
declare
  v_org_id uuid;
  v_product_id text;
  v_profile_id text;
  v_profile jsonb;
  v_row record;
  v_table text;
begin
  select id into v_org_id
  from public.organizations
  where slug = 'pharma-demo'
  limit 1;

  if v_org_id is null then
    raise notice 'pharma-demo tenant not found; Oxus demo conversion skipped';
    return;
  end if;

  update public.organizations
  set name = 'Oxus Pharma Ltd',
      updated_at = now()
  where id = v_org_id;

  delete from public.pv_products
  where organization_id = v_org_id;

  for v_row in
    select *
    from (
      values
        ('A4-100486','Rifampicin 150 mg + Isoniazid 75 mg + Pyrazinamide 400 mg + Ethambutol 275 mg Tablets USP','Oxalis Labs','Rifampicin; Isoniazid; Pyrazinamide; Ethambutol','150/75/400/275 mg','J04AM0','2023-07-27','2028-07-26','28 x 6''s, 28 x 24''s (in Alu/PVC blisters)','5375','https://greenbook.nafdac.gov.ng/products/details/5375',array['Rifampicin','Isoniazid','Pyrazinamide','Ethambutol Hydrochloride'],array['Rifampicin: 150 mg','Isoniazid: 75 mg','Pyrazinamide: 400 mg','Ethambutol Hydrochloride: 275 mg']),
        ('A4-100887','Artesunate 100 mg + Amodiaquine 270 mg Tablets','Macleods Pharmaceuticals Ltd.','Artesunate; Amodiaquine','100/270 mg','P01BF01','2024-06-27','2029-06-26','25 x 3''s & 25 x 6''s (in Alu/Alu blisters)','7803','https://greenbook.nafdac.gov.ng/products/details/7803',array['Artesunate','Amodiaquine','Amodiaquine Hydrochloride'],array['Artesunate: 100 mg','Amodiaquine: 270 mg']),
        ('A4-100885','Artesunate 25 mg + Amodiaquine 67.5 mg Tablets','Macleods Pharmaceuticals Ltd.','Artesunate; Amodiaquine','25/67.5 mg','P01BF01','2024-06-27','2029-06-26','25 x 3''s & 25 x 6''s (in Alu/Alu blisters)','7805','https://greenbook.nafdac.gov.ng/products/details/7805',array['Artesunate','Amodiaquine','Amodiaquine Hydrochloride'],array['Artesunate: 25 mg','Amodiaquine: 67.5 mg']),
        ('A4-100886','Artesunate 50 mg + Amodiaquine 135 mg Tablets','Macleods Pharmaceuticals Ltd.','Artesunate; Amodiaquine','50/135 mg','P01BF01','2024-06-27','2029-06-26','25 x 3''s & 25 x 6''s (in Alu/Alu blisters)','7806','https://greenbook.nafdac.gov.ng/products/details/7806',array['Artesunate','Amodiaquine','Amodiaquine Hydrochloride'],array['Artesunate: 50 mg','Amodiaquine: 135 mg']),
        ('A4-100884','Dolutegravir 50 mg Tablets','Macleods Pharmaceuticals Ltd.','Dolutegravir','50 mg','J05AJ03','2024-06-27','2029-06-26','90''s; 180''s','8057','https://greenbook.nafdac.gov.ng/products/details/8057',array['Dolutegravir','Dolutegravir Sodium'],array['Dolutegravir: 50 mg']),
        ('C4-1704','Dolutegravir/Lamivudine/Tenofovir Disoproxil Fumarate 50/300/300 mg Tablets','Macleods Pharmaceuticals Ltd.','Dolutegravir; Lamivudine; Tenofovir Disoproxil Fumarate','50/300/300 mg','J05AR27','2024-10-31','2029-10-30','1 x 30''s; 1 x 90''s (in HDPE bottles)','8609','https://greenbook.nafdac.gov.ng/products/details/8609',array['Dolutegravir','Dolutegravir Sodium','Lamivudine','Tenofovir Disoproxil Fumarate'],array['Dolutegravir: 50 mg','Lamivudine: 300 mg','Tenofovir Disoproxil Fumarate: 300 mg']),
        ('A4-101566','Abacavir 600 mg + Lamivudine 300 mg Tablets','Macleods Pharmaceuticals Ltd.','Abacavir; Lamivudine','600/300 mg','J05AR02','2025-09-24','2030-09-23','1 x 30''s','12860','https://greenbook.nafdac.gov.ng/products/details/12860',array['Abacavir','Abacavir Sulfate','Lamivudine'],array['Abacavir: 600 mg','Lamivudine: 300 mg'])
    ) as t(
      nafdac_number, name, manufacturer, active_ingredients_text, strength,
      atc_code, approval_date, expiry_date, pack_size, source_id,
      source_url, ingredients, strength_entries
    )
  loop
    v_product_id := 'drug-nafdac-' || md5(v_org_id::text || ':' || v_row.nafdac_number);

    insert into public.pv_products (id, organization_id, data)
    values (
      v_product_id,
      v_org_id,
      jsonb_build_object(
        'name', v_row.name,
        'activeIngredient', v_row.active_ingredients_text,
        'strength', v_row.strength,
        'doseUnit', v_row.strength,
        'route', 'Oral',
        'holder', 'Oxus Pharma Ltd',
        'ownBrand', false,
        'applicant', 'Oxus Pharma Ltd',
        'manufacturer', v_row.manufacturer,
        'manufacturerCountry', 'India',
        'productCategory', 'Drugs',
        'dosageForm', 'Tablet',
        'strengthEntries', to_jsonb(v_row.strength_entries),
        'ingredients', to_jsonb(v_row.ingredients),
        'nafdacRegistrationNumber', v_row.nafdac_number,
        'sourceReportedStatus', 'Active',
        'approvalDate', v_row.approval_date,
        'expiryDate', v_row.expiry_date,
        'packSize', v_row.pack_size,
        'atcCode', v_row.atc_code,
        'sourceUrl', v_row.source_url,
        'sourceRetrievalDate', '2026-12-16'
      )
    )
    on conflict (id) do update
    set data = excluded.data,
        organization_id = v_org_id,
        updated_at = now();

    v_profile_id := 'psp-nafdac-' || md5(v_org_id::text || ':' || v_row.nafdac_number);
    v_profile := jsonb_build_object(
      'productId', v_product_id,
      'productType', 'PHARMACEUTICAL',
      'brandNames', '[]'::jsonb,
      'registeredName', v_row.name,
      'genericName', v_row.active_ingredients_text,
      'inn', v_row.active_ingredients_text,
      'activeIngredients', to_jsonb(v_row.ingredients),
      'combinationIngredients', to_jsonb(v_row.ingredients),
      'saltForms', '[]'::jsonb,
      'synonyms', '[]'::jsonb,
      'previousNames', '[]'::jsonb,
      'manufacturer', v_row.manufacturer,
      'legalManufacturer', v_row.manufacturer,
      'marketingAuthorizationHolder', 'Oxus Pharma Ltd',
      'distributors', '[]'::jsonb,
      'dosageForm', 'Tablet',
      'strength', v_row.strength,
      'route', 'Oral',
      'formulation', 'Drugs',
      'deviceName', '',
      'deviceFamily', '',
      'deviceCategory', '',
      'deviceDescription', '',
      'modelNumbers', '[]'::jsonb,
      'catalogueNumbers', '[]'::jsonb,
      'referenceNumbers', '[]'::jsonb,
      'udidi', '[]'::jsonb,
      'basicUdiDi', '[]'::jsonb,
      'productCodes', '[]'::jsonb,
      'gmdnCodes', '[]'::jsonb,
      'emdnCodes', '[]'::jsonb,
      'deviceClassification', '',
      'regulatoryJurisdiction', 'Nigeria',
      'registrationNumbers', jsonb_build_array(v_row.nafdac_number),
      'missingInformation', '[]'::jsonb
    );

    insert into public.pv_product_search_profiles (
      id, organization_id, product_id, product_type, profile, version, status,
      missing_required_information, created_by
    )
    values (
      v_profile_id, v_org_id, v_product_id, 'PHARMACEUTICAL', v_profile, 1, 'ACTIVE',
      '{}'::text[], 'Oxus demo catalog conversion'
    )
    on conflict (id) do update
    set organization_id = v_org_id,
        product_id = v_product_id,
        profile = excluded.profile,
        status = 'ACTIVE',
        missing_required_information = '{}'::text[],
        updated_at = now();

    insert into public.pv_product_profile_versions (
      id, organization_id, product_id, profile_version, snapshot, reason, created_by
    )
    values (
      v_profile_id || '-v1',
      v_org_id,
      v_product_id,
      1,
      v_profile,
      'Oxus demo catalog conversion',
      'Oxus demo catalog conversion'
    )
    on conflict (organization_id, product_id, profile_version) do update
    set snapshot = excluded.snapshot,
        reason = excluded.reason,
        created_by = excluded.created_by;

    insert into public.pv_product_identifiers (
      id, organization_id, product_id, identifier_type, value, jurisdiction,
      source, verification_status, active, added_by, verified_by, verified_at
    )
    values (
      'pi-nafdac-' || md5(v_org_id::text || ':' || v_row.nafdac_number),
      v_org_id,
      v_product_id,
      'NAFDAC_REGISTRATION_NUMBER',
      v_row.nafdac_number,
      'Nigeria',
      v_row.source_url,
      'VERIFIED',
      true,
      'Oxus demo catalog conversion',
      'Oxus demo catalog conversion',
      now()
    )
    on conflict (organization_id, product_id, identifier_type, lower(value)) do update
    set jurisdiction = excluded.jurisdiction,
        source = excluded.source,
        verification_status = 'VERIFIED',
        active = true,
        verified_by = 'Oxus demo catalog conversion',
        verified_at = now(),
        updated_at = now();
  end loop;

  -- Keep existing workflow records consistent with the Oxus catalog. Only
  -- known synthetic product names are changed in the demo tenant.
  foreach v_table in array[
    'pv_cases','pv_notifications','pv_follow_ups','pv_audit_events',
    'pv_intake_conversations','pv_coding_suggestions','pv_coding_history',
    'pv_linelist_jobs','pv_linelist_issues','pv_psur_documents',
    'pv_psur_findings','pv_signals'
  ]
  loop
    if to_regclass(format('public.%I', v_table)) is not null
       and exists (
         select 1
         from information_schema.columns
         where table_schema = 'public'
           and table_name = v_table
           and column_name = 'data'
       ) then
      execute format(
        'update public.%I set data =
           replace(replace(replace(replace(replace(replace(replace(replace(replace(
             data::text,
             ''Artesunate / Amodiaquine 100 mg / 270 mg Tablets'',
             ''Artesunate 100 mg + Amodiaquine 270 mg Tablets''
           ),
             ''Artesunate / Amodiaquine'',
             ''Artesunate 100 mg + Amodiaquine 270 mg Tablets''
           ),
             ''Dolutegravir / Lamivudine / Tenofovir'',
             ''Dolutegravir/Lamivudine/Tenofovir Disoproxil Fumarate 50/300/300 mg Tablets''
           ),
             ''Rifampicin / Isoniazid / Pyrazinamide / Ethambutol'',
             ''Rifampicin 150 mg + Isoniazid 75 mg + Pyrazinamide 400 mg + Ethambutol 275 mg Tablets USP''
           ),
             ''Paracetamol (demo comparator)'',
             ''Abacavir 600 mg + Lamivudine 300 mg Tablets''
           ),
             ''Paracetamol'',
             ''Abacavir 600 mg + Lamivudine 300 mg Tablets''
           ),
             ''MedNova Pharma Demo (synthetic data only)'',
             ''Oxus Pharma Ltd''
           ),
             ''Demonstration portfolio (synthetic)'',
             ''Oxus Pharma Ltd''
           ),
             ''Enugu Consumer Health Ltd'',
             ''Oxus Pharma Ltd''
           )::jsonb
         where organization_id = $1',
        v_table
      ) using v_org_id;
    end if;
  end loop;
end $$;
