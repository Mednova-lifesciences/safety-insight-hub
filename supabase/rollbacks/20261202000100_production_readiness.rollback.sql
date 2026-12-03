-- Roll back application code before running this file.
-- Case data, coding decisions and audit records are retained.
begin;
drop function if exists public.pv_create_case(jsonb);
drop function if exists public.pv_decide_coding(text,text,text,text);
drop function if exists public.pv_find_drug_terms(text);
drop index if exists public.pv_drug_term_lookup;
drop index if exists public.pv_drug_synonym_lookup;
drop function if exists public.pv_lower_terms(text[]);
-- Retain pv_case_number so subsequent deployment cannot reuse allocated numbers.
commit;
