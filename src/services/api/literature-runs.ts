import { supabase } from "@/integrations/supabase/client";
import { normalizeLiteratureSourceUrl } from "@/services/literature/screener";
import type { Json } from "@/integrations/supabase/types";
import { currentActor, newId, recordAudit, toJson } from "./db";
import type { EvidenceRecord, MonitoringSyncResponse } from "./monitoring";
import { signals } from "./signals";
import type { Signal } from "@/types/pv";

const SIGNAL_REVIEW_STATUS: Record<Signal["status"], EvidenceRecord["signal_status"]> = {
  POTENTIAL: "POTENTIAL", UNDER_REVIEW: "UNDER_ASSESSMENT", CONFIRMED: "ACCEPTED",
  REFUTED: "NOT_VALIDATED", MONITOR: "MONITOR",
};
/** Signal Review is authoritative; a literature approval is a separate decision.
 * Recover a candidate link even if recording the evidence link previously failed. */
export function withCurrentSignalReview(record: EvidenceRecord, productId: string, records: Signal[]): EvidenceRecord {
  const signal = records.find(s => s.id === record.signal_id && (!s.productId || s.productId === productId))
    ?? records.find(s => s.productId === productId && s.literature?.articleId === record.internal_id);
  if (!signal) return record;
  return { ...record, signal_id: signal.id, signal_reference: signal.reference, signal_status: SIGNAL_REVIEW_STATUS[signal.status] };
}


export type EvidenceReviewUpdate = Partial<
  Pick<EvidenceRecord, "screening_status" | "psur_inclusion_status" | "signal_status" | "signal_id" | "signal_reference" | "reviewed_by" | "reviewed_at">
>;

export interface LiteratureRun {
  id: string;
  productId: string;
  productName: string;
  response: MonitoringSyncResponse;
  createdAt: string;
  updatedAt: string;
}

interface LiteratureRunData {
  productName: string;
  response: MonitoringSyncResponse;
}

interface LiteratureRunRow {
  id: string;
  product_id: string;
  data: Json;
  created_at: string;
  updated_at: string;
}

function isJsonObject(value: Json | undefined): value is { [key: string]: Json | undefined } {
  return (
    value !== undefined && value !== null && typeof value === "object" && !Array.isArray(value)
  );
}

function parseRunData(value: Json): LiteratureRunData {
  if (
    !isJsonObject(value) ||
    typeof value["productName"] !== "string" ||
    !isJsonObject(value["response"])
  ) {
    throw new Error("The saved Literature search has invalid data.");
  }
  const response = value["response"];
  if (
    !Array.isArray(response["evidence"]) ||
    !Array.isArray(response["source_status"]) ||
    typeof response["search_query"] !== "string" ||
    typeof response["run_started_at"] !== "string" ||
    typeof response["run_completed_at"] !== "string"
  ) {
    throw new Error("The saved Literature search has an invalid monitoring response.");
  }
  return {
    productName: value["productName"],
    response: response as unknown as MonitoringSyncResponse,
  };
}

async function evidenceForProduct(productId: string): Promise<EvidenceRecord[]> {
  const { data, error } = await supabase
    .from("pv_literature_runs")
    .select("id, product_id, data, created_at, updated_at")
    .eq("product_id", productId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);

  const latestById = new Map<string, EvidenceRecord>();
  for (const row of data ?? []) {
    const run = fromRow(row);
    for (const record of run.response.evidence) {
      if (!latestById.has(record.internal_id)) latestById.set(record.internal_id, { ...record, literature_run_id: run.id });
    }
  }
  if (latestById.size === 0) {
    const { data: evidenceRows, error: evidenceError } = await supabase
      .from("pv_external_evidence")
      .select("*")
      .eq("product_id", productId)
      .order("retrieved_at", { ascending: false });
    if (evidenceError) throw new Error(evidenceError.message);
    for (const row of evidenceRows ?? []) {
      const match = (row.product_match_evidence ?? {}) as Record<string, unknown>;
      const record: EvidenceRecord = {
        internal_id: row.id,
        source_name: row.source_name,
        source_type: row.source_type as EvidenceRecord["source_type"],
        evidence_class: row.evidence_class as EvidenceRecord["evidence_class"],
        evidence_category: row.evidence_category,
        source_record_id: row.source_record_id,
        original_url: row.original_url ?? "",
        canonical_url: row.canonical_url ?? row.original_url ?? "",
        title: row.title,
        authors: Array.isArray(row.authors) ? (row.authors as string[]) : [],
        publisher: row.publisher,
        abstract: row.abstract,
        content: row.content,
        doi: row.doi,
        pmid: row.pmid,
        pmcid: row.pmcid,
        jurisdiction: row.jurisdiction,
        publication_date: row.publication_date,
        retrieved_at: row.retrieved_at,
        search_query: row.search_query ?? "",
        retrieval_method: row.retrieval_method ?? "Persisted monitoring evidence",
        full_text_available: !!row.full_text_available,
        extraction_status: row.extraction_status as EvidenceRecord["extraction_status"],
        duplicate_fingerprint: row.duplicate_fingerprint,
        screening_status:
          row.psur_inclusion_status === "INCLUDE_IN_PSUR"
            ? "INCLUDED_IN_PSUR"
            : row.psur_inclusion_status === "EXCLUDE_FROM_PSUR"
              ? "EXCLUDED_FROM_PSUR"
              : "NEEDS_HUMAN_REVIEW",
        signal_status: (row.signal_status || "NOT_ASSESSED") as EvidenceRecord["signal_status"],
        psur_inclusion_status: row.psur_inclusion_status as EvidenceRecord["psur_inclusion_status"],
        ai_relevance: row.ai_relevance,
        ai_rationale: row.ai_rationale,
        reviewed_by: row.reviewer ?? undefined,
        reviewed_at: row.reviewed_at ?? undefined,
        is_demo: !!row.is_demo,
        match_class: match["matchClass"] as EvidenceRecord["match_class"],
        matched_identifier:
          typeof match["matchedIdentifier"] === "string" ? match["matchedIdentifier"] : undefined,
        match_reason: typeof match["reason"] === "string" ? match["reason"] : undefined,
        match_confidence: typeof match["confidence"] === "number" ? match["confidence"] : undefined,
      };
      latestById.set(record.internal_id, record);
    }
  }
  const records = [...latestById.values()];
  if (!records.length) return records;
  const currentSignals = await signals.list();
  return records.map(record => withCurrentSignalReview(record, productId, currentSignals));
}

export function updateEvidenceInRun(
  response: MonitoringSyncResponse,
  internalId: string,
  update: EvidenceReviewUpdate,
): MonitoringSyncResponse {
  let found = false;
  const evidence = response.evidence.map((record) => {
    if (record.internal_id !== internalId) return record;
    found = true;
    return { ...record, ...update };
  });
  if (!found) throw new Error("The evidence record is no longer in this monitoring run.");
  return { ...response, evidence };
}

function fromRow(row: LiteratureRunRow): LiteratureRun {
  const data = parseRunData(row.data);
  return {
    id: row.id,
    productId: row.product_id,
    productName: data.productName,
    response: data.response,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function findRun(id: string): Promise<LiteratureRun> {
  const { data, error } = await supabase
    .from("pv_literature_runs")
    .select("id, product_id, data, created_at, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("The saved literature search could not be found.");
  return fromRow(data);
}

export const literatureRuns = {
  latest: async (productId?: string): Promise<LiteratureRun | null> => {
    let query = supabase
      .from("pv_literature_runs")
      .select("id, product_id, data, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(1);
    if (productId) query = query.eq("product_id", productId);
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);
    return data ? fromRow(data) : null;
  },

  history: async (productId: string): Promise<LiteratureRun[]> => {
    const { data, error } = await supabase.from("pv_literature_runs")
      .select("id, product_id, data, created_at, updated_at")
      .eq("product_id", productId).order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map(fromRow);
  },

  evidenceForProduct: async (productId: string): Promise<EvidenceRecord[]> => {
    return evidenceForProduct(productId);
  },

  save: async (
    productId: string,
    productName: string,
    response: MonitoringSyncResponse,
  ): Promise<LiteratureRun> => {
    const previous = await evidenceForProduct(productId);
    const previousById = new Map(previous.map((record) => [record.internal_id, record]));
    const mergedResponse: MonitoringSyncResponse = {
      ...response,
      evidence: response.evidence.map((record) => {
        const saved = previousById.get(record.internal_id);
        return saved
          ? {
              ...record,
              screening_status: saved.screening_status,
              psur_inclusion_status: saved.psur_inclusion_status,
              reviewed_by: saved.reviewed_by,
              reviewed_at: saved.reviewed_at,
              signal_status: saved.signal_status,
              ...(saved.signal_id !== undefined ? { signal_id: saved.signal_id } : {}),
              ...(saved.signal_reference !== undefined
                ? { signal_reference: saved.signal_reference }
                : {}),
            }
          : record;
      }),
    };
    const id = newId("literature-run");
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from("pv_literature_runs")
      .insert({
        id,
        product_id: productId,
        data: toJson({ productName, response: mergedResponse }),
        updated_at: now,
      })
      .select("id, product_id, data, created_at, updated_at")
      .single();
    if (error) throw new Error(error.message);
    return fromRow(data as LiteratureRunRow);
  },

  updateEvidence: async (
    runId: string,
    evidence: EvidenceRecord,
    update: EvidenceReviewUpdate,
    action: string,
    newValue: string,
  ): Promise<LiteratureRun> => {
    const run = await findRun(runId);
    const previous = run.response.evidence.find(
      (item) => item.internal_id === evidence.internal_id,
    );
    if (!previous) throw new Error("The evidence record is no longer in this monitoring run.");
    const updatedAt = new Date().toISOString();
    const response = updateEvidenceInRun(run.response, evidence.internal_id, {
      ...update,
      ...(update.screening_status === "INCLUDED_IN_PSUR" ? { psur_inclusion_status: "INCLUDE_IN_PSUR" as const } :
          update.screening_status === "EXCLUDED_FROM_PSUR" ? { psur_inclusion_status: "EXCLUDE_FROM_PSUR" as const } : {}),
      ...(update.screening_status ? { reviewed_by: currentActor().name, reviewed_at: updatedAt } : {}),
    });
    const { data, error } = await supabase
      .from("pv_literature_runs")
      .update({ data: toJson({ productName: run.productName, response }), updated_at: updatedAt })
      .eq("id", run.id)
      .eq("updated_at", run.updatedAt)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("Another reviewer changed this search. Reload it and try again.");

    await recordAudit({
      action,
      entity: "LiteratureEvidence",
      entityId: evidence.internal_id,
      previousValue: update.screening_status ? previous.screening_status : previous.signal_status,
      newValue,
      reason: `Product ${run.productName}; source ${evidence.source_name}`,
    });

    return { ...run, response, updatedAt };
  },
};

export function literatureSignalPayload(
  productName: string,
  evidence: EvidenceRecord,
): {
  product: string;
  reaction: string;
  literature: {
    articleId: string;
    publication: string;
    headline: string;
    sourceUrl?: string;
    publicationDate: string;
    author: string;
    keywords: string[];
    contextSnippet: string;
    riskLevel: "UNASSESSED";
    sourceType: string;
    jurisdiction: string;
    psurInclusionStatus: "PENDING_REVIEW" | "INCLUDE_IN_PSUR" | "EXCLUDE_FROM_PSUR";
  };
} {
  const sourceUrl = normalizeLiteratureSourceUrl(evidence.original_url);
  return {
    product: productName,
    reaction: "Unspecified reaction",
    literature: {
      articleId: evidence.internal_id,
      publication: evidence.publisher || evidence.source_name,
      headline: evidence.title,
      ...(sourceUrl ? { sourceUrl } : {}),
      publicationDate: evidence.publication_date || "Not reported",
      author: evidence.authors.join(", ") || "Not reported",
      keywords: [evidence.source_type, evidence.search_query].filter(Boolean),
      contextSnippet: (evidence.abstract || evidence.content || evidence.title).slice(0, 500),
      riskLevel: "UNASSESSED",
      sourceType: evidence.source_type,
      jurisdiction: evidence.jurisdiction,
      psurInclusionStatus:
        evidence.screening_status === "INCLUDED_IN_PSUR"
          ? "INCLUDE_IN_PSUR"
          : evidence.screening_status === "EXCLUDED_FROM_PSUR"
            ? "EXCLUDE_FROM_PSUR"
            : "PENDING_REVIEW",
    },
  };
}
