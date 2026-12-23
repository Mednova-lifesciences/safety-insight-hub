create or replace function public.claim_next_product_document_job(p_worker_id text)
returns setof public.pv_product_document_jobs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if current_user not in ('service_role', 'postgres') then
    raise exception 'Worker RPC is service-role only';
  end if;
  if nullif(trim(p_worker_id),'') is null then
    raise exception 'Worker identity is required';
  end if;

  return query
  update public.pv_product_document_jobs j
  set status = 'RUNNING',
      worker_id = p_worker_id,
      attempt_count = attempt_count + 1,
      started_at = now(),
      updated_at = now()
  where j.id = (
    select q.id
    from public.pv_product_document_jobs q
    where q.status = 'QUEUED'
       or (q.status = 'FAILED' and q.attempt_count < 3)
       or (q.status = 'RUNNING' and q.started_at < now() - interval '30 minutes')
    order by q.created_at
    for update skip locked
    limit 1
  )
  returning j.*;
end;
$$;

revoke all on function public.claim_next_product_document_job(text) from public, anon, authenticated;
grant execute on function public.claim_next_product_document_job(text) to service_role;

create or replace function public.search_product_document_chunks(
  p_query_embedding vector(1536),
  p_organization_id uuid,
  p_product_id text,
  p_match_count integer default 12
)
returns table (
  id text,
  document_id text,
  document_version_id text,
  chunk_sequence integer,
  page_start integer,
  page_end integer,
  section_heading text,
  content text,
  similarity double precision
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.id,
         c.document_id,
         c.document_version_id,
         c.chunk_sequence,
         c.page_start,
         c.page_end,
         c.section_heading,
         c.content,
         1 - (c.embedding <=> p_query_embedding) as similarity
  from public.pv_product_document_chunks c
  where current_user in ('service_role','postgres')
    and c.organization_id = p_organization_id
    and c.product_id = p_product_id
    and c.embedding is not null
  order by c.embedding <=> p_query_embedding
  limit greatest(1, least(coalesce(p_match_count,12),50));
$$;

revoke all on function public.search_product_document_chunks(vector(1536), uuid, text, integer) from public, anon, authenticated;
grant execute on function public.search_product_document_chunks(vector(1536), uuid, text, integer) to service_role;
