create or replace function public.pv_lower_terms(items text[]) returns text[]
language sql immutable strict parallel safe set search_path=pg_catalog as $$
  select coalesce(array_agg(lower(trim(term))), '{}'::text[]) from unnest(items) as terms(term)
$$;
create index if not exists pv_drug_term_lookup on public.pv_dictionary_terms(lower(trim(term))) where kind='DRUG';
create index if not exists pv_drug_synonym_lookup on public.pv_dictionary_terms using gin(public.pv_lower_terms(synonyms)) where kind='DRUG';

create or replace function public.pv_find_drug_terms(p_name text)
returns setof public.pv_dictionary_terms language sql stable security invoker set search_path=public,pg_temp as $$
  with words as (select regexp_split_to_array(lower(trim(left(p_name,512))), '\s+') as w),
  phrases as (select array(select array_to_string(w[i:j],' ') from generate_subscripts(w,1) i
    cross join lateral generate_series(i,array_length(w,1)) j) as terms from words)
  select d.* from pv_dictionary_terms d, phrases p where d.kind='DRUG' and
    (lower(trim(d.term))=any(p.terms) or pv_lower_terms(d.synonyms) && p.terms)
  order by (lower(trim(d.term))=lower(trim(p_name))) desc,length(d.term) desc,d.id limit 20
$$;
revoke all on function public.pv_find_drug_terms(text) from public;
grant execute on function public.pv_find_drug_terms(text) to authenticated;
