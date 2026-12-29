import { describe, expect, it } from "vitest";
import type { EvidenceRecord } from "../../api/monitoring";
import type { PsurDraft } from "./drafts";
import { centralEvidenceForDraft, evidenceForSection, evidenceSection, isScreenableEvidence, matchesPublicationWindow } from "./literature-selection";
const draft: PsurDraft = {
  id: "test", productId: "ngc", productName: "NGC Expectorant",
  periodStart: "2019-01-30", dlp: "2024-01-30", intervalMonths: 60,
  status: "DRAFT", inputs: {}, sections: {}, createdBy: "Test", createdAt: "2026-12-19", updatedAt: "2026-12-19",
};
const evidence: EvidenceRecord = {
  internal_id: "article", source_name: "PubMed", source_type: "SCIENTIFIC_LITERATURE",
  evidence_class: "PEER_REVIEWED_SCIENCE", evidence_category: "Scientific Literature",
  original_url: "https://example.org/article", canonical_url: "https://example.org/article",
  title: "Diphenhydramine safety in patients", authors: [], jurisdiction: "Global",
  publication_date: "2020-Dec", retrieved_at: "2026-12-19", search_query: "diphenhydramine",
  retrieval_method: "test", full_text_available: false, extraction_status: "ABSTRACT_AVAILABLE",
  duplicate_fingerprint: "article", screening_status: "INCLUDED_IN_PSUR", signal_status: "NOT_ASSESSED",
  is_demo: false, match_class: "STRONG_POTENTIAL", reviewed_by: "PV reviewer", reviewed_at: "2026-12-19",
};
describe("central monitoring → PSUR", () => {
  it("selects approved interval records automatically and preserves reviewer provenance", () => {
    expect(centralEvidenceForDraft(draft, [evidence])).toMatchObject([
      { internalId: "article", psurSections: ["S11"], reviewer: "PV reviewer", selectionOrigin: "LITERATURE_MONITORING" },
    ]);
  });
  it("does not create a signal or auto-import pending evidence", () => {
    expect(centralEvidenceForDraft(draft, [{ ...evidence, screening_status: "PENDING" }])).toEqual([]);
    expect(centralEvidenceForDraft(draft, [evidence])[0]?.signalStatus).toBe("NOT_ASSESSED");
  });
  it("separates post-DLP evidence, and refuses ambiguous and future dates", () => {
    expect(evidenceSection({ ...evidence, publication_date: "2024-02-01" }, draft, "2026-12-19")).toBe("S14");
    expect(evidenceSection({ ...evidence, publication_date: "2024-Jan" }, draft, "2026-12-19")).toBeUndefined();
    expect(evidenceSection({ ...evidence, publication_date: "2027" }, draft, "2026-12-19")).toBeUndefined();
    expect(evidenceForSection([{ ...evidence, publication_date: "2015" }], draft, "S11")).toEqual([]);
    expect(evidenceSection({ ...evidence, publication_date: "2019-01-30" }, draft, "2026-12-19")).toBeUndefined();
    expect(evidenceSection({ ...evidence, publication_date: "2019-01-31" }, draft, "2026-12-19")).toBe("S11");
  });
  it("withdraws centrally sourced evidence when the decision is changed, preserving report-specific approvals", () => {
    const central = centralEvidenceForDraft(draft, [evidence]);
    const manual = { ...central[0]!, internalId: "manual", selectionOrigin: undefined };
    const next = centralEvidenceForDraft({ ...draft, approvedExternalEvidence: [...central, manual] }, [
      { ...evidence, screening_status: "EXCLUDED_FROM_PSUR" },
    ]);
    expect(next.map(item => item.internalId)).toEqual(["manual"]);
  });
  it("rejects irrelevant and industrial chemical papers", () => {
    expect(isScreenableEvidence({ ...evidence, match_class: "IRRELEVANT" })).toBe(false);
    expect(isScreenableEvidence({ ...evidence, title: "Ammonium chloride surfactants for dust control" })).toBe(false);
  });
});

describe("screening publication window", () => {
  it("excludes known outside dates, retains uncertain dates for manual screening", () => {
    expect(matchesPublicationWindow({...evidence, publication_date: "2025-01-01"}, "2019-01-31", "2024-01-30")).toBe(false);
    expect(matchesPublicationWindow({...evidence, publication_date: "2024-Jan"}, "2019-01-31", "2024-01-30")).toBe(true);
    expect(matchesPublicationWindow({...evidence, publication_date: null}, "2019-01-31", "2024-01-30")).toBe(true);
    expect(isScreenableEvidence({...evidence, title: "Quaternary triethanol ammonium chloride anionite"})).toBe(false);
  });
});

describe("central decision consistency", () => {
  it("honours the latest screening decision over a stale legacy inclusion flag", () => {
    expect(centralEvidenceForDraft(draft,[{...evidence,psur_inclusion_status:"EXCLUDE_FROM_PSUR"}])).toHaveLength(1);
    expect(centralEvidenceForDraft(draft,[{...evidence,screening_status:"EXCLUDED_FROM_PSUR",psur_inclusion_status:"INCLUDE_IN_PSUR"}])).toEqual([]);
  });
  it("normalizes compact FDA dates rather than inventing a reporting-period date", () => {
    expect(evidenceSection({...evidence,publication_date:"20201231"},draft)).toBe("S11");
    expect(evidenceSection({...evidence,publication_date:"20250131"},draft,"2026-12-19")).toBe("S14");
  });
});

describe("records matched on a salt name alone", () => {
  const record = (matched: string, title: string) =>
    ({
      title,
      source_type: "SCIENTIFIC_LITERATURE",
      match_class: "STRONG_POTENTIAL",
      match_reason: `Active substance matched: ${matched}. Requires clinical review.`,
    }) as EvidenceRecord;
  it("hides them from runs saved before salts were ignored", () => {
    expect(isScreenableEvidence(record("Hydrochloride", "Mitoxantrone hydrochloride in patients"))).toBe(false);
    expect(isScreenableEvidence(record("Cetirizine hydrochloride", "Cetirizine hydrochloride in patients"))).toBe(true);
  });
});
