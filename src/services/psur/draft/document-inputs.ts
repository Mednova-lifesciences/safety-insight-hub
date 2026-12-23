import type { InputKey } from "./template";
import { INPUTS } from "./template";
import { addDaysIso } from "@/services/api/regulatory-clock";

export interface ApprovedDocumentInput {
  inputKey?: InputKey;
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
    evidence.push({ ...record, inputKey: key as InputKey });
  }
  return { inputs, evidence };
}

/** Refresh imports that the author has left intact; authored values remain authoritative. */
export function mergeApprovedDocumentInputs(
  current: Partial<Record<InputKey, string>>,
  previousEvidence: ApprovedDocumentInput[],
  approved: ReturnType<typeof selectApprovedDocumentInputs>,
) {
  const inputs = { ...current };
  const evidence = new Map(
    previousEvidence.map((item) => [
      item.inputKey ?? item.sourceField.replace(/^draft\./, ""),
      item,
    ]),
  );
  const skipped: InputKey[] = [];
  const changed: InputKey[] = [];
  for (const [name, value] of Object.entries(approved.inputs)) {
    const key = name as InputKey;
    const old = evidence.get(key);
    if (current[key]?.trim() && current[key] !== value && current[key] !== old?.value) {
      skipped.push(key);
      evidence.delete(key);
      continue;
    }
    if (current[key] !== value) changed.push(key);
    inputs[key] = value;
    const source = approved.evidence.find((item) => item.inputKey === key);
    if (source) evidence.set(key, source);
  }
  return { inputs, evidence: [...evidence.values()], changed, skipped };
}
