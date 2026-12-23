import { describe, expect, it } from "vitest";
import { caseScopeIssues, hasLegacyCaseScope } from "./case-scope";
import { buildDraftFacts, type CaseRecord } from "./facts";
import { presubmissionCheck } from "./presubmission";
import type { PsurDraft } from "./drafts";

const valid: CaseRecord = {
  id: "SYNTHETIC-1",
  patientIdentifier: "P1",
  product: "NGC",
  reaction: "Rash",
  reporter: { name: "Synthetic reporter", qualification: "Pharmacist", country: "Nigeria" },
  receivedDate: "2026-11-01",
  dueDate: "2026-11-08",
  workflowStep: "INTAKE",
  assignedTo: "Coordinator",
  seriousness: "UNASSESSED",
  outcome: "UNKNOWN",
  source: "MANUAL",
  flags: [],
  priority: "MEDIUM",
};
const { reporter: _reporter, ...withoutReporter } = valid;
const facts = (cases: CaseRecord[], excludedCaseIds: string[] = []) =>
  buildDraftFacts({
    drug: { id: "ngc", name: "NGC", ownBrand: true },
    cases,
    excludedCaseIds,
    periodStart: "2025-11-30",
    dlp: "2026-11-30",
    signals: [],
    registrations: [],
    organisation: "Synthetic audit",
    now: new Date("2026-12-23T00:00:00Z"),
  });

describe("valid suspected reports in PSURs", () => {
  it.each(["INTAKE", "TRIAGE", "CODING", "REVIEW", "QC", "REGULATORY_READY", "CLOSED"] as const)(
    "includes a valid report at %s without implying confirmed causality",
    (workflowStep) => {
      const result = facts([{ ...valid, workflowStep }]);
      expect(result.interval.total).toBe(1);
      expect(result.interval.unassessed).toBe(1);
      expect(result.signals).toEqual([]);
    },
  );
  it("requires all four minimum ICSR criteria even on a closed case", () => {
    const result = facts([{ ...withoutReporter, workflowStep: "CLOSED" }]);
    expect(result.interval.total).toBe(0);
    expect(result.excludedCases).toEqual([
      { caseId: valid.id, reasons: ["Identifiable reporter missing"], reviewed: false },
    ]);
  });
  it("rejects intake placeholders but accepts patient characteristics and reporter contact", () => {
    expect(
      caseScopeIssues({
        ...valid,
        patientIdentifier: "Unknown",
        reporter: { name: "Unknown reporter", qualification: "", country: "" },
      }),
    ).toHaveLength(2);
    expect(
      caseScopeIssues({
        ...valid,
        patientIdentifier: "Unknown",
        patient: { identifier: "Unknown", age: "34" },
        reporter: { name: "", contact: "synthetic@example.test", qualification: "", country: "" },
      }),
    ).toEqual([]);
  });
  it("excludes reviewer-adjudicated duplicates while retaining the exclusion", () => {
    const result = facts([valid, { ...valid, id: "DUPLICATE" }], ["DUPLICATE"]);
    expect(result.interval.total).toBe(1);
    expect(result.excludedCases).toMatchObject([{ caseId: "DUPLICATE", reviewed: true }]);
  });
  it("does not automatically exclude a suspected duplicate flag", () => {
    expect(facts([{ ...valid, flags: ["POSSIBLE_DUPLICATE"] }]).interval.total).toBe(1);
  });
  it("does not double-count repeated record IDs or future receipt dates", () => {
    const result = facts([valid, valid, { ...valid, id: "FUTURE", receivedDate: "2026-12-24" }]);
    expect(result.interval.total).toBe(1);
    expect(result.lateBreaking).toEqual([]);
    expect(result.excludedCases?.[0]?.caseId).toBe("FUTURE");
  });
  it("uses start-exclusive/DLP-inclusive receipt dates and separates late information", () => {
    const result = facts([
      { ...valid, id: "START", receivedDate: "2025-11-30" },
      { ...valid, id: "DLP", receivedDate: "2026-11-30" },
      { ...valid, id: "LATE", receivedDate: "2026-12-01" },
    ]);
    expect(result.interval.total).toBe(1);
    expect(result.cumulative.total).toBe(2);
    expect(result.lateBreaking.map((c) => c.caseId)).toEqual(["LATE"]);
  });
  it("rejects impossible receipt dates", () => {
    expect(caseScopeIssues({ ...valid, receivedDate: "2026-02-31" })).toContain(
      "Valid receipt date missing",
    );
  });
  it("identifies old closed-only snapshots for refresh", () => {
    const current = facts([valid]);
    expect(hasLegacyCaseScope(current)).toBe(false);
    expect(
      hasLegacyCaseScope({
        ...current,
        caseScopePolicy: "OLD",
        source: "1 closed and 1 manually included non-closed",
      }),
    ).toBe(true);
  });
  it("requires follow-up or a reviewed disposition before asserting a nil report", () => {
    const incomplete = withoutReporter;
    const draft = {
      id: "d",
      productId: "ngc",
      productName: "NGC",
      periodStart: "2025-11-30",
      dlp: "2026-11-30",
      intervalMonths: 12,
      status: "DRAFT",
      inputs: {},
      sections: {},
      createdBy: "Manager",
      createdAt: "",
      updatedAt: "",
      facts: facts([incomplete]),
    } satisfies PsurDraft;
    expect(
      presubmissionCheck(draft).find((c) => c.key === "CASE_SCOPE_RECONCILIATION")?.result,
    ).toBe("ACTION");
    expect(
      presubmissionCheck({ ...draft, facts: facts([incomplete], [valid.id]) }).find(
        (c) => c.key === "CASE_SCOPE_RECONCILIATION",
      )?.result,
    ).toBe("MANUAL");
  });
});
