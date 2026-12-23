-- Conditional, idempotent Oxus Pharma Ltd. NAFDAC catalog import.
-- This migration deliberately does not create an organization or move another
-- organization's products. It runs only when an organization named
-- "Oxus Pharma Ltd" (or with the oxus-pharma-ltd slug) already exists.

do $$
declare
  v_org_id uuid;
  v_product_id text;
  v_profile_id text;
  v_profile jsonb;
  v_row record;
begin
  select id
  into v_org_id
  from public.organizations
  where name = 'Oxus Pharma Ltd'
     or slug = 'oxus-pharma-ltd'
  order by (name = 'Oxus Pharma Ltd') desc
  limit 1;

  if v_org_id is null then
    raise notice 'Oxus Pharma Ltd tenant not found; NAFDAC catalog import skipped';
    return;
  end if;

  -- Strong deduplication key: organization identity plus NAFDAC registration number.
  create unique index if not exists uq_pv_products_org_nafdac_registration
    on public.pv_products (
      organization_id,
      ((data ->> 'nafdacRegistrationNumber'))
    )
    where data ? 'nafdacRegistrationNumber';

  for v_row in
    select *
    from (
      values
        (
          'A4-100486',
          'Rifampicin 150 mg + Isoniazid 75 mg + Pyrazinamide 400 mg + Ethambutol 275 mg Tablets USP',
          'Drugs',
          'Prescription-only Medicine (POM)',
          '2023-07-27',
          '2028-07-26',
          '28 x 6''s, 28 x 24''s (in Alu/PVC blisters)',
          'Tablet',
          'Oral',
          'Oxalis Labs',
          'India',
          'J04AM0',
          '5375',
          'https://greenbook.nafdac.gov.ng/products/details/5375',
          array['Rifampicin','Isoniazid','Pyrazinamide','Ethambutol Hydrochloride'],
          array['Rifampicin: 150 mg','Isoniazid: 75 mg','Pyrazinamide: 400 mg','Ethambutol Hydrochloride: 275 mg'],
          'Rifampicin; Isoniazid; Pyrazinamide; Ethambutol'
        ),
        (
          'A4-100887',
          'Artesunate 100 mg + Amodiaquine 270 mg Tablets',
          'Drugs',
          'Prescription-only Medicine (POM)',
          '2024-06-27',
          '2029-06-26',
          '25 x 3''s & 25 x 6''s (in Alu/Alu blisters)',
          'Tablet',
          'Oral',
          'Macleods Pharmaceuticals Ltd.',
          'India',
          'P01BF01',
          '7803',
          'https://greenbook.nafdac.gov.ng/products/details/7803',
          array['Artesunate','Amodiaquine','Amodiaquine Hydrochloride'],
          array['Artesunate: 100 mg','Amodiaquine: 270 mg'],
          'Artesunate; Amodiaquine'
        ),
        (
          'A4-100885',
          'Artesunate 25 mg + Amodiaquine 67.5 mg Tablets',
          'Drugs',
          'Prescription-only Medicine (POM)',
          '2024-06-27',
          '2029-06-26',
          '25 x 3''s & 25 x 6''s (in Alu/Alu blisters)',
          'Tablet',
          'Oral',
          'Macleods Pharmaceuticals Ltd.',
          'India',
          'P01BF01',
          '7805',
          'https://greenbook.nafdac.gov.ng/products/details/7805',
          array['Artesunate','Amodiaquine','Amodiaquine Hydrochloride'],
          array['Artesunate: 25 mg','Amodiaquine: 67.5 mg'],
          'Artesunate; Amodiaquine'
        ),
        (
          'A4-100886',
          'Artesunate 50 mg + Amodiaquine 135 mg Tablets',
          'Drugs',
          'Prescription-only Medicine (POM)',
          '2024-06-27',
          '2029-06-26',
          '25 x 3''s & 25 x 6''s (in Alu/Alu blisters)',
          'Tablet',
          'Oral',
          'Macleods Pharmaceuticals Ltd.',
          'India',
          'P01BF01',
          '7806',
          'https://greenbook.nafdac.gov.ng/products/details/7806',
          array['Artesunate','Amodiaquine','Amodiaquine Hydrochloride'],
          array['Artesunate: 50 mg','Amodiaquine: 135 mg'],
          'Artesunate; Amodiaquine'
        ),
        (
          'A4-100884',
          'Dolutegravir 50 mg Tablets',
          'Drugs',
          'Prescription-only Medicine (POM)',
          '2024-06-27',
          '2029-06-26',
          '90''s; 180''s',
          'Tablet',
          'Oral',
          'Macleods Pharmaceuticals Ltd.',
          'India',
          'J05AJ03',
          '8057',
          'https://greenbook.nafdac.gov.ng/products/details/8057',
          array['Dolutegravir','Dolutegravir Sodium'],
          array['Dolutegravir: 50 mg'],
          'Dolutegravir'
        ),
        (
          'C4-1704',
          'Dolutegravir/Lamivudine/Tenofovir Disoproxil Fumarate 50/300/300 mg Tablets',
          'Drugs',
          'Prescription-only Medicine (POM)',
          '2024-10-31',
          '2029-10-30',
          '1 x 30''s; 1 x 90''s (in HDPE bottles)',
          'Tablet',
          'Oral',
          'Macleods Pharmaceuticals Ltd.',
          'India',
          'J05AR27',
          '8609',
          'https://greenbook.nafdac.gov.ng/products/details/8609',
          array['Dolutegravir','Dolutegravir Sodium','Lamivudine','Tenofovir Disoproxil Fumarate'],
          array['Dolutegravir: 50 mg','Lamivudine: 300 mg','Tenofovir Disoproxil Fumarate: 300 mg'],
          'Dolutegravir; Lamivudine; Tenofovir Disoproxil Fumarate'
        ),
        (
          'A4-101566',
          'Abacavir 600 mg + Lamivudine 300 mg Tablets',
          'Drugs',
          'Prescription-only Medicine (POM)',
          '2025-09-24',
          '2030-09-23',
          '1 x 30''s',
          'Tablet',
          'Oral',
          'Macleods Pharmaceuticals Ltd.',
          'India',
          'J05AR02',
          '12860',
          'https://greenbook.nafdac.gov.ng/products/details/12860',
          array['Abacavir','Abacavir Sulfate','Lamivudine'],
          array['Abacavir: 600 mg','Lamivudine: 300 mg'],
          'Abacavir; Lamivudine'
        )
    ) as t(
      nafdac_number, name, category, registration_status, approval_date,
      expiry_date, pack_size, dosage_form, route, manufacturer,
      manufacturer_country, atc_code, source_id, source_url,
      ingredients, strength_entries, active_ingredient_text
    )
  loop
    select id
    into v_product_id
    from public.pv_products
    where organization_id = v_org_id
      and data ->> 'nafdacRegistrationNumber' = v_row.nafdac_number
    limit 1;

    if v_product_id is null then
      v_product_id := 'drug-nafdac-' || replace(v_row.nafdac_number, '-', '-');
      if exists (select 1 from public.pv_products where id = v_product_id and organization_id <> v_org_id) then
        v_product_id := 'drug-nafdac-' || md5(v_org_id::text || ':' || v_row.nafdac_number);
      end if;

      insert into public.pv_products (id, organization_id, data)
      values (
        v_product_id,
        v_org_id,
        jsonb_build_object(
          'name', v_row.name,
          'activeIngredient', v_row.active_ingredient_text,
          'doseUnit', array_to_string(v_row.strength_entries, ' / '),
          'route', v_row.route,
          'holder', 'Oxus Pharma Ltd',
          'ownBrand', false,
          'applicant', 'Oxus Pharma Ltd',
          'manufacturer', v_row.manufacturer,
          'manufacturerCountry', v_row.manufacturer_country,
          'productCategory', v_row.category,
          'dosageForm', v_row.dosage_form,
          'strengthEntries', to_jsonb(v_row.strength_entries),
          'ingredients', to_jsonb(v_row.ingredients),
          'nafdacRegistrationNumber', v_row.nafdac_number,
          'registrationStatus', v_row.registration_status,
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
          updated_at = now()
      where public.pv_products.organization_id = v_org_id;
    else
      update public.pv_products
      set data = jsonb_build_object(
            'name', v_row.name,
            'activeIngredient', v_row.active_ingredient_text,
            'doseUnit', array_to_string(v_row.strength_entries, ' / '),
            'route', v_row.route,
            'holder', 'Oxus Pharma Ltd',
            'ownBrand', false,
            'applicant', 'Oxus Pharma Ltd',
            'manufacturer', v_row.manufacturer,
            'manufacturerCountry', v_row.manufacturer_country,
            'productCategory', v_row.category,
            'dosageForm', v_row.dosage_form,
            'strengthEntries', to_jsonb(v_row.strength_entries),
            'ingredients', to_jsonb(v_row.ingredients),
            'nafdacRegistrationNumber', v_row.nafdac_number,
            'registrationStatus', v_row.registration_status,
            'sourceReportedStatus', 'Active',
            'approvalDate', v_row.approval_date,
            'expiryDate', v_row.expiry_date,
            'packSize', v_row.pack_size,
            'atcCode', v_row.atc_code,
            'sourceUrl', v_row.source_url,
            'sourceRetrievalDate', '2026-12-16'
          ),
          updated_at = now()
      where id = v_product_id
        and organization_id = v_org_id;
    end if;

    v_profile_id := 'psp-nafdac-' || md5(v_org_id::text || ':' || v_row.nafdac_number);
    v_profile := jsonb_build_object(
      'productId', v_product_id,
      'productType', 'PHARMACEUTICAL',
      'brandNames', '[]'::jsonb,
      'registeredName', v_row.name,
      'genericName', v_row.active_ingredient_text,
      'inn', v_row.active_ingredient_text,
      'activeIngredients', to_jsonb(v_row.ingredients),
      'combinationIngredients', to_jsonb(v_row.ingredients),
      'saltForms', '[]'::jsonb,
      'synonyms', '[]'::jsonb,
      'previousNames', '[]'::jsonb,
      'manufacturer', v_row.manufacturer,
      'legalManufacturer', v_row.manufacturer,
      'marketingAuthorizationHolder', 'Oxus Pharma Ltd',
      'distributors', '[]'::jsonb,
      'dosageForm', v_row.dosage_form,
      'strength', array_to_string(v_row.strength_entries, '; '),
      'route', v_row.route,
      'formulation', v_row.category,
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
      '{}'::text[], 'NAFDAC catalog import'
    )
    on conflict (id) do update
    set profile = excluded.profile,
        product_type = 'PHARMACEUTICAL',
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
      'Verified NAFDAC catalog import',
      'NAFDAC catalog import'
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
      'NAFDAC catalog import',
      'NAFDAC catalog import',
      now()
    )
    on conflict (organization_id, product_id, identifier_type, lower(value)) do update
    set jurisdiction = excluded.jurisdiction,
        source = excluded.source,
        verification_status = 'VERIFIED',
        active = true,
        verified_by = 'NAFDAC catalog import',
        verified_at = now(),
        updated_at = now();
  end loop;
end $$;
