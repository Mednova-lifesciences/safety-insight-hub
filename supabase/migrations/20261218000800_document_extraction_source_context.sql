-- Preserve source reporting context for checkpoint recovery.
alter table public.pv_product_document_extractions add column source_context jsonb not null default '{}'::jsonb;
