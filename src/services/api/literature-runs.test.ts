import { describe, expect, it } from "vitest";
import type { EvidenceRecord, MonitoringSyncResponse } from "./monitoring";
import { literatureSignalPayload, updateEvidenceInRun } from "./literature-runs";

function evidence(internal_id: string): EvidenceRecord {
  return {
    internal_id,
    source_name: "PubMed",
    source_type: "SCIENTIFIC_LITERATURE",
    evidence_class: "PEER_REVIEWED_SCIENCE",
    evidence_category: "Scientific Literature",
    original_url: "https://pubmed.ncbi.nlm.nih.gov/12345/",
    canonical_url: "https://pubmed.ncbi.nlm.nih.gov/12345/",
    title: `Study ${internal_id}`,
    authors: ["A. Reviewer"],
    abstract: "Evidence context",
    jurisdiction: "Global",
    publication_date: "2026-01-01",
    retrieved_at: "2026-12-16T00:00:00Z",
    search_query: "Example medicine",
    retrieval_method: "PubMed API",
    full_text_available: false,
    extraction_status: "ABSTRACT_AVAILABLE",
    duplicate_fingerprint: `fingerprint-${internal_id}`,
    screening_status: "PENDING",
    signal_status: "NOT_ASSESSED",
    is_demo: false,
  };
}

function response(records: EvidenceRecord[]): MonitoringSyncResponse {
  return {
    evidence: records,
    source_status: [],
    search_query: "Example medicine",
    run_started_at: "2026-12-16T00:00:00Z",
    run_completed_at: "2026-12-16T00:01:00Z",
  };
}

describe("literature run review state", () => {
  it("updates only the selected evidence item and retains the rest of the run", () => {
    const first = evidence("article-1");
    const second = evidence("article-2");

    const updated = updateEvidenceInRun(response([first, second]), first.internal_id, {
      screening_status: "INCLUDED_IN_PSUR",
      signal_status: "POTENTIAL",
      signal_reference: "SIG-2026-1234",
    });

    expect(updated.evidence[0]).toMatchObject({
      internal_id: "article-1",
      screening_status: "INCLUDED_IN_PSUR",
      signal_reference: "SIG-2026-1234",
    });
    expect(updated.evidence[1]).toEqual(second);
    expect(updated.source_status).toEqual([]);
  });

  it("fails explicitly when the evidence item is not in the saved run", () => {
    expect(() => updateEvidenceInRun(response([]), "missing", { signal_status: "POTENTIAL" }))
      .toThrow("The evidence record is no longer in this monitoring run.");
  });

  it("creates an honest literature candidate payload tied to the selected product", () => {
    const payload = literatureSignalPayload("Example medicine", evidence("article-1"));

    expect(payload).toMatchObject({
      product: "Example medicine",
      reaction: "Unspecified reaction",
      literature: {
        articleId: "article-1",
        headline: "Study article-1",
        publication: "PubMed",
        sourceType: "SCIENTIFIC_LITERATURE",
        jurisdiction: "Global",
        riskLevel: "UNASSESSED",
      },
    });
  });
});

describe("current signal review overlay", () => {
  it("updates the displayed decision without changing the independent PSUR approval", async () => {
    const { withCurrentSignalReview } = await import("./literature-runs");
    const approved = {...evidence("article-1"), screening_status:"INCLUDED_IN_PSUR" as const, signal_status:"POTENTIAL" as const};
    const linked = {id:"sig-1", reference:"SIG-1", productId:"product-1", status:"MONITOR", literature:{articleId:"article-1"}} as import("@/types/pv").Signal;
    expect(withCurrentSignalReview(approved,"product-1",[linked])).toMatchObject({screening_status:"INCLUDED_IN_PSUR", signal_status:"MONITOR", signal_id:"sig-1"});
    expect(withCurrentSignalReview(approved,"another-product",[linked])).toEqual(approved);
  });
});
