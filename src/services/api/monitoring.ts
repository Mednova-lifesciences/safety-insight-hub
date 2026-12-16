import { apiRequest } from "./client";

export type EvidenceCategory =
  | "SCIENTIFIC_LITERATURE"
  | "REGULATORY_SAFETY_UPDATE"
  | "PUBLIC_ADVERSE_EVENT"
  | "RECALL_FSN"
  | "CLINICAL_TRIAL";

export type EvidenceClass =
  | "OFFICIAL_REGULATORY"
  | "PEER_REVIEWED_SCIENCE"
  | "PASSIVE_SURVEILLANCE"
  | "CLINICAL_TRIAL";

export interface EvidenceRecord {
  internal_id: string;
  source_name: string;
  source_type: EvidenceCategory;
  evidence_class: EvidenceClass;
  evidence_category: string;
  source_record_id?: string | null;
  original_url: string;
  canonical_url: string;
  title: string;
  authors: string[];
  publisher?: string | null;
  abstract?: string | null;
  content?: string | null;
  doi?: string | null;
  pmid?: string | null;
  pmcid?: string | null;
  jurisdiction: string;
  publication_date?: string | null;
  retrieved_at: string;
  search_query: string;
  retrieval_method: string;
  full_text_available: boolean;
  extraction_status: "METADATA_ONLY" | "ABSTRACT_AVAILABLE" | "FULL_TEXT_AVAILABLE" | "TEXT_EXTRACTED" | "FAILED";
  duplicate_fingerprint: string;
  screening_status: "PENDING" | "LIKELY_RELEVANT" | "POTENTIALLY_RELEVANT" | "NEEDS_HUMAN_REVIEW" | "LIKELY_IRRELEVANT" | "INCLUDED_IN_PSUR" | "EXCLUDED_FROM_PSUR";
  signal_status: "NOT_ASSESSED" | "POTENTIAL" | "UNDER_ASSESSMENT" | "ACCEPTED" | "NOT_VALIDATED" | "MONITOR";
  signal_id?: string;
  signal_reference?: string;
  ai_relevance?: string | null;
  ai_rationale?: string | null;
  is_demo: boolean;
}

export interface SourceSyncStatus {
  source: string;
  status: "OPERATIONAL" | "SYNCHRONIZING" | "TEMPORARILY_UNAVAILABLE" | "ERROR" | "STALE" | "NOT_CONFIGURED";
  last_successful_retrieval?: string | null;
  latest_source_update?: string | null;
  records_retrieved: number;
  new_records: number;
  duplicates: number;
  message?: string | null;
}

export interface MonitoringSyncResponse {
  evidence: EvidenceRecord[];
  source_status: SourceSyncStatus[];
  search_query: string;
  run_started_at: string;
  run_completed_at: string;
  product_id?: string | null;
  profile_version?: number | null;
  source_query_plans?: { source: string; productId: string; profileVersion?: number | null; tier1: string[]; tier2: string[]; tier3: string[]; searchTerms: string[] }[];
}

export interface ArticleUrlResponse {
  title: string;
  authors: string[];
  publication?: string | null;
  publication_date?: string | null;
  doi?: string | null;
  pmid?: string | null;
  text: string;
  canonical_url: string;
  original_url: string;
  extraction_status: "METADATA_ONLY" | "ABSTRACT_AVAILABLE" | "FULL_TEXT_AVAILABLE" | "TEXT_EXTRACTED" | "FAILED";
  error?: string | null;
}

export const monitoring = {
  sync: (body: {
    product_id?: string;
    product: string;
    synonyms?: string[];
    sources?: string[];
    from_date?: string;
    to_date?: string;
  }) => apiRequest<MonitoringSyncResponse>("/api/monitoring/sync", { method: "POST", body }),

  retrieveUrl: (url: string) =>
    apiRequest<ArticleUrlResponse>("/api/monitoring/article-url", {
      method: "POST",
      body: { url },
    }),
};
