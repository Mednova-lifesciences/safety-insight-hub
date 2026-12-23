import { describe, expect, it } from "vitest";
import { buildDraftFacts } from "./facts";
import { sectionBlocks } from "./content";
import { sectionStatus } from "./status";
import { SECTION_BY_ID } from "./template";
import type { PsurDraft } from "./drafts";
import type { Signal } from "@/types/pv";

function signal(extra: Partial<Signal> = {}): Signal {
  return {
    id: "sig-1",
    reference: "SIG-1",
    productId: "drug-1",
    product: "Old product name",
    reaction: "A reported concern",
    detectedAt: "2023-06-01T12:00:00Z",
    detectionMethod: "Literature monitoring",
    caseCount: 0,
    statistic: [],
    supportingCaseIds: [],
    status: "POTENTIAL",
    literature: {
      articleId: "article-1",
      publication: "Journal",
      headline: "Product safety observation",
      sourceUrl: "https://example.org/article",
      publicationDate: "2023-05-01",
      author: "Author",
      keywords: [],
      contextSnippet: "Source excerpt",
      riskLevel: "UNASSESSED",
    },
    ...extra,
  };
}
function draft(signals: Signal[]): PsurDraft {
  const facts = buildDraftFacts({
    drug: { id: "drug-1", name: "Renamed product", ownBrand: true },
    periodStart: "2019-01-30",
    dlp: "2024-01-30",
    cases: [],
    signals,
    registrations: [],
    organisation: "Test organisation",
    now: new Date("2026-12-19T00:00:00Z"),
  });
  return {
    id: "draft-1",
    formatVersion: 2,
    productId: "drug-1",
    productName: "Renamed product",
    periodStart: "2019-01-30",
    dlp: "2024-01-30",
    intervalMonths: 60,
    status: "DRAFT",
    inputs: {},
    sections: {},
    facts,
    createdBy: "Author",
    createdAt: "2026-12-19",
    updatedAt: "2026-12-19",
  };
}
describe("literature signals in PSUR snapshots", () => {
  it("explains how to bring a product candidate into an empty snapshot", () => {
    expect(JSON.stringify(sectionBlocks(draft([]), "S16"))).toContain(
      "then choose Refresh data from records",
    );
  });
  it("keeps product-ID linkage after a catalogue rename and preserves source identity", () => {
    const d = draft([signal()]);
    expect(d.facts?.signals[0]).toMatchObject({
      id: "sig-1",
      reference: "SIG-1",
      origin: "Literature",
      timing: "IN_INTERVAL",
      sourceUrl: "https://example.org/article",
    });
    expect(JSON.stringify(sectionBlocks(d, "S15"))).toContain("SIG-1");
  });
  it("does not use a matching name to override a different explicit product ID", () => {
    expect(
      draft([signal({ productId: "another-product", product: "Renamed product" })]).facts?.signals,
    ).toEqual([]);
  });
  it("retains legacy name matching when no product ID was recorded", () => {
    expect(
      draft([signal({ productId: undefined, product: "Renamed product" })]).facts?.signals,
    ).toHaveLength(1);
  });
  it("shows the candidate in evaluation while keeping it unconfirmed and the section incomplete", () => {
    const d = draft([signal()]);
    const text = JSON.stringify(sectionBlocks(d, "S16"));
    expect(text).toContain("Potential candidate (unconfirmed)");
    expect(text).toContain("Awaiting documented assessment");
    expect(text).toContain("https://example.org/article");
    expect(sectionStatus(d, SECTION_BY_ID.S16)).toBe("NEEDS_AUTHOR");
    expect(d.inputs.signalEvaluation).toBeUndefined();
  });
  it("carries the exact recorded assessment and reviewer into Section 16", () => {
    const d = draft([
      signal({
        status: "REFUTED",
        rationale: "Reviewed source does not support the proposed association.",
        reviewer: "PV Manager",
        decidedAt: "2023-07-01",
      }),
    ]);
    const text = JSON.stringify(sectionBlocks(d, "S16"));
    expect(text).toContain("Reviewed source does not support the proposed association.");
    expect(text).toContain("PV Manager / 2023-07-01");
    expect(text).toContain("Closed");
    expect(text).toContain("refuted");
  });
  it("labels post-DLP candidates and displays them as late-breaking records", () => {
    const d = draft([signal({ detectedAt: "2026-12-19" })]);
    expect(d.facts?.signals[0]?.timing).toBe("AFTER_DLP");
    expect(JSON.stringify(sectionBlocks(d, "S14"))).toContain("SIG-1");
    expect(JSON.stringify(sectionBlocks(d, "S16"))).toContain("Detected after DLP");
  });
  it("does not call a post-DLP decision an evaluation completed in the interval", () => {
    const d = draft([
      signal({
        status: "CONFIRMED",
        decidedAt: "2026-12-19",
        reviewer: "Manager",
        rationale: "Recorded in 2026",
      }),
    ]);
    const summary = sectionBlocks(d, "EXEC_SUMMARY").find(
      (block) => block.kind === "table" && block.caption === "Closed Signal",
    );
    expect(summary).toBeDefined();
    expect(JSON.stringify(summary ?? null)).not.toContain("A reported concern");
    expect(JSON.stringify(sectionBlocks(d, "S16"))).toContain(
      "current decision recorded after DLP",
    );
  });
  it("does not infer a detection date from publication or a year-only period", () => {
    const d = draft([signal({ detectedAt: undefined, detectionPeriod: "2023" })]);
    expect(d.facts?.signals[0]?.timing).toBe("UNKNOWN");
    expect(JSON.stringify(sectionBlocks(d, "S16"))).toContain("Detection date unavailable");
  });
});

describe("signal lifecycle completeness", () => {
  it("includes recorded line-list decisions and distinguishes their origin", () => {
    const d = draft([signal({source:"LINE_LIST", literature: undefined, status:"MONITOR", decidedAt:"2023-07-01"})]);
    expect(d.facts?.signals[0]).toMatchObject({origin:"Validated line list", status:"MONITOR"});
    expect(JSON.stringify(sectionBlocks(d, "S15"))).toContain("Ongoing (monitoring)");
  });
  it("does not treat confirmation as closure", () => {
    const d = draft([signal({status:"CONFIRMED", decidedAt:"2023-07-01"})]);
    expect(JSON.stringify(sectionBlocks(d,"S16"))).toContain("follow-up ongoing");
    const table = sectionBlocks(d,"EXEC_SUMMARY").find(b=>b.kind==="table" && b.caption==="Closed Signal");
    expect(JSON.stringify(table)).not.toContain("A reported concern");
  });
  it("includes an explicit closure only in the period the closure occurred", () => {
    const d = draft([signal({status:"CONFIRMED", decidedAt:"2023-07-01", closedAt:"2023-12-01", closedBy:"PV Manager", closureRationale:"Evaluation and follow-up completed."})]);
    const table = sectionBlocks(d,"EXEC_SUMMARY").find(b=>b.kind==="table" && b.caption==="Closed Signal");
    expect(JSON.stringify(table)).toContain("A reported concern");
    expect(JSON.stringify(sectionBlocks(d,"S16"))).toContain("Evaluation and follow-up completed.");
    const late = draft([signal({status:"CONFIRMED", decidedAt:"2023-07-01", closedAt:"2026-12-19", closureRationale:"Evaluation completed after DLP."})]);
    expect(JSON.stringify(sectionBlocks(late,"S14"))).toContain("closure recorded 2026-12-19 (after DLP)");
  });
});

it("transfers a reviewer-promoted document signal with provenance without calling it confirmed", () => {
  const d = draft([signal({source:"DOCUMENT", literature:undefined, documentEvidence:{candidateId:"d",documentId:"doc-1",documentVersionId:"v1",pageNumber:2,reviewerNote:"Concern requires assessment."}})]);
  expect(d.facts?.signals[0]).toMatchObject({origin:"Product document",status:"POTENTIAL"});
  expect(JSON.stringify(sectionBlocks(d,"S16"))).toContain("Document doc-1");
});
