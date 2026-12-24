import { describe, expect, it } from "vitest";
import {
  addMonthsIso,
  buildCalendar,
  calendarEntry,
  casesInPeriod,
  lineListingCsv,
  windowDaysFor,
} from "./own-brand-calendar";
import type { CatalogDrug } from "@/services/api/products";
import type { CaseRecord } from "./draft/facts";

const drug = (psur: CatalogDrug["psur"], extra: Partial<CatalogDrug> = {}): CatalogDrug => ({
  id: "d1",
  name: "Modia Paracetamol",
  ownBrand: true,
  psur,
  ...extra,
});

describe("addMonthsIso", () => {
  it("adds months and clamps to the month's last day", () => {
    expect(addMonthsIso("2026-01-15", 6)).toBe("2026-07-15");
    expect(addMonthsIso("2025-08-31", 6)).toBe("2026-02-28");
    expect(addMonthsIso("2026-11-30", 36)).toBe("2029-11-30");
    expect(addMonthsIso("2026-07-15", -6)).toBe("2026-01-15");
    expect(addMonthsIso("bad", 6)).toBeUndefined();
  });
});

describe("windowDaysFor", () => {
  it("uses 70 days up to 12 months and 90 beyond", () => {
    expect(windowDaysFor(6)).toBe(70);
    expect(windowDaysFor(12)).toBe(70);
    expect(windowDaysFor(36)).toBe(90);
    expect(windowDaysFor(60)).toBe(90);
  });
});

describe("calendarEntry", () => {
  it("is not set up without an interval or any date", () => {
    expect(calendarEntry(drug(undefined), "2026-11-03").status).toBe("NOT_SET_UP");
    expect(calendarEntry(drug({ intervalMonths: 6 }), "2026-11-03").status).toBe("NOT_SET_UP");
  });

  it("follows the last DLP by one interval", () => {
    const e = calendarEntry(drug({ intervalMonths: 6, lastDlp: "2026-06-30" }), "2026-11-03");
    expect(e).toMatchObject({
      periodStart: "2026-06-30",
      nextDlp: "2026-12-30",
      deadline: "2027-03-10",
      windowDays: 70,
      status: "UPCOMING",
      fromBirthDate: false,
    });
  });

  it("is in preparation once the data is locked, due soon within 30 days, then overdue", () => {
    const d = drug({ intervalMonths: 12, lastDlp: "2025-09-30" });
    // DLP 2026-09-30, deadline 2026-12-09
    expect(calendarEntry(d, "2026-10-15").status).toBe("IN_PREPARATION");
    expect(calendarEntry(d, "2026-11-20").status).toBe("DUE_SOON");
    const late = calendarEntry(d, "2026-12-12");
    expect(late.status).toBe("OVERDUE");
    expect(late.label).toBe("Overdue by 3 day(s)");
  });

  it("works from the birth date when no PSUR has been recorded", () => {
    const e = calendarEntry(drug({ intervalMonths: 6, ibd: "2024-03-01" }), "2026-11-03");
    // anniversaries: …2026-09-01 (deadline 2026-11-10, not passed) → that one
    expect(e).toMatchObject({ nextDlp: "2026-09-01", deadline: "2026-11-10", fromBirthDate: true });
    expect(e.status).toBe("DUE_SOON");
  });

  it("uses a five-year manual period when the source records no IBD", () => {
    const e = calendarEntry(
      drug({
        intervalMonths: 60,
        ibdUnavailableReason: "The supplied report records the IBD as NIL.",
        manualPeriod: {
          startDate: "2019-01-31",
          dlp: "2024-01-30",
          rationale: "Manually anchored from the supplied report.",
        },
      }),
      "2024-02-01",
    );
    expect(e).toMatchObject({
      periodStart: "2019-01-30",
      nextDlp: "2024-01-30",
      fromBirthDate: false,
      fromManualPeriod: true,
      status: "IN_PREPARATION",
    });
  });

  it("rejects manual periods without an IBD basis or matching interval", () => {
    const missingBasis = drug({
      intervalMonths: 60,
      manualPeriod: {
        startDate: "2019-01-31",
        dlp: "2024-01-30",
        rationale: "Manual dates.",
      },
    });
    expect(calendarEntry(missingBasis, "2024-02-01").status).toBe("NOT_SET_UP");

    const mismatchedPeriod = drug({
      intervalMonths: 60,
      ibdUnavailableReason: "The supplied report records the IBD as NIL.",
      manualPeriod: {
        startDate: "2019-02-01",
        dlp: "2024-01-30",
        rationale: "Manual dates.",
      },
    });
    expect(calendarEntry(mismatchedPeriod, "2024-02-01").status).toBe("NOT_SET_UP");
  });
});

describe("buildCalendar", () => {
  it("lists own brands only, most urgent first", () => {
    const catalog: CatalogDrug[] = [
      drug(undefined, { id: "a", name: "A not set up" }),
      drug({ intervalMonths: 12, lastDlp: "2025-06-30" }, { id: "b", name: "B overdue" }),
      { id: "c", name: "C third party", holder: "Other" },
      drug({ intervalMonths: 6, lastDlp: "2026-06-30" }, { id: "d", name: "D upcoming" }),
    ];
    expect(buildCalendar(catalog, "2026-11-03").map((e) => e.drug.id)).toEqual(["b", "d", "a"]);
  });
});

const kase = (id: string, receivedDate: string, extra: Partial<CaseRecord> = {}): CaseRecord => ({
  id,
  patientIdentifier: "P",
  reporter: { name: "Test reporter", qualification: "Pharmacist", country: "Nigeria" },
  product: "Modia Paracetamol",
  reaction: "Rash, itchy",
  seriousness: "NON_SERIOUS",
  outcome: "RECOVERED",
  workflowStep: "CLOSED",
  assignedTo: "x",
  receivedDate,
  dueDate: receivedDate,
  priority: "LOW",
  flags: [],
  source: "MANUAL",
  ...extra,
});

describe("casesInPeriod", () => {
  it("includes valid open and closed product reports within the period", () => {
    const rows = [
      kase("1", "2026-06-30"),
      kase("2", "2026-07-01"),
      kase("3", "2026-12-30"),
      kase("4", "2026-12-31"),
      kase("5", "2026-08-01", { product: "Other" }),
      kase("6", "2026-08-01", { product: "Renamed", productId: "d1" }),
      kase("7", "2026-08-01", { productId: "other-id" }),
      kase("8", "2026-08-01", { workflowStep: "REVIEW" }),
      kase("9", "2026-08-01", { reporter: { name: "Unknown", qualification: "", country: "" } }),
    ];
    const got = casesInPeriod(rows, drug({}), "2026-06-30", "2026-12-30").map((c) => c.id);
    expect(got).toEqual(["2", "6", "8", "3"]);
  });
});

describe("lineListingCsv", () => {
  it("quotes cells that contain commas", () => {
    const csv = lineListingCsv([kase("1", "2026-07-01")]);
    expect(csv.split("\n")[0]).toMatch(/^Case ID,Received,Product,Reaction/);
    expect(csv).toContain('"Rash, itchy"');
  });
});
