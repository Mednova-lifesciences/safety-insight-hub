import type { CatalogDrug } from "@/services/api/products";
import { withCatalogRegistrations, type Registration } from "@/services/api/registrations";
import { addMonthsIso } from "@/services/psur/own-brand-calendar";

const OXUS_REGISTRATIONS = new Set([
  "A4-100486",
  "A4-100887",
  "A4-100885",
  "A4-100886",
  "A4-100884",
  "C4-1704",
  "A4-101566",
]);

const OXUS_DEMO_SCHEDULES = new Set(["A4-101566", "A4-100884", "C4-1704"]);
const normalize = (value: string | undefined) => (value ?? "").trim().toLowerCase();

export function registrationsForDisplay(
  saved: Registration[],
  catalog: CatalogDrug[],
): Registration[] {
  const oxusProducts = catalog.filter(
    (product) =>
      product.nafdacRegistrationNumber && OXUS_REGISTRATIONS.has(product.nafdacRegistrationNumber),
  );
  if (oxusProducts.length === 0) return withCatalogRegistrations(saved, catalog);

  const activeByNumber = new Map(
    saved
      .filter(
        (registration) =>
          registration.status === "ACTIVE" &&
          OXUS_REGISTRATIONS.has(registration.registrationNumber),
      )
      .map((registration) => [registration.registrationNumber, registration]),
  );
  const currentNumbers = new Set(oxusProducts.map((product) => product.nafdacRegistrationNumber));
  const current = oxusProducts.map((product): Registration => {
    const number = product.nafdacRegistrationNumber!;
    const persisted = activeByNumber.get(number);
    if (persisted) return persisted;

    return {
      id: `catalog-${product.id}`,
      productName: product.name,
      productId: product.id,
      registrationNumber: number,
      holder: product.holder ?? "Oxus Pharma Ltd",
      issueDate: product.approvalDate,
      expiryDate: product.expiryDate,
      status: "ACTIVE",
      variations: [],
      commitments: [],
      sourceUrl: product.sourceUrl,
      displaySource: "CATALOG",
      notes:
        "Displayed from the NAFDAC product catalog because the registration register has not synced.",
    };
  });
  const retired = saved
    .filter((registration) => !currentNumbers.has(registration.registrationNumber))
    .map((registration) =>
      registration.status === "ACTIVE"
        ? {
            ...registration,
            status: "WITHDRAWN" as const,
            notes: [
              registration.notes,
              "Hidden from the active Oxus demo portfolio; the current catalog portfolio is shown above.",
            ]
              .filter(Boolean)
              .join("\n"),
          }
        : registration,
    );

  return withCatalogRegistrations([...current, ...retired], catalog).sort((a, b) =>
    a.productName.localeCompare(b.productName),
  );
}

interface DraftSchedule {
  productId?: string | undefined;
  productName?: string | undefined;
  periodStart?: string | undefined;
  dlp?: string | undefined;
  intervalMonths?: number | undefined;
  ibd?: string | undefined;
  ibdUnavailableReason?: string | undefined;
  status?: string | undefined;
}

function draftForProduct(product: CatalogDrug, drafts: DraftSchedule[]): DraftSchedule | undefined {
  return drafts.find(
    (draft) =>
      normalize(draft.status) !== "archived" &&
      (draft.productId === product.id ||
        (!!draft.productName && normalize(draft.productName) === normalize(product.name))) &&
      !!draft.periodStart &&
      !!draft.dlp &&
      !!draft.intervalMonths &&
      addMonthsIso(draft.periodStart, draft.intervalMonths) === draft.dlp,
  );
}

export function oxusCalendarCatalog(
  catalog: CatalogDrug[],
  drafts: DraftSchedule[],
  today: string,
): CatalogDrug[] {
  const year = today.slice(0, 4);
  return catalog.map((product) => {
    const number = product.nafdacRegistrationNumber;
    if (!number || !OXUS_REGISTRATIONS.has(number)) {
      const rationale = product.psur?.manualPeriod?.rationale?.toLowerCase() ?? "";
      return rationale.includes("synthetic demonstration schedule")
        ? { ...product, psurScheduleSource: "ILLUSTRATIVE" }
        : product;
    }

    const normalizedProduct = {
      ...product,
      holder: product.holder ?? "Oxus Pharma Ltd",
      ownBrand: true,
    };
    const draft = number === "A4-101566" ? draftForProduct(product, drafts) : undefined;
    const hasSchedule =
      !!product.psur?.intervalMonths &&
      !!(product.psur.ibd || product.psur.lastDlp || product.psur.manualPeriod);

    if (hasSchedule) {
      const illustrative = product.psur?.manualPeriod?.rationale
        ?.toLowerCase()
        .includes("illustrative demo schedule");
      return {
        ...normalizedProduct,
        psurScheduleSource: illustrative
          ? "ILLUSTRATIVE"
          : draft &&
              product.psur?.intervalMonths === draft.intervalMonths &&
              product.psur?.lastDlp === draft.periodStart
            ? "EXISTING_DRAFT"
            : product.psurScheduleSource,
      };
    }

    if (draft && draft.intervalMonths && draft.periodStart) {
      return {
        ...normalizedProduct,
        psur: {
          ...product.psur,
          intervalMonths: draft.intervalMonths,
          lastDlp: draft.periodStart,
          ibd: draft.ibd,
          ibdUnavailableReason: draft.ibdUnavailableReason,
        },
        psurScheduleSource: "EXISTING_DRAFT",
      };
    }

    if (!OXUS_DEMO_SCHEDULES.has(number)) return normalizedProduct;

    return {
      ...normalizedProduct,
      psur: {
        ...product.psur,
        intervalMonths: 12,
        ibdUnavailableReason:
          "No verified IBD or prior DLP is available in this demo catalog. Verify this illustrative schedule before operational use.",
        manualPeriod: {
          startDate: `${year}-01-01`,
          dlp: `${year}-12-31`,
          rationale:
            "Illustrative demo schedule chosen for presentation only; verify the IBD, interval, and prior DLP before operational use.",
        },
      },
      psurScheduleSource: "ILLUSTRATIVE",
    };
  });
}
