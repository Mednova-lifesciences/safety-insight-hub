import { stableEvidence } from "./stable-evidence";
import { cases as casesApi } from "@/services/api/cases";
import { products as productsApi } from "@/services/api/products";
import { signals as signalsApi } from "@/services/api/signals";
import {
  registrations as registrationsApi,
  RegistrationsNotSetUpError,
  type Registration,
} from "@/services/api/registrations";
import { apiRequest } from "@/services/api/client";
import {
  buildDraftFacts,
  codedReactionCodes,
  isProductCase,
  type CaseRecord,
  type MeddraLookup,
} from "./facts";
import { psurDrafts, type PsurDraft } from "./drafts";
import { literatureRuns } from "@/services/api/literature-runs";
import { centralEvidenceForDraft } from "./literature-selection";
import { caseScopeIssues } from "./case-scope";

/** Re-reads the records and stores a fresh facts snapshot on the draft. */
export async function refreshDraftFacts(
  draft: PsurDraft,
  organisation: string,
  onlyIfChanged = false,
): Promise<PsurDraft> {
  const [catalog, allCases, signalList, regs, evidence, history] = await Promise.all([
    productsApi.list(),
    casesApi.list(),
    signalsApi.listForPsur(),
    registrationsApi.list().catch((err: unknown): Registration[] => {
      if (err instanceof RegistrationsNotSetUpError) return [];
      throw err;
    }),
    literatureRuns.evidenceForProduct(draft.productId),
    literatureRuns.history(draft.productId),
  ]);
  const drug = catalog.find((d) => d.id === draft.productId);
  if (!drug) throw new Error(`${draft.productName} is no longer in the Drug Catalog.`);
  const includedCases = (allCases as CaseRecord[]).filter(
    (c) =>
      isProductCase(c, drug) &&
      caseScopeIssues(c).length === 0 && !draft.excludedCaseIds?.includes(c.id),
  );
  const meddra = await meddraLookup(codedReactionCodes(includedCases));
  const facts = buildDraftFacts({
    drug,
    periodStart: draft.periodStart,
    dlp: draft.dlp,
    cases: allCases as CaseRecord[],
    manualCaseIds: draft.manualCaseIds ?? [],
    excludedCaseIds: draft.excludedCaseIds ?? [],
    signals: signalList,
    registrations: regs,
    organisation,
    meddra,
  });
  const approvedExternalEvidence = centralEvidenceForDraft(draft, evidence);
  const literatureSearchHistory = history.map(run => ({
    runId: run.id,
    query: [run.response.search_query, ...(run.response.source_query_plans ?? []).map(plan =>
      `${plan.source}: ${[...(plan.primaryTerms ?? plan.tier1), ...plan.tier2].join(" OR ")}`)].join("; "),
    completedAt: run.response.run_completed_at,
    fromDate: run.response.from_date,
    toDate: run.response.to_date,
    sources: run.response.source_status.map(source => `${source.source}: ${source.status} (${source.records_retrieved} retrieved)${source.message ? ` — ${source.message}` : ""}`),
    retrieved: run.response.evidence.length,
  }));
  const comparable = (value: typeof facts | undefined) => value && { ...value, takenAt: "" };
  if (onlyIfChanged && draft.evidenceSnapshot &&
      stableEvidence(comparable(draft.facts)) === stableEvidence(comparable(facts)) &&
      stableEvidence(draft.approvedExternalEvidence ?? []) === stableEvidence(approvedExternalEvidence) &&
      stableEvidence(draft.literatureSearchHistory ?? []) === stableEvidence(literatureSearchHistory)) {
    return draft;
  }
  return psurDrafts.saveFacts({ ...draft, approvedExternalEvidence, literatureSearchHistory }, facts);
}

/** PT and primary SOC for each LLT code. A code the dictionary service cannot
 *  resolve (or an unreachable service) is left out, so its row is tabulated
 *  as coded, under "SOC not resolved". */
async function meddraLookup(codes: string[]): Promise<MeddraLookup> {
  const lookup: MeddraLookup = new Map();
  await Promise.all(
    codes.map(async (code) => {
      try {
        const r = await apiRequest<{
          status: string;
          term?: { preferred_term: string; hierarchy?: { soc?: string } };
        }>("/api/coding/meddra/resolve", { method: "POST", body: { text: code } });
        if (r.status === "MAPPED" && r.term?.hierarchy?.soc)
          lookup.set(code, { preferredTerm: r.term.preferred_term, soc: r.term.hierarchy.soc });
      } catch {
        // Left unresolved; the tabulation says so.
      }
    }),
  );
  return lookup;
}
