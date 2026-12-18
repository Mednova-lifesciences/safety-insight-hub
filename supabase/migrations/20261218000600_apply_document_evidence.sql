-- Atomic, manager-approved application of document evidence to product records.
create table public.pv_document_field_targets (key text primary key, definition jsonb not null);
alter table public.pv_document_field_targets enable row level security;
create policy document_targets_read on public.pv_document_field_targets for select to authenticated using (true);
grant select on public.pv_document_field_targets to authenticated;
insert into public.pv_document_field_targets(key, definition)
select value->>'key', value from jsonb_array_elements($registry$[{"key":"catalog.ownBrand","label":"Own-brand product","domain":"catalog","path":["ownBrand"],"valueType":"boolean","aliases":[],"scope":"PRODUCT","description":"Only propose when the document explicitly identifies this organization as the authorisation holder."},{"key":"catalog.name","label":"Product name","domain":"catalog","path":["name"],"valueType":"string","aliases":["product_name"],"scope":"PRODUCT","description":""},{"key":"catalog.activeIngredient","label":"Active ingredient","domain":"catalog","path":["activeIngredient"],"valueType":"string","aliases":["generic_name"],"scope":"PRODUCT","description":""},{"key":"catalog.strength","label":"Strength","domain":"catalog","path":["strength"],"valueType":"string","aliases":["strength","dosage_strength"],"scope":"PRODUCT","description":""},{"key":"catalog.doseUnit","label":"Dose unit","domain":"catalog","path":["doseUnit"],"valueType":"string","aliases":["dose_unit"],"scope":"PRODUCT","description":""},{"key":"catalog.route","label":"Route","domain":"catalog","path":["route"],"valueType":"string","aliases":["route","route_of_administration"],"scope":"PRODUCT","description":""},{"key":"catalog.holder","label":"Marketing authorisation holder","domain":"catalog","path":["holder"],"valueType":"string","aliases":["marketing_authorisation_holder","document_identifiers.marketing_authorisation_holder"],"scope":"PRODUCT","description":""},{"key":"catalog.packSize","label":"Pack size","domain":"catalog","path":["packSize"],"valueType":"string","aliases":["approved_pack_sizes"],"scope":"PRODUCT","description":""},{"key":"catalog.dosageForm","label":"Dosage form","domain":"catalog","path":["dosageForm"],"valueType":"string","aliases":["dosage_form_strength"],"scope":"PRODUCT","description":""},{"key":"catalog.manufacturer","label":"Manufacturer","domain":"catalog","path":["manufacturer"],"valueType":"string","aliases":["manufacturer"],"scope":"PRODUCT","description":""},{"key":"catalog.nafdacRegistrationNumber","label":"NAFDAC registration number","domain":"catalog","path":["nafdacRegistrationNumber"],"valueType":"string","aliases":["registration_identifier","nafdac_registration_number","document_identifiers.nafdac_registration_number"],"scope":"PRODUCT","description":""},{"key":"catalog.approvalDate","label":"Nigerian approval date","domain":"catalog","path":["approvalDate"],"valueType":"date","aliases":["document_identifiers.date_of_first_authorisation"],"scope":"PRODUCT","description":"Only an explicitly stated first authorisation date in Nigeria. Certificate issue or renewal dates alone do not establish first authorisation."},{"key":"catalog.expiryDate","label":"Registration expiry date","domain":"catalog","path":["expiryDate"],"valueType":"date","aliases":["certificate_expiry_date"],"scope":"PRODUCT","description":"Existing values must be reviewed before replacement. Certificate expiry is not a PSUR data lock point."},{"key":"profile.productType","label":"Product type","domain":"profile","path":["productType"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.brandNames","label":"Brand names","domain":"profile","path":["brandNames"],"valueType":"array","aliases":["brand_name"],"scope":"PRODUCT","description":""},{"key":"profile.registeredName","label":"Registered name","domain":"profile","path":["registeredName"],"valueType":"string","aliases":["product_name"],"scope":"PRODUCT","description":""},{"key":"profile.genericName","label":"Generic name","domain":"profile","path":["genericName"],"valueType":"string","aliases":["generic_name"],"scope":"PRODUCT","description":""},{"key":"profile.inn","label":"Inn","domain":"profile","path":["inn"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.activeIngredients","label":"Active ingredients","domain":"profile","path":["activeIngredients"],"valueType":"array","aliases":["active_ingredients"],"scope":"PRODUCT","description":""},{"key":"profile.combinationIngredients","label":"Combination ingredients","domain":"profile","path":["combinationIngredients"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.saltForms","label":"Salt forms","domain":"profile","path":["saltForms"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.synonyms","label":"Synonyms","domain":"profile","path":["synonyms"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.previousNames","label":"Previous names","domain":"profile","path":["previousNames"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.manufacturer","label":"Manufacturer","domain":"profile","path":["manufacturer"],"valueType":"string","aliases":["manufacturer"],"scope":"PRODUCT","description":""},{"key":"profile.legalManufacturer","label":"Legal manufacturer","domain":"profile","path":["legalManufacturer"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.marketingAuthorizationHolder","label":"Marketing authorization holder","domain":"profile","path":["marketingAuthorizationHolder"],"valueType":"string","aliases":["document_identifiers.marketing_authorisation_holder"],"scope":"PRODUCT","description":""},{"key":"profile.distributors","label":"Distributors","domain":"profile","path":["distributors"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.dosageForm","label":"Dosage form","domain":"profile","path":["dosageForm"],"valueType":"string","aliases":["dosage_form_strength"],"scope":"PRODUCT","description":""},{"key":"profile.strength","label":"Strength","domain":"profile","path":["strength"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.route","label":"Route","domain":"profile","path":["route"],"valueType":"string","aliases":["route","route_of_administration"],"scope":"PRODUCT","description":""},{"key":"profile.formulation","label":"Formulation","domain":"profile","path":["formulation"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.deviceName","label":"Device name","domain":"profile","path":["deviceName"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.deviceFamily","label":"Device family","domain":"profile","path":["deviceFamily"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.deviceCategory","label":"Device category","domain":"profile","path":["deviceCategory"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.deviceDescription","label":"Device description","domain":"profile","path":["deviceDescription"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.modelNumbers","label":"Model numbers","domain":"profile","path":["modelNumbers"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.catalogueNumbers","label":"Catalogue numbers","domain":"profile","path":["catalogueNumbers"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.referenceNumbers","label":"Reference numbers","domain":"profile","path":["referenceNumbers"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.udidi","label":"Udidi","domain":"profile","path":["udidi"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.basicUdiDi","label":"Basic udi di","domain":"profile","path":["basicUdiDi"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.productCodes","label":"Product codes","domain":"profile","path":["productCodes"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.gmdnCodes","label":"Gmdn codes","domain":"profile","path":["gmdnCodes"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.emdnCodes","label":"Emdn codes","domain":"profile","path":["emdnCodes"],"valueType":"array","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.deviceClassification","label":"Device classification","domain":"profile","path":["deviceClassification"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.regulatoryJurisdiction","label":"Regulatory jurisdiction","domain":"profile","path":["regulatoryJurisdiction"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":""},{"key":"profile.registrationNumbers","label":"Registration numbers","domain":"profile","path":["registrationNumbers"],"valueType":"array","aliases":["registration_identifier","document_identifiers.nafdac_registration_number"],"scope":"PRODUCT","description":""},{"key":"psur.ibd","label":"International birth date","domain":"psur","path":["ibd"],"valueType":"date","aliases":["international_birth_date","ibd"],"scope":"PRODUCT","description":"Only an explicitly identified worldwide first authorisation date. Never substitute Nigerian authorisation or certificate issue dates; NIL means unavailable."},{"key":"psur.ibdUnavailableReason","label":"Why IBD is unavailable","domain":"psur","path":["ibdUnavailableReason"],"valueType":"string","aliases":["ibd_unavailable_reason"],"scope":"PRODUCT","description":"Use an explicit NIL/unavailable source statement."},{"key":"psur.intervalMonths","label":"Reporting interval in months","domain":"psur","path":["intervalMonths"],"valueType":"integer","aliases":["reporting_interval_months"],"scope":"PRODUCT","description":"Only 6, 12, 36 or 60. A past report duration is an initial-period proposal for manager approval, not proof of an ongoing regulatory schedule."},{"key":"psur.lastDlp","label":"Last submitted PSUR data lock point","domain":"psur","path":["lastDlp"],"valueType":"date","aliases":["last_submitted_psur_dlp"],"scope":"PRODUCT","description":"Only if source explicitly confirms the previous PSUR was submitted. A prepared draft report end date alone is insufficient."},{"key":"psur.lastSubmittedOn","label":"Last PSUR submission date","domain":"psur","path":["lastSubmittedOn"],"valueType":"date","aliases":["last_psur_submission_date"],"scope":"PRODUCT","description":"Only explicit submission evidence."},{"key":"psur.manualPeriod.startDate","label":"Initial reporting period start","domain":"psur","path":["manualPeriod","startDate"],"valueType":"date","aliases":["initial_reporting_period_start"],"scope":"PRODUCT","description":"Only explicitly stated initial report period when no IBD or submitted prior PSUR exists."},{"key":"psur.manualPeriod.dlp","label":"Initial reporting period data lock point","domain":"psur","path":["manualPeriod","dlp"],"valueType":"date","aliases":["initial_reporting_period_end"],"scope":"PRODUCT","description":"Use explicitly stated initial report end date; do not invent a future date."},{"key":"psur.manualPeriod.rationale","label":"Initial reporting period rationale","domain":"psur","path":["manualPeriod","rationale"],"valueType":"string","aliases":["initial_reporting_period_rationale"],"scope":"PRODUCT","description":"Explain the source and unavailability of IBD/previous submitted PSUR."},{"key":"draft.mahName","label":"Marketing authorisation holder","domain":"draft","path":["mahName"],"valueType":"string","aliases":["document_identifiers.marketing_authorisation_holder"],"scope":"PRODUCT","description":"Legal name of the holder as on the NAFDAC certificate."},{"key":"draft.mahAddress","label":"Holder address","domain":"draft","path":["mahAddress"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"Registered address of the holder in Nigeria."},{"key":"draft.activeSubstance","label":"Active substance","domain":"draft","path":["activeSubstance"],"valueType":"string","aliases":["generic_name"],"scope":"PRODUCT","description":"INN of the active substance. One PSUR per active substance."},{"key":"draft.atcCode","label":"ATC code","domain":"draft","path":["atcCode"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"Anatomical Therapeutic Chemical classification code for the product."},{"key":"draft.authorisationProcedure","label":"Marketing authorisation procedure","domain":"draft","path":["authorisationProcedure"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"The applicable authorisation procedure for the product."},{"key":"draft.identifiedRisksAllStart","label":"Important identified risks \u2014 all indications, interval start","domain":"draft","path":["identifiedRisksAllStart"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"List the important identified risks applicable to all indications at the beginning of the reporting interval."},{"key":"draft.identifiedRisksSpecificStart","label":"Important identified risks \u2014 specific indications/populations, interval start","domain":"draft","path":["identifiedRisksSpecificStart"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"List important identified risks limited to specific indications or populations at the beginning of the interval."},{"key":"draft.potentialRisksAllStart","label":"Important potential risks \u2014 all indications, interval start","domain":"draft","path":["potentialRisksAllStart"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"List important potential risks applicable to all indications at the beginning of the reporting interval."},{"key":"draft.potentialRisksSpecificStart","label":"Important potential risks \u2014 specific populations, interval start","domain":"draft","path":["potentialRisksSpecificStart"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"List important potential risks limited to specific populations at the beginning of the interval."},{"key":"draft.missingInformationAllStart","label":"Missing information \u2014 all indications, interval start","domain":"draft","path":["missingInformationAllStart"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Describe missing information relevant to all indications at the beginning of the reporting interval."},{"key":"draft.identifiedRisksAllEnd","label":"Important identified risks \u2014 all indications, interval end","domain":"draft","path":["identifiedRisksAllEnd"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"List the important identified risks applicable to all indications at the end of the reporting interval."},{"key":"draft.identifiedRisksSpecificEnd","label":"Important identified risks \u2014 specific indications/populations, interval end","domain":"draft","path":["identifiedRisksSpecificEnd"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"List important identified risks limited to specific indications or populations at the end of the interval."},{"key":"draft.potentialRisksAllEnd","label":"Important potential risks \u2014 all indications, interval end","domain":"draft","path":["potentialRisksAllEnd"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"List important potential risks applicable to all indications at the end of the reporting interval."},{"key":"draft.potentialRisksSpecificEnd","label":"Important potential risks \u2014 specific populations, interval end","domain":"draft","path":["potentialRisksSpecificEnd"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"List important potential risks limited to specific populations at the end of the interval."},{"key":"draft.missingInformationAllEnd","label":"Missing information \u2014 all indications, interval end","domain":"draft","path":["missingInformationAllEnd"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Describe missing information relevant to all indications at the end of the reporting interval."},{"key":"draft.strengthsAndForms","label":"Strengths and dosage forms","domain":"draft","path":["strengthsAndForms"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"Every registered strength and dosage form covered, exactly as on the NAFDAC certificate."},{"key":"draft.nafdacRegNo","label":"NAFDAC registration number(s)","domain":"draft","path":["nafdacRegNo"],"valueType":"string","aliases":["registration_identifier","document_identifiers.nafdac_registration_number"],"scope":"PRODUCT","description":"As on the certificate(s)."},{"key":"draft.renewalNo","label":"Renewal / application number","domain":"draft","path":["renewalNo"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"If this PSUR supports a renewal or application."},{"key":"draft.firstNigerianRegistration","label":"Date of first NAFDAC registration","domain":"draft","path":["firstNigerianRegistration"],"valueType":"date","aliases":["document_identifiers.date_of_first_authorisation"],"scope":"PRODUCT","description":"YYYY-MM-DD. The interval is calculated from the IBD, not this date."},{"key":"draft.indications","label":"Approved indication(s)","domain":"draft","path":["indications"],"valueType":"string","aliases":["approved_indications","therapeutic_indications"],"scope":"PRODUCT","description":"As in the Nigerian SmPC."},{"key":"draft.qppvName","label":"QPPV name","domain":"draft","path":["qppvName"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"Nigerian QPPV, as on NAFDAC's record."},{"key":"draft.qppvPhone","label":"QPPV telephone","domain":"draft","path":["qppvPhone"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"As on NAFDAC's record."},{"key":"draft.qppvEmail","label":"QPPV e-mail","domain":"draft","path":["qppvEmail"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"As on NAFDAC's record."},{"key":"draft.deputyQppvName","label":"Deputy QPPV name","domain":"draft","path":["deputyQppvName"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"As on NAFDAC's record."},{"key":"draft.deputyQppvPhone","label":"Deputy QPPV telephone","domain":"draft","path":["deputyQppvPhone"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"As on NAFDAC's record."},{"key":"draft.deputyQppvEmail","label":"Deputy QPPV e-mail","domain":"draft","path":["deputyQppvEmail"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"As on NAFDAC's record."},{"key":"draft.worldwideStatus","label":"Worldwide marketing approval status","domain":"draft","path":["worldwideStatus"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"Countries where the product is approved or marketed, with dates; or state that it is marketed in Nigeria only."},{"key":"draft.safetyActions","label":"Actions taken for safety reasons in the interval","domain":"draft","path":["safetyActions"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Any action by the holder or any regulator for safety reasons (suspension, withdrawal, variation, restriction, recall), or state that there were none."},{"key":"draft.rsiTypeVersion","label":"Reference safety information: type, version and date","domain":"draft","path":["rsiTypeVersion"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"e.g. SmPC version 3.0, 14 January 2026 \u2014 the version in force at the start of the interval."},{"key":"draft.rsiChanges","label":"Changes to the reference safety information","domain":"draft","path":["rsiChanges"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Safety-related changes made during the interval and why, or state that there were none."},{"key":"draft.exposureNigeriaInterval","label":"Nigerian exposure in the interval","domain":"draft","path":["exposureNigeriaInterval"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Units sold / dispensed in Nigeria in the interval and the patient estimate derived from them. NAFDAC requires the Nigerian figure; global does not substitute."},{"key":"draft.exposureNigeriaCumulative","label":"Nigerian exposure, cumulative","domain":"draft","path":["exposureNigeriaCumulative"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Since first marketing in Nigeria."},{"key":"draft.exposureMethod","label":"How exposure was estimated","domain":"draft","path":["exposureMethod"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"e.g. units sold \u00f7 units per course; DDD assumption; data source (sales system)."},{"key":"draft.exposureGlobal","label":"Global exposure (if marketed elsewhere)","domain":"draft","path":["exposureGlobal"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Leave empty if marketed in Nigeria only."},{"key":"draft.clinicalTrialExposure","label":"Cumulative subject exposure in clinical trials","domain":"draft","path":["clinicalTrialExposure"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Provide cumulative subject exposure for relevant clinical trials, or state NIL when there was no applicable trial exposure."},{"key":"draft.tabulationComment","label":"Comment on the tabulations","domain":"draft","path":["tabulationComment"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Anything notable in the interval and cumulative tabulations."},{"key":"draft.clinicalTrials","label":"Clinical trial findings","domain":"draft","path":["clinicalTrials"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Significant safety findings from holder-sponsored trials in the interval."},{"key":"draft.nonInterventional","label":"Non-interventional study findings","domain":"draft","path":["nonInterventional"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Safety findings from non-interventional studies (e.g. PASS, registries)."},{"key":"draft.otherSources","label":"Information from other clinical trials and sources","domain":"draft","path":["otherSources"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"e.g. investigator-sponsored studies, patient support programmes."},{"key":"draft.nonClinical","label":"Non-clinical data","domain":"draft","path":["nonClinical"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"New safety findings from non-clinical studies."},{"key":"draft.literatureSummary","label":"Literature \u2014 summary and product-specific assessment","domain":"draft","path":["literatureSummary"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Summarise relevant publications in your own words and end with a paragraph assessing their relevance to this product (screening item 13)."},{"key":"draft.literatureStrategy","label":"Literature search strategy","domain":"draft","path":["literatureStrategy"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Databases, search terms, date limits, search dates and screening approach (Appendix VI)."},{"key":"draft.references","label":"References","domain":"draft","path":["references"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Complete references cited in the report, in the order cited. Do not list sources that were not reviewed."},{"key":"draft.otherPeriodicReports","label":"Other periodic reports","domain":"draft","path":["otherPeriodicReports"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Other periodic reports issued in the interval (e.g. by a licensing partner)."},{"key":"draft.lackOfEfficacy","label":"Lack of efficacy in controlled trials","domain":"draft","path":["lackOfEfficacy"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Data from controlled trials indicating lack of efficacy."},{"key":"draft.lateBreakingComment","label":"Assessment of late-breaking information","domain":"draft","path":["lateBreakingComment"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Your assessment of anything received after the DLP that changes the picture."},{"key":"draft.signalEvaluation","label":"Signal and risk evaluation","domain":"draft","path":["signalEvaluation"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Your evaluation of each signal closed in the interval and of new information on known risks; characterise important risks."},{"key":"draft.riskMinimisation","label":"Effectiveness of risk minimisation","domain":"draft","path":["riskMinimisation"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"If risk-minimisation measures exist, how effective they were; otherwise say none are in place."},{"key":"draft.benefitEvaluation","label":"Benefit evaluation","domain":"draft","path":["benefitEvaluation"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Baseline efficacy/effectiveness for the approved indications and any new information in the interval."},{"key":"draft.integratedBenefitRisk","label":"Integrated benefit-risk analysis","domain":"draft","path":["integratedBenefitRisk"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Weigh the benefits against the risks for the approved indications, drawing on the whole report (screening item 14)."},{"key":"draft.conclusionsActions","label":"Conclusions and actions","domain":"draft","path":["conclusionsActions"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"State whether the benefit-risk balance remains favourable, then new risks and any actions proposed (e.g. SmPC update)."},{"key":"draft.previousQueries","label":"Response to previous NAFDAC queries and commitments","domain":"draft","path":["previousQueries"],"valueType":"string","aliases":[],"scope":"PERIOD","description":"Each query or commitment from the last NAFDAC assessment and how it is addressed; or state this is the first submission."},{"key":"draft.rmpVersion","label":"RMP version","domain":"draft","path":["rmpVersion"],"valueType":"string","aliases":[],"scope":"PRODUCT","description":"If the product has a risk management plan, its version and date."}]$registry$::jsonb);

create table public.pv_product_document_field_proposals (
 id text primary key,
 organization_id uuid not null references public.organizations(id),
 product_id text not null,
 extraction_id text not null references public.pv_product_document_extractions(id),
 document_id text not null references public.pv_product_documents(id),
 document_version_id text not null references public.pv_product_document_versions(id),
 target_key text not null references public.pv_document_field_targets(key),
 source_field text not null,
 proposed_value jsonb not null,
 source_quote text,
 source_reference text,
 page_number integer,
 period_start date,
 period_end date,
 review_status text not null default 'PENDING' check (review_status in ('PENDING','APPLIED','REJECTED')),
 applied_value jsonb,
 reviewer_id uuid,
 reviewed_at timestamptz,
 reason text,
 created_at timestamptz not null default now(),
 unique(organization_id,document_version_id,target_key),
 foreign key (product_id,organization_id) references public.pv_products(id,organization_id)
);
alter table public.pv_product_document_field_proposals enable row level security;
create policy document_proposals_read on public.pv_product_document_field_proposals for select to authenticated
 using (organization_id=public.current_org_id());
grant select on public.pv_product_document_field_proposals to authenticated;

create function public.document_schedule_ready(p_data jsonb) returns boolean language sql immutable as $$
 select coalesce((p_data#>>'{psur,intervalMonths}')::int in (6,12,36,60) and
 (nullif(p_data#>>'{psur,ibd}','') is not null or nullif(p_data#>>'{psur,lastDlp}','') is not null or
 (nullif(p_data#>>'{psur,ibdUnavailableReason}','') is not null and
 nullif(p_data#>>'{psur,manualPeriod,startDate}','') is not null and
 nullif(p_data#>>'{psur,manualPeriod,dlp}','') is not null and
 nullif(p_data#>>'{psur,manualPeriod,rationale}','') is not null)),false)
$$;

create function public.document_profile_missing(p_profile jsonb) returns text[] language sql immutable as $$
 select array_remove(array[
 case when p_profile->>'productType'='MEDICAL_DEVICE' and nullif(p_profile->>'deviceName','') is null then 'Registered device name' end,
 case when p_profile->>'productType'<>'MEDICAL_DEVICE' and nullif(p_profile->>'registeredName','') is null then 'Registered product name' end,
 case when p_profile->>'productType'<>'MEDICAL_DEVICE' and jsonb_array_length(coalesce(p_profile->'activeIngredients','[]'))=0 and nullif(p_profile->>'inn','') is null then 'INN or active ingredient' end,
 case when nullif(p_profile->>'manufacturer','') is null then 'Manufacturer' end,
 case when p_profile->>'productType'<>'MEDICAL_DEVICE' and nullif(p_profile->>'dosageForm','') is null then 'Dosage form' end,
 case when p_profile->>'productType'='MEDICAL_DEVICE' and jsonb_array_length(coalesce(p_profile->'modelNumbers','[]'))=0 and jsonb_array_length(coalesce(p_profile->'catalogueNumbers','[]'))=0 and jsonb_array_length(coalesce(p_profile->'udidi','[]'))=0 then 'Model, catalogue or UDI identifier' end
 ],null)
$$;

create function public.apply_product_document_proposal(
 p_proposal_id text, p_action text, p_expected_current_value jsonb,
 p_edited_value jsonb default null, p_reason text default null,
 p_period_start date default null, p_period_end date default null
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 org uuid; actor text; role_name text; proposal public.pv_product_document_field_proposals;
 target jsonb; domain_name text; target_path text[]; dtype text; current_value jsonb;
 chosen jsonb; product public.pv_products; profile_row public.pv_product_search_profiles;
 before_data jsonb; next_data jsonb; next_profile jsonb; profile_id text; profile_version int; profile_missing text[];
 review_action text; audit_id text; evidence jsonb; ready boolean;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 org:=public.current_org_id();
 select role,coalesce(full_name,email,auth.uid()::text) into role_name,actor from public.profiles where id=auth.uid() and organization_id=org;
 if role_name is distinct from 'PV_MANAGER' then raise exception 'Only a PV Manager can apply document evidence'; end if;
 if p_action is null or p_action not in ('APPROVED','EDITED','REJECTED') then raise exception 'Invalid review action'; end if;
 select * into proposal from public.pv_product_document_field_proposals where id=p_proposal_id and organization_id=org for update;
 if not found then raise exception 'Document proposal not found in this organization'; end if;
 if not exists(select 1 from public.pv_product_documents d where d.id=proposal.document_id and d.organization_id=org
 and d.current_version_id=proposal.document_version_id and d.product_id=proposal.product_id) then
 raise exception 'The source document has a newer version; refresh and review its current evidence'; end if;
 select definition into target from public.pv_document_field_targets where key=proposal.target_key;
 domain_name:=target->>'domain'; dtype:=target->>'valueType';
 select array_agg(value) into target_path from jsonb_array_elements_text(target->'path');
 select * into product from public.pv_products where id=proposal.product_id and organization_id=org for update;
 before_data:=coalesce(product.data,'{}'); next_data:=before_data;
 select * into profile_row from public.pv_product_search_profiles where product_id=product.id and organization_id=org and status='ACTIVE' order by version desc limit 1 for update;
 if domain_name='catalog' then current_value:=before_data#>target_path;
 elsif domain_name='profile' then current_value:=profile_row.profile#>target_path;
 elsif domain_name='psur' then current_value:=before_data#>(array['psur']||target_path);
 elsif domain_name='draft' then current_value:=before_data#>(array['documentDraftInputs',target_path[1],'value']);
 else raise exception 'Unsupported application destination'; end if;
 if proposal.review_status='APPLIED' then
  return jsonb_build_object('status','ALREADY_APPLIED','targetKey',proposal.target_key,'value',current_value);
 end if;
 if proposal.review_status='REJECTED' and p_action<>'REJECTED' then raise exception 'Rejected proposal must be regenerated before applying'; end if;
 if p_action<>'REJECTED' then
  if coalesce(current_value,'null'::jsonb) is distinct from coalesce(p_expected_current_value,'null'::jsonb) then
   raise exception 'The current value changed after this preview. Refresh and review again'; end if;
  chosen:=case when p_action='EDITED' then p_edited_value else proposal.proposed_value end;
  if chosen is null or chosen='null'::jsonb or chosen='""'::jsonb or chosen='[]'::jsonb then raise exception 'An empty value cannot be applied'; end if;
  if p_action='EDITED' and nullif(trim(p_reason),'') is null then raise exception 'Explain why the extracted value was edited'; end if;
  if current_value is not null and current_value not in ('null'::jsonb,'""'::jsonb,'[]'::jsonb) and current_value<>chosen and nullif(trim(p_reason),'') is null then
   raise exception 'A reason is required before replacing an existing value'; end if;
  if dtype in ('string','date') and jsonb_typeof(chosen)<>'string' then raise exception 'Expected a text value'; end if;
  if dtype='array' and (jsonb_typeof(chosen)<>'array' or exists(select 1 from jsonb_array_elements(chosen) x where jsonb_typeof(x)<>'string')) then raise exception 'Expected a list of text values'; end if;
  if dtype='boolean' and jsonb_typeof(chosen)<>'boolean' then raise exception 'Expected true or false'; end if;
  if dtype='date' then
   if (chosen#>>'{}') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Use an ISO date YYYY-MM-DD'; end if;
   perform (chosen#>>'{}')::date;
  end if;
  if dtype='integer' and (jsonb_typeof(chosen)<>'number' or (chosen#>>'{}')::numeric<>trunc((chosen#>>'{}')::numeric)) then raise exception 'Expected a whole number'; end if;
  if proposal.target_key='psur.intervalMonths' and (chosen#>>'{}')::int not in (6,12,36,60) then raise exception 'Supported intervals are 6, 12, 36 or 60 months'; end if;
  if proposal.target_key in ('psur.ibd','psur.lastDlp','psur.lastSubmittedOn') and (chosen#>>'{}')::date>current_date then raise exception 'Historic PSUR dates cannot be in the future'; end if;
  if target->>'scope'='PERIOD' and domain_name='draft' then
   p_period_start:=coalesce(p_period_start,proposal.period_start); p_period_end:=coalesce(p_period_end,proposal.period_end);
   if p_period_start is null or p_period_end is null or p_period_start>p_period_end then raise exception 'Confirm the reporting period for this evidence'; end if;
   if proposal.period_start is not null and (p_period_start<>proposal.period_start or p_period_end<>proposal.period_end) then
    raise exception 'Evidence from another reporting period cannot be applied to this period'; end if;
  end if;
  evidence:=jsonb_build_object('proposalId',proposal.id,'documentId',proposal.document_id,'documentVersionId',proposal.document_version_id,
    'extractionId',proposal.extraction_id,'sourceField',proposal.source_field,'sourceQuote',proposal.source_quote,'pageNumber',proposal.page_number,
    'sourceReference',proposal.source_reference,'reviewerId',auth.uid(),'approvedAt',now());
  if domain_name='catalog' then next_data:=jsonb_set(next_data,target_path,chosen,true);
  elsif domain_name='profile' then
   next_profile:=coalesce(profile_row.profile,(select coalesce(jsonb_object_agg(definition#>>'{path,0}',case when definition->>'valueType'='array' then '[]'::jsonb else '""'::jsonb end),'{}'::jsonb) from public.pv_document_field_targets where definition->>'domain'='profile'));
   next_profile:=jsonb_set(next_profile,target_path,chosen,true)||jsonb_build_object('productId',product.id);
   if next_profile->>'productType' not in ('PHARMACEUTICAL','MEDICAL_DEVICE') or next_profile->>'productType' is null then next_profile:=next_profile||'{"productType":"PHARMACEUTICAL"}'::jsonb; end if;
   profile_missing:=public.document_profile_missing(next_profile);
   next_profile:=next_profile||jsonb_build_object('missingInformation',to_jsonb(profile_missing));
   profile_id:=coalesce(profile_row.id,'psp-'||gen_random_uuid()::text); profile_version:=coalesce(profile_row.version,0)+1;
   if profile_row.id is null then
    insert into public.pv_product_search_profiles(id,organization_id,product_id,product_type,profile,version,created_by,missing_required_information)
      values(profile_id,org,product.id,next_profile->>'productType',next_profile,profile_version,actor,profile_missing);
   else update public.pv_product_search_profiles set profile=next_profile,version=profile_version,product_type=next_profile->>'productType',missing_required_information=profile_missing,updated_at=now() where id=profile_id; end if;
   insert into public.pv_product_profile_versions(id,organization_id,product_id,profile_version,snapshot,reason,created_by)
    values('pspv-'||gen_random_uuid()::text,org,product.id,profile_version,next_profile,coalesce(p_reason,'Approved document evidence'),actor);
   insert into public.pv_product_profile_field_audit(id,organization_id,product_id,profile_version,field_name,action,previous_value,new_value,actor)
    values('psfa-'||gen_random_uuid()::text,org,product.id,profile_version,target_path[1],'UPDATED',current_value,chosen,actor);
  elsif domain_name='psur' then
   next_data:=jsonb_set(next_data,'{psur}',coalesce(next_data->'psur','{}'::jsonb),true);
   if cardinality(target_path)>1 then next_data:=jsonb_set(next_data,'{psur,manualPeriod}',coalesce(next_data#>'{psur,manualPeriod}','{}'::jsonb),true); end if;
   next_data:=jsonb_set(next_data,array['psur']||target_path,chosen,true);
   if next_data#>>'{psur,manualPeriod,startDate}' is not null and next_data#>>'{psur,manualPeriod,dlp}' is not null and
    (next_data#>>'{psur,manualPeriod,startDate}')::date >= (next_data#>>'{psur,manualPeriod,dlp}')::date then raise exception 'The reporting period end must follow its start'; end if;
  elsif domain_name='draft' then
   next_data:=jsonb_set(next_data,'{documentDraftInputs}',coalesce(next_data->'documentDraftInputs','{}'::jsonb),true);
   next_data:=jsonb_set(next_data,array['documentDraftInputs',target_path[1]],evidence||jsonb_build_object('value',chosen,'scope',target->>'scope','periodStart',p_period_start,'periodEnd',p_period_end),true);
  end if;
  next_data:=jsonb_set(next_data,'{documentFieldSources}',coalesce(next_data->'documentFieldSources','{}'::jsonb)||jsonb_build_object(proposal.target_key,evidence),true);
  update public.pv_products set data=next_data,updated_at=now() where id=product.id and organization_id=org;
  ready:=public.document_schedule_ready(next_data);
  if domain_name='psur' and ready then
   if nullif(next_data#>>'{psur,ibd}','') is null and nullif(next_data#>>'{psur,lastDlp}','') is null and
    (next_data#>>'{psur,manualPeriod,startDate}')::date - 1 <> ((next_data#>>'{psur,manualPeriod,dlp}')::date - make_interval(months=>(next_data#>>'{psur,intervalMonths}')::int))::date then
     raise exception 'The initial reporting period must match the selected interval';
   end if;
   perform public.sync_pv_psur_schedule(product.id);
  end if;
 end if;
 update public.pv_product_document_field_proposals set review_status=case when p_action='REJECTED' then 'REJECTED' else 'APPLIED' end,
  applied_value=chosen,reviewer_id=auth.uid(),reviewed_at=now(),reason=nullif(trim(p_reason),'') where id=proposal.id;
 audit_id:='ae-'||gen_random_uuid()::text;
 insert into public.pv_audit_events(id,organization_id,occurred_at,data) values(audit_id,org,now(),jsonb_build_object(
  'id',audit_id,'timestamp',now(),'user',actor,'role',role_name,'action',case when p_action='REJECTED' then 'DOCUMENT_FIELD_REJECTED' else 'DOCUMENT_FIELD_APPLIED' end,
  'entity','Product','entityId',product.id,'previousValue',current_value,'newValue',chosen,'reason',p_reason,'targetKey',proposal.target_key,
  'documentVersionId',proposal.document_version_id,'proposalId',proposal.id));
 return jsonb_build_object('status',case when p_action='REJECTED' then 'REJECTED' else 'APPLIED' end,'targetKey',proposal.target_key,'value',chosen,'scheduleReady',ready);
end;
$$;
revoke all on function public.apply_product_document_proposal(text,text,jsonb,jsonb,text,date,date) from public,anon;
grant execute on function public.apply_product_document_proposal(text,text,jsonb,jsonb,text,date,date) to authenticated;

-- Claim only a specified tenant's document when an authenticated application upload requests processing.
create function public.claim_product_document_version(p_version_id text,p_organization_id uuid,p_worker_id text,p_job_type text default null)
returns setof public.pv_product_document_jobs language sql security definer set search_path=public,pg_temp as $$
 update public.pv_product_document_jobs set status='RUNNING',worker_id=p_worker_id,attempt_count=attempt_count+1,started_at=now(),updated_at=now()
 where id=(select id from public.pv_product_document_jobs where document_version_id=p_version_id and organization_id=p_organization_id
 and (p_job_type is null or job_type=p_job_type) and (status='QUEUED' or (status='FAILED' and attempt_count<3) or (status='RUNNING' and started_at<now()-interval '30 minutes')) order by created_at for update skip locked limit 1) returning *
$$;
revoke all on function public.claim_product_document_version(text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.claim_product_document_version(text,uuid,text,text) to service_role;

-- Match the calendar/draft convention: periodStart is exclusive.
create or replace function public.sync_pv_psur_schedule(p_product_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid;
  v_product public.pv_products;
  v_psur jsonb;
  v_interval integer;
  v_ibd date;
  v_manual_anchor date;
  v_last_dlp date;
  v_period_start date;
  v_dlp date;
  v_deadline date;
begin
  v_org_id := public.current_org_id();
  if v_org_id is null then
    raise exception 'Organisation membership required';
  end if;

  select * into v_product
  from public.pv_products
  where id = p_product_id
    and organization_id = v_org_id;
  if v_product.id is null then
    raise exception 'Product not found in the current organisation';
  end if;

  v_psur := coalesce(v_product.data -> 'psur', '{}'::jsonb);
  v_interval := nullif(v_psur ->> 'intervalMonths','')::integer;
  if v_interval is null or v_interval not in (6,12,36,60) then
    return;
  end if;

  v_ibd := nullif(v_psur ->> 'ibd','')::date;
  v_last_dlp := nullif(v_psur ->> 'lastDlp','')::date;
  v_manual_anchor := nullif(v_psur -> 'manualPeriod' ->> 'dlp','')::date;

  if v_last_dlp is not null then
    v_period_start := v_last_dlp;
    v_dlp := (v_last_dlp + make_interval(months => v_interval))::date;
  elsif v_manual_anchor is not null then
    v_period_start := nullif(v_psur -> 'manualPeriod' ->> 'startDate','')::date - 1;
    v_dlp := v_manual_anchor;
  elsif v_ibd is not null then
    for period_index in 1..400 loop
      v_dlp := (v_ibd + make_interval(months => v_interval * period_index))::date;
      exit when v_dlp + case when v_interval > 12 then 90 else 70 end >= current_date;
    end loop;
    v_period_start := (v_dlp - make_interval(months => v_interval))::date;
  else
    return;
  end if;

  v_deadline := v_dlp + case when v_interval > 12 then 90 else 70 end;

  insert into public.pv_psur_schedules (
    id,
    organization_id,
    product_id,
    reporting_interval_months,
    ibd,
    manual_anchor,
    reporting_period_start,
    data_lock_point,
    submission_deadline,
    configuration_snapshot
  )
  values (
    'psurs-' || replace(gen_random_uuid()::text, '-', ''),
    v_org_id,
    v_product.id,
    v_interval,
    v_ibd,
    v_manual_anchor,
    v_period_start,
    v_dlp,
    v_deadline,
    v_psur
  )
  on conflict (organization_id, product_id)
  do update set
    reporting_interval_months = excluded.reporting_interval_months,
    ibd = excluded.ibd,
    manual_anchor = excluded.manual_anchor,
    reporting_period_start = excluded.reporting_period_start,
    data_lock_point = excluded.data_lock_point,
    submission_deadline = excluded.submission_deadline,
    configuration_snapshot = excluded.configuration_snapshot,
    schedule_version = public.pv_psur_schedules.schedule_version + 1,
    updated_at = now();
end;
$$;

revoke all on function public.sync_pv_psur_schedule(text) from public, anon;
grant execute on function public.sync_pv_psur_schedule(text) to authenticated;

grant all on public.pv_product_document_field_proposals to service_role;
