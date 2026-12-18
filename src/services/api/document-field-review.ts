import { supabase } from "@/integrations/supabase/client";
import { apiRequest } from "./client";
import registry from "@/shared/document-field-registry.json";

export interface FieldTarget {
  key: string;
  label: string;
  domain: string;
  path: string[];
  valueType: string;
  scope: string;
  description: string;
}
export const DOCUMENT_FIELD_TARGETS = registry as FieldTarget[];
export interface FieldProposal {
  id: string;
  product_id: string;
  document_id: string;
  document_version_id: string;
  target_key: string;
  proposed_value: unknown;
  source_quote: string | null;
  source_reference: string | null;
  page_number: number | null;
  period_start: string | null;
  period_end: string | null;
  review_status: "PENDING" | "APPLIED" | "REJECTED";
  applied_value: unknown;
  reviewer_id: string | null;
  reason: string | null;
  target: FieldTarget;
  currentValue: unknown;
  documentTitle: string;
}
export function atPath(value: unknown, path: string[]): unknown {
  return (
    path.reduce<unknown>(
      (current, key) =>
        current && typeof current === "object"
          ? (current as Record<string, unknown>)[key]
          : undefined,
      value,
    ) ?? null
  );
}
export function displayFieldValue(value: unknown): string {
  return value == null ? "" : typeof value === "string" ? value : JSON.stringify(value, null, 2);
}
export function parseEditedValue(text: string, target: FieldTarget): unknown {
  if (["array", "boolean", "integer"].includes(target.valueType)) {
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(
        `Enter valid ${target.valueType === "array" ? "JSON text list" : target.valueType} data.`,
      );
    }
  }
  return text.trim();
}
export const documentFieldReview = {
  list: async (productId: string): Promise<FieldProposal[]> => {
    const [proposals, product, profiles, documents] = await Promise.all([
      supabase
        .from("pv_product_document_field_proposals")
        .select("*")
        .eq("product_id", productId)
        .order("created_at"),
      supabase.from("pv_products").select("data").eq("id", productId).maybeSingle(),
      supabase
        .from("pv_product_search_profiles")
        .select("profile")
        .eq("product_id", productId)
        .eq("status", "ACTIVE")
        .order("version", { ascending: false })
        .limit(1),
      supabase
        .from("pv_product_documents")
        .select("id,title,current_version_id")
        .eq("product_id", productId),
    ]);
    for (const result of [proposals, product, profiles, documents])
      if (result.error) throw new Error(result.error.message);
    const profile = profiles.data?.[0]?.profile ?? {};
    return (proposals.data ?? []).flatMap((row) => {
      const target = DOCUMENT_FIELD_TARGETS.find((item) => item.key === row.target_key);
      const doc = documents.data?.find((item) => item.id === row.document_id);
      if (!target || !doc || doc.current_version_id !== row.document_version_id) return [];
      const path =
        target.domain === "psur"
          ? ["psur", ...target.path]
          : target.domain === "draft"
            ? ["documentDraftInputs", target.path[0]!, "value"]
            : target.path;
      return [
        {
          ...row,
          target,
          currentValue: atPath(target.domain === "profile" ? profile : product.data?.data, path),
          documentTitle: doc.title,
        } as FieldProposal,
      ];
    });
  },
  apply: async (
    proposal: FieldProposal,
    action: "APPROVED" | "EDITED" | "REJECTED",
    options: {
      editedValue?: unknown;
      reason?: string;
      periodStart?: string;
      periodEnd?: string;
    } = {},
  ) => {
    const { data, error } = await supabase.rpc("apply_product_document_proposal", {
      p_proposal_id: proposal.id,
      p_action: action,
      p_expected_current_value: proposal.currentValue as never,
      p_edited_value: (options.editedValue ?? null) as never,
      p_reason: options.reason ?? null,
      p_period_start: options.periodStart || null,
      p_period_end: options.periodEnd || null,
    });
    if (error) throw new Error(error.message);
    return data;
  },
  applyAll: async (items: import("./document-bulk-review").BulkDecision[], reason: string) => {
    const { data, error } = await supabase.rpc("apply_product_document_proposals", {
      p_items: items as never,
      p_reason: reason.trim() || null,
    });
    if (error) throw new Error(error.message);
    return data as {
      status: string;
      fields: number;
      appliedDecisions: number;
      alreadyApplied: number;
    };
  },
  enrich: (versionId: string) =>
    apiRequest("/api/ai/product-documents/enrich-version", {
      method: "POST",
      body: { document_version_id: versionId },
    }),
  process: (versionId: string) =>
    apiRequest("/api/ai/product-documents/process-version", {
      method: "POST",
      body: { document_version_id: versionId },
    }),
};
