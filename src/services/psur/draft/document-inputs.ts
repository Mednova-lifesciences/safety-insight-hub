import type { InputKey } from "./template";
import { INPUTS } from "./template";
import { addDaysIso } from "@/services/api/regulatory-clock";

export interface ApprovedDocumentInput {
  value: string;
  scope: "PRODUCT" | "PERIOD";
  periodStart?: string | null;
  periodEnd?: string | null;
  proposalId: string;
  documentId: string;
  documentVersionId: string;
  extractionId: string;
  sourceField: string;
  sourceQuote?: string | null;
  sourceReference?: string | null;
  pageNumber?: number | null;
  reviewerId: string;
  approvedAt: string;
}

export function selectApprovedDocumentInputs(
  data: Record<string, unknown>,
  periodStart: string,
  dlp: string,
): { inputs: Partial<Record<InputKey, string>>; evidence: ApprovedDocumentInput[] } {
  const saved = (data["documentDraftInputs"] ?? {}) as Record<string, ApprovedDocumentInput>;
  const inputs: Partial<Record<InputKey, string>> = {};
  const evidence: ApprovedDocumentInput[] = [];
  for (const [key, record] of Object.entries(saved)) {
    if (
      !(key in INPUTS) ||
      !record.reviewerId ||
      !record.approvedAt ||
      typeof record.value !== "string"
    )
      continue;
    if (
      record.scope === "PERIOD" &&
      (record.periodStart !== addDaysIso(periodStart, 1) || record.periodEnd !== dlp)
    )
      continue;
    if (record.scope !== "PRODUCT" && record.scope !== "PERIOD") continue;
    inputs[key as InputKey] = record.value;
    evidence.push(record);
  }
  return { inputs, evidence };
}
