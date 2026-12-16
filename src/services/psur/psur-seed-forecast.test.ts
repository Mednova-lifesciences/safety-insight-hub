import { describe, expect, it } from "vitest";
import type { PsurDocumentSummary } from "@/types/pv";
// The demo PSURs are generated from this same builder (scripts/seed).
import { buildPsurSeed } from "../../../scripts/seed/psur-seed-data.mjs";
import { forecastPsurs } from "./psur-calendar";

describe("the synthetic demo PSURs", () => {
  for (const day of ["2026-10-29", "2026-11-01", "2027-02-15"]) {
    it(`paint the intended picture on ${day}`, () => {
      const today = new Date(`${day}T00:00:00Z`);
      const docs = buildPsurSeed(today) as unknown as PsurDocumentSummary[];
      expect(docs.length).toBeGreaterThanOrEqual(8);
      expect(new Set(docs.map((d) => d.mah)).size).toBe(1);
      expect(new Set(docs.map((d) => d.mah)).has("Oxus Pharma Ltd")).toBe(true);
      const byProduct = Object.fromEntries(forecastPsurs(docs, today).map((f) => [f.product, f]));
      expect(byProduct["Artesunate 100 mg + Amodiaquine 270 mg Tablets"]!.status).toBe("OVERDUE");
      expect(byProduct["Dolutegravir 50 mg Tablets"]!.status).toBe("DUE_NOW");
      const combination = byProduct["Dolutegravir 50 mg / Lamivudine 300 mg / Tenofovir Disoproxil Fumarate 300 mg Tablets"]!;
      expect(combination.status).toBe("DUE_IN");
      expect(combination.nextDlpSource).toBe("RECORDED");
      expect(byProduct["Rifampicin 150 mg + Isoniazid 75 mg + Pyrazinamide 400 mg + Ethambutol 275 mg Tablets USP"]!.status).toBe("CANNOT_FORECAST");
      expect(byProduct["Artesunate 100 mg + Amodiaquine 270 mg Tablets"]!.mahHistory).toEqual({
        late: 2,
        assessed: 8,
      });
    });
  }
});
