import { describe, expect, it } from "vitest";
import type { Registration } from "@/services/api/registrations";
import { demoProducts } from "./dataset";
import { oxusCalendarCatalog, registrationsForDisplay } from "./oxus-regulatory-presentation";
import { buildCalendar } from "@/services/psur/own-brand-calendar";

describe("registrationsForDisplay", () => {
  it("uses catalog registration data and retires stale active demo rows in the presentation", () => {
    const saved: Registration[] = [
      {
        id: "old-reg",
        productName: "Old demo drug",
        registrationNumber: "OLD-001",
        status: "ACTIVE",
        variations: [],
        commitments: [],
      },
    ];

    const result = registrationsForDisplay(saved, demoProducts);
    const current = result.filter((registration) => registration.status === "ACTIVE");
    const retired = result.find((registration) => registration.id === "old-reg");

    expect(current).toHaveLength(7);
    expect(
      current.find((registration) => registration.registrationNumber === "A4-100486"),
    ).toMatchObject({
      registrationNumber: "A4-100486",
      issueDate: "2023-07-27",
      expiryDate: "2028-07-26",
      displaySource: "CATALOG",
    });
    expect(retired?.status).toBe("WITHDRAWN");
  });

  it("preserves a saved active registration for a current Oxus number", () => {
    const saved: Registration[] = [
      {
        id: "saved-reg",
        productName: "Saved Abacavir registration",
        registrationNumber: "A4-101566",
        status: "ACTIVE",
        renewalSubmittedOn: "2026-10-01",
        variations: [],
        commitments: [],
      },
    ];

    const current = registrationsForDisplay(saved, demoProducts).filter(
      (registration) => registration.status === "ACTIVE",
    );

    expect(
      current.find((registration) => registration.registrationNumber === "A4-101566"),
    ).toMatchObject({
      id: "saved-reg",
      renewalSubmittedOn: "2026-10-01",
    });
  });
});

describe("oxusCalendarCatalog", () => {
  it("shows all Oxus products as own-brand and supplies three explicitly illustrative schedules", () => {
    const catalog = oxusCalendarCatalog(demoProducts, [], "2026-12-16");
    const oxus = catalog.filter((product) => product.nafdacRegistrationNumber);
    const scheduled = oxus.filter((product) => product.psurScheduleSource === "ILLUSTRATIVE");

    expect(oxus).toHaveLength(7);
    expect(oxus.every((product) => product.ownBrand)).toBe(true);
    expect(scheduled.map((product) => product.nafdacRegistrationNumber).sort()).toEqual([
      "A4-100884",
      "A4-101566",
      "C4-1704",
    ]);
    expect(scheduled[0]?.psur?.manualPeriod?.rationale).toContain("Illustrative demo schedule");
    expect(buildCalendar(catalog, "2026-12-16")).toHaveLength(7);
  });

  it("anchors Abacavir to a valid matching saved draft instead of sample dates", () => {
    const abacavir = demoProducts.find(
      (product) => product.nafdacRegistrationNumber === "A4-101566",
    )!;
    const catalog = oxusCalendarCatalog(
      demoProducts,
      [
        {
          productId: abacavir.id,
          productName: abacavir.name,
          periodStart: "2025-01-01",
          dlp: "2026-01-01",
          intervalMonths: 12,
        },
      ],
      "2026-12-16",
    );
    const product = catalog.find((item) => item.id === abacavir.id);

    expect(product?.psur).toMatchObject({ intervalMonths: 12, lastDlp: "2025-01-01" });
    expect(product?.psurScheduleSource).toBe("EXISTING_DRAFT");
    expect(product?.psur?.manualPeriod).toBeUndefined();
  });

  it("labels explicitly synthetic schedules for non-Oxus products as illustrative", () => {
    const elbeProduct = {
      ...demoProducts[0]!,
      id: "elbe-demo-product",
      nafdacRegistrationNumber: undefined,
      ownBrand: true,
      psur: {
        intervalMonths: 12,
        ibdUnavailableReason: "SYNTHETIC DEMONSTRATION — no verified IBD supplied",
        manualPeriod: {
          startDate: "2026-01-01",
          dlp: "2026-12-31",
          rationale: "Synthetic demonstration schedule; no verified regulatory IBD or DLP.",
        },
      },
    };

    const [product] = oxusCalendarCatalog([elbeProduct], [], "2026-12-17");

    expect(product).toMatchObject({
      id: "elbe-demo-product",
      psurScheduleSource: "ILLUSTRATIVE",
      psur: { manualPeriod: { dlp: "2026-12-31" } },
    });
  });
});
