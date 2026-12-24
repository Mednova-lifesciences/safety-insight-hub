import { describe, expect, it } from "vitest";
import { buildManagerDashboard, managerWeek } from "./pv-manager-dashboard";
import type { CaseSummary } from "@/types/pv";
import type { CatalogDrug } from "./api/products";
import type { QcRegister } from "./quality-control";

const today = "2026-12-24";
function report(id: string, workflowStep: CaseSummary["workflowStep"], receivedDate: string, branch?: string): CaseSummary {
  return {
    id, workflowStep, receivedDate, branch, dueDate: receivedDate, assignedTo: "PV coordinator",
    priority: "MEDIUM", seriousness: "SERIOUS", patientIdentifier: "fixture",
    product: "Test Product", reaction: "Rash", outcome: "UNKNOWN", source: "MANUAL", flags: [],
  };
}
function product(id: string, dlp: string, ownBrand = true): CatalogDrug {
  return {
    id, name: id, ownBrand,
    psur: { intervalMonths: 12, ibdUnavailableReason: "NIL", manualPeriod: {
      startDate: "2025-" + dlp.slice(5, 8) + "01",
      dlp,
      rationale: "Test period",
    } },
  };
}

describe("live PV Manager dashboard calculations", () => {
  it("counts an open case once and keeps regulatory-ready cases out of the deadline calendar", () => {
    const model = buildManagerDashboard([
      report("review", "REVIEW", "2026-12-09", "Lagos"),
      report("coding", "CODING", "2026-12-10", "Lagos"),
      report("ready", "REGULATORY_READY", "2026-12-09", "Abuja"),
      report("closed", "CLOSED", "2026-12-09", "Ibadan"),
    ], [], undefined, [], today);
    expect(model.openCount).toBe(3);
    expect(model.reviewCount).toBe(1);
    expect(model.reviewDue).toBe(1);
    expect(model.branchCount).toBe(2);
    expect(model.stages.map(x => x.items.length)).toEqual([1,1,1]);
    expect(model.deadlines.map(d => d.id)).toEqual(["review", "coding"]);
    expect(model.priorityQueue[0]?.id).toBe("review");
  });

  it("counts open QC tasks without assuming their creation date is a deadline", () => {
    const data: QcRegister = {
      entries: [{ id: "entry", kind: "JOURNAL", reference: "J-1", title: "Journal", reviewer_id: "reviewer",
        processed_on: today, threshold: 10, created_at: today }],
      tasks: [
        { id: "pending", entry_id: "entry", created_at: today, trigger_reason: "review pending" },
        { id: "finished", entry_id: "entry", created_at: today, trigger_reason: "review completed" },
      ],
      reviews: [{ id: "review", task_id: "finished", reviewer_id: "second", outcome: "CORRECTIONS_REQUIRED",
        checks: {}, findings: "Review complete", created_at: today }],
      staff: [],
    };
    const model = buildManagerDashboard([], [], data, [], today);
    expect(model.qcPending).toBe(1);
    expect(model.priorityQueue).toMatchObject([{ id: "pending", reference: "J-1", kind: "qc" }]);
    expect(model.deadlines).toEqual([]);
  });

  it("uses the PSUR calendar and distinguishes upcoming, overdue, incomplete and other-holder products", () => {
    const own = (id: string, startDate: string, dlp: string, ownBrand = true): CatalogDrug => ({
      ...product(id, dlp, ownBrand),
      psur: { intervalMonths: 12, ibdUnavailableReason: "NIL", manualPeriod: { startDate, dlp, rationale: "Test" } },
    });
    const model = buildManagerDashboard([], [
      own("soon", "2024-11-02", "2025-11-01"),
      own("late", "2024-01-02", "2025-01-01"),
      own("other holder", "2024-11-02", "2025-11-01", false),
      { id: "incomplete", name: "Incomplete", ownBrand: true },
    ], undefined, [], "2026-01-02");
    expect(model.psurDue).toBe(1);
    expect(model.psurOverdue).toBe(1);
    expect(model.psurUnscheduled).toBe(1);
    expect(model.upcoming).toEqual([{
      kind: "psur", id: "soon", date: "2026-01-10", title: "soon", label: "PSUR submission deadline",
    }]);
  });

  it("keeps expiry and commitment notices and shows Monday through Sunday across a year boundary", () => {
    const model = buildManagerDashboard([], [], undefined, [{
      id: "reg", productName: "Test registration", registrationNumber: "NG-1", status: "ACTIVE",
      expiryDate: "2026-12-24", variations: [], commitments: [],
    }], today);
    expect(model.deadlines[0]).toMatchObject({ kind: "registration", id: "reg:expiry", date: today });
    expect(managerWeek("2026-01-01")).toEqual([
      "2025-12-29", "2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04",
    ]);
  });
});
