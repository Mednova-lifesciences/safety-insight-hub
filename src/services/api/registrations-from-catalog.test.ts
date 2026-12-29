import { describe, expect, it } from "vitest";
import type { CatalogDrug } from "./products";
import {
  allAlerts,
  catalogDifference,
  withCatalogRegistrations,
  type Registration,
} from "./registrations";

const drug = (over: Partial<CatalogDrug> = {}): CatalogDrug => ({
  id: "d1",
  name: "Febrilax",
  ownBrand: true,
  nafdacRegistrationNumber: "Z9-0002",
  approvalDate: "2022-01-31",
  expiryDate: "2027-01-30",
  ...over,
});
const saved = (over: Partial<Registration> = {}): Registration => ({
  id: "r1",
  productId: "d1",
  productName: "Febrilax",
  registrationNumber: "Z9-0002",
  expiryDate: "2027-01-30",
  status: "ACTIVE",
  variations: [],
  commitments: [],
  ...over,
});

describe("withCatalogRegistrations", () => {
  it("shows an approved certificate and alerts on its expiry", () => {
    const rows = withCatalogRegistrations([], [drug()]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      registrationNumber: "Z9-0002",
      issueDate: "2022-01-31",
      displaySource: "CATALOG",
    });
    expect(allAlerts(rows, "2026-12-29")).toHaveLength(1);
  });

  it("never doubles up or overrides a saved entry", () => {
    expect(withCatalogRegistrations([saved()], [drug()])).toEqual([saved()]);
    expect(
      withCatalogRegistrations([saved({ productId: undefined, productName: " febrilax " })], [
        drug({ nafdacRegistrationNumber: "Z9-9999" }),
      ]),
    ).toHaveLength(1);
  });

  it("does not bring a withdrawn number back", () => {
    expect(withCatalogRegistrations([saved({ status: "WITHDRAWN" })], [drug()])).toHaveLength(1);
  });

  it("ignores other companies' drugs and drugs with no number", () => {
    expect(withCatalogRegistrations([], [drug({ ownBrand: false })])).toEqual([]);
    expect(withCatalogRegistrations([], [drug({ nafdacRegistrationNumber: " " })])).toEqual([]);
  });
});

describe("catalogDifference", () => {
  it("points out a renewed certificate", () => {
    expect(catalogDifference(saved(), [drug({ expiryDate: "2032-01-30" })])).toBe(
      "expiry 2032-01-30",
    );
    expect(catalogDifference(saved(), [drug()])).toBeUndefined();
  });
});
