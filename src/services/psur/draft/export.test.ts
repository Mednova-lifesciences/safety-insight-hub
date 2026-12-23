import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildDraftDocx } from "./draft-docx";
import { presubmissionCheck, presubmissionSummary } from "./presubmission";
import { buildDraftFacts } from "./facts";
import { INPUTS, SECTIONS, type InputKey } from "./template";
import { draftReadiness } from "./status";
import type { PsurDraft } from "./drafts";

const facts = buildDraftFacts({
  drug: { id: "d1", name: "Paracetamol", ownBrand: true },
  periodStart: "2025-08-31",
  dlp: "2026-08-31",
  cases: [],
  signals: [
    {
      id: "l",
      reference: "L",
      product: "Paracetamol",
      reaction: "Liver injury",
      detectionMethod: "Literature",
      detectionPeriod: "2026",
      caseCount: 0,
      statistic: [],
      supportingCaseIds: [],
      status: "POTENTIAL",
      literature: {
        articleId: "a",
        publication: "Journal X",
        headline: "SECRET-AID-HEADLINE",
        publicationDate: "2026-01-01",
        author: "A",
        keywords: [],
        contextSnippet: "",
        riskLevel: "LOW",
      },
    },
  ],
  registrations: [],
  organisation: "Demo",
  now: new Date("2026-09-10T00:00:00Z"),
});

const base: PsurDraft = {
  id: "x",
  productId: "d1",
  productName: "Paracetamol",
  periodStart: "2025-08-31",
  dlp: "2026-08-31",
  intervalMonths: 12,
  ibd: "2019-08-31",
  status: "DRAFT",
  inputs: {},
  sections: {},
  facts,
  createdBy: "x",
  createdAt: "",
  updatedAt: "",
};

function complete(): PsurDraft {
  const inputs = Object.fromEntries(
    (Object.keys(INPUTS) as InputKey[]).map((k) => [k, `Author text for ${k}`]),
  ) as Record<InputKey, string>;
  inputs.conclusionsActions = "The benefit-risk balance remains favourable.";
  inputs.strengthsAndForms = "Paracetamol 500 mg tablets";
  const sections = Object.fromEntries(
    SECTIONS.map((s) => [
      s.id,
      s.naAllowed
        ? { notApplicable: { reason: `Not applicable reason ${s.id}` } }
        : { reviewed: { by: "QPPV", at: "2026-09-10T00:00:00Z" } },
    ]),
  );
  return { ...base, inputs, sections };
}

async function docText(d: PsurDraft, v: "working" | "clean") {
  const buf = await (await buildDraftDocx(d, v)).arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  return (await zip.file("word/document.xml")!.async("string")).replace(
    /<[^>]+>/g,
    "",
  );
}

describe("Word export", () => {
  it("uses the master cover, exact nine table grids, section margins, live page fields and SmPC position", async () => {
    const d = complete();
    d.inputs.compositionRows = "Paracetamol | 500 mg | analgesic";
    d.inputs.annualExposureRows = "2026 | 1000 units | 500–1000";
    d.inputs.rsiSummaryRows = "Indication | approved indication (4.1)";
    d.inputs.rsiReactionRows = "Skin disorders | Rash | uncommon";
    d.inputs.rsiFullText = "1. Name of medicinal product\nParacetamol";
    const blob = await buildDraftDocx(d, "working");
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file("word/document.xml")!.async("string");
    const footer = await zip.file("word/footer1.xml")!.async("string");
    const header = await zip.file("word/header1.xml")!.async("string");
    expect(xml.match(/<w:tbl>/g)).toHaveLength(9);
    expect(xml.match(/<w:sectPr(?:\s|>)/g)).toHaveLength(2);
    expect(xml).toContain('w:top="1500" w:right="1160"');
    expect(xml).toContain('w:top="1440" w:right="1440"');
    expect(xml).toContain(
      "Table 3. Annual sales and estimated patient exposure",
    );
    expect(xml).toContain("500–1000");
    expect(xml).toContain("1. Name of medicinal product");
    expect(
      xml.lastIndexOf("SUMMARY OF PRODUCT CHARACTERISTICS (SmPC)"),
    ).toBeLessThan(xml.lastIndexOf("20. REFERENCES"));
    expect(footer).toContain(" NUMPAGES ");
    expect(footer).toContain(" PAGE ");
    expect(header).toContain(
      "Reporting Period: 1 September 2025 to 31 August 2026",
    );
    expect(xml).not.toContain("Sygen");
    expect(xml).not.toContain("NGC EXPECTORANT");
    expect(xml).not.toContain("110,500");
    expect(
      Object.keys(zip.files).some((n) => n.startsWith("word/media/")),
    ).toBe(false);
  });

  it("exports recorded signal assessments with source and unconfirmed-candidate status", async () => {
    const d = complete();
    d.facts = {
      ...facts,
      signals: [
        {
          ...facts.signals[0]!,
          reference: "SIG-EXPORT",
          status: "POTENTIAL",
          reviewer: "PV Manager",
          rationale: "Further assessment requested after reviewing the source.",
          sourceUrl: "https://example.org/signal-source",
        },
      ],
    };
    const text = await docText(d, "working");
    expect(text).toContain("Recorded signal candidates and assessments");
    expect(text).toContain("SIG-EXPORT");
    expect(text).toContain("PV Manager");
    expect(text).toContain(
      "Further assessment requested after reviewing the source.",
    );
    expect(text).toContain("Potential candidate (unconfirmed)");
    expect(text).toContain("https://example.org/signal-source");
  });
  it("exports signals when the detection period is not recorded", async () => {
    const missingPeriodFacts = buildDraftFacts({
      drug: { id: "d1", name: "Paracetamol", ownBrand: true },
      periodStart: "2025-08-31",
      dlp: "2026-08-31",
      cases: [],
      signals: [
        {
          id: "s",
          reference: "S",
          product: "Paracetamol",
          reaction: "Liver injury",
          detectionMethod: "Signal review",
          caseCount: 0,
          statistic: [],
          supportingCaseIds: [],
          status: "POTENTIAL",
        },
      ],
      registrations: [],
      organisation: "Demo",
      now: new Date("2026-09-10T00:00:00Z"),
    });

    expect(missingPeriodFacts.signals[0]?.detectionPeriod).toBe("Not recorded");
    const legacyFacts = {
      ...facts,
      signals: facts.signals.map((signal) => {
        const legacySignal = { ...signal };
        delete legacySignal.detectionPeriod;
        return legacySignal;
      }),
    };
    const text = await docText({ ...base, facts: legacyFacts }, "working");
    expect(text).toContain("Not recorded");
  }, 20_000);

  it("builds a working draft at any stage, with placeholders and aids", async () => {
    const t = await docText(base, "working");
    expect(t).toContain("WORKING DRAFT");
    expect(t).toContain("Evidence basis and review limits");
    expect(t).toMatch(/saved author inputs/);
    expect(t).toContain("TO BE COMPLETED BY AUTHOR");
    expect(t).toContain("SECRET-AID-HEADLINE");
    expect(t).toContain("20. REFERENCES");
    expect(t).toContain("APPENDICES");
    expect(t).not.toContain("21. APPENDICES");
    expect(t).not.toContain(
      "Response to Previous NAFDAC Queries and Commitments",
    );
    expect(t).toContain("LIST OF TABLES");
    expect(t).toContain("LIST OF FIGURES");
    expect(t).toContain("NAME AND CONTACT DETAILS OF THE QPPV");
    expect(t).toContain("Closed Signal");
    expect(t).toContain(
      "Safety Concerns at the Beginning of the Reporting Interval",
    );
    expect(t).toContain("Updated Safety Concerns");
    expect(t.indexOf("TABLE OF CONTENTS")).toBeLessThan(
      t.indexOf("EXECUTIVE SUMMARY"),
    );
    for (const section of SECTIONS) {
      for (const subsection of section.subsections ?? []) {
        expect(t).toContain(`${subsection.number}. ${subsection.title}`);
      }
    }
    expect(t).toContain(
      "Appendix VI: List of the Sources of Information Used to Prepare the PSUR",
    );
  }, 20_000);

  it("refuses the clean draft until every section is done", () => {
    expect(() => buildDraftDocx(base, "clean")).toThrow(/every report section/);
  });

  it("prints the clean draft without placeholders, origin tags or author aids", async () => {
    const d = complete();
    expect(draftReadiness(d).cleanAllowed).toBe(true);
    const t = await docText(d, "clean");
    expect(t).not.toContain("TO BE COMPLETED");
    expect(t).not.toContain("[from records]");
    expect(t).not.toContain("[author]");
    expect(t).not.toContain("SECRET-AID-HEADLINE");
    expect(t).not.toContain("WORKING DRAFT");
    expect(t).toContain("Author text for worldwideStatus");
    expect(t).toContain("Author text for references");
    expect(t).toContain("Not applicable reason S7");
    expect(t).toContain("No matching cases are present");
    for (const s of SECTIONS.filter((x) => x.number)) {
      expect(t).toContain(`${s.number}. ${s.title.toUpperCase()}`);
    }
  }, 20_000);

  it("does not require or export sections outside the supplied template", () => {
    const d = complete();
    d.inputs.previousQueries = "";
    d.sections.COVER_LETTER = {};
    d.sections.QUERY_RESPONSE = {};

    expect(draftReadiness(d).cleanAllowed).toBe(true);
    expect(draftReadiness(d).blocking).not.toContain("COVER_LETTER");
    expect(draftReadiness(d).blocking).not.toContain("QUERY_RESPONSE");
  });
  it("blocks clean export while excluded intake records have no reviewed disposition", () => {
    const d = complete();
    d.facts = { ...facts, excludedCases: [{ caseId: "INCOMPLETE", reasons: ["Identifiable reporter missing"], reviewed: false }] };
    expect(draftReadiness(d).cleanAllowed).toBe(false);
    expect(() => buildDraftDocx(d, "clean")).toThrow();
    d.facts.excludedCases![0]!.reviewed = true;
    expect(draftReadiness(d).cleanAllowed).toBe(true);
  });

  it("uses the chosen product, interval and database snapshot rather than NGC example facts", async () => {
    const otherFacts = buildDraftFacts({
      drug: { id: "d2", name: "Ibuprofen", ownBrand: true },
      periodStart: "2026-01-31",
      dlp: "2026-07-31",
      cases: [],
      signals: [],
      registrations: [],
      organisation: "Other organisation",
      now: new Date("2026-08-01T00:00:00Z"),
    });
    const otherDraft: PsurDraft = {
      ...complete(),
      inputs: {
        ...complete().inputs,
        strengthsAndForms: "Ibuprofen 200 mg tablets",
      },
      productId: "d2",
      productName: "Ibuprofen",
      periodStart: "2026-01-31",
      dlp: "2026-07-31",
      intervalMonths: 6,
      facts: otherFacts,
    };

    const text = await docText(otherDraft, "working");
    expect(text).toContain("Ibuprofen");
    expect(text).toContain("1 February 2026 to 31 July 2026");
    expect(text).toContain("Other organisation safety database");
    expect(text).toContain("Case inclusion: cases in Closed workflow status");
    expect(text).not.toContain("NGC Expectorant");
    expect(text).not.toContain("Paracetamol");
  }, 20_000);
});

describe("pre-submission check", () => {
  it("lists the 16 screening items in order, then the Nigerian requirements", () => {
    const items = presubmissionCheck(base, "2026-09-10");
    expect(items.slice(0, 16).map((i) => i.number)).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 1),
    );
    expect(items.slice(16).map((i) => i.key)).toEqual([
      "NIGERIAN_EXPOSURE",
      "NIGERIAN_CASES",
      "NIGERIAN_RECONCILIATION",
      "BENEFIT_RISK_STATED",
      "CASE_SCOPE_RECONCILIATION",
      "DATA_FATAL_NOT_SERIOUS",
      "DATA_CODED",
      "DATA_SOC",
      "DATA_ONSET_DATES",
    ]);
  });

  it("asks for action on everything the author has not supplied", () => {
    const sum = presubmissionSummary(presubmissionCheck(base, "2026-09-10"));
    expect(sum.action).toBeGreaterThan(8);
  });

  it("leaves only pass or by-hand items for a complete, on-time draft", () => {
    const items = presubmissionCheck(complete(), "2026-09-10");
    expect(items.filter((i) => i.result === "ACTION")).toEqual([]);
    expect(
      items.find((i) => i.key === "IBD_AND_FIRST_REGISTRATION_STATED")?.result,
    ).toBe("PASS");
    expect(
      items.find((i) => i.key === "PDF_OPENS_AND_FOLLOWS_TEMPLATE")?.result,
    ).toBe("MANUAL");
  });

  it("flags a late submission and a DLP off the IBD anniversary", () => {
    const late = presubmissionCheck(complete(), "2026-11-20");
    expect(
      late.find((i) => i.key === "RECEIVED_WITHIN_TIMEFRAME"),
    ).toMatchObject({
      result: "ACTION",
    });
    expect(
      late.find((i) => i.key === "RECEIVED_WITHIN_TIMEFRAME")?.detail,
    ).toMatch(/2026-11-09.*11 day\(s\) late/);
    const off = presubmissionCheck(
      { ...complete(), ibd: "2019-07-15" },
      "2026-09-10",
    );
    expect(
      off.find((i) => i.key === "IBD_AND_FIRST_REGISTRATION_STATED")?.result,
    ).toBe("ACTION");
  });

  it("requires human confirmation of a manually anchored period when the IBD is NIL", () => {
    const manual = {
      ...complete(),
      intervalMonths: 60,
      periodStart: "2019-01-30",
      dlp: "2024-01-30",
      ibd: undefined,
      ibdUnavailableReason: "The source report records IBD as NIL.",
    };
    const item = presubmissionCheck(manual, "2024-02-01").find(
      (i) => i.key === "IBD_AND_FIRST_REGISTRATION_STATED",
    );
    expect(item).toMatchObject({ result: "MANUAL" });

    const mismatched = presubmissionCheck(
      { ...manual, periodStart: "2019-01-31" },
      "2024-02-01",
    ).find((i) => i.key === "IBD_AND_FIRST_REGISTRATION_STATED");
    expect(mismatched).toMatchObject({ result: "ACTION" });
  });
});

describe("found in the live test", () => {
  // The live Paracetamol data, reduced: one serious uncoded case, and one
  // fatal case recorded as non-serious with an onset after receipt.
  const liveFacts = buildDraftFacts({
    drug: { id: "d1", name: "Paracetamol", ownBrand: true },
    periodStart: "2025-08-31",
    dlp: "2026-08-31",
    cases: [
      {
        id: "MN-1",
        reporter: { name: "Synthetic reporter", qualification: "Pharmacist", country: "Not stated" },
        patientIdentifier: "P",
        product: "paracetamol",
        reaction: "rashes",
        seriousness: "SERIOUS",
        outcome: "UNKNOWN",
        workflowStep: "QC",
        assignedTo: "x",
        receivedDate: "2026-08-19",
        dueDate: "",
        priority: "HIGH",
        flags: [],
        source: "MANUAL",
      },
      {
        id: "MN-12",
        reporter: { name: "Synthetic reporter", qualification: "Pharmacist", country: "Not stated" },
        patientIdentifier: "P",
        product: "Paracetamol",
        reaction: "RASHES",
        seriousness: "NON_SERIOUS",
        outcome: "FATAL",
        workflowStep: "QC",
        assignedTo: "x",
        receivedDate: "2026-08-27",
        dueDate: "",
        priority: "LOW",
        flags: [],
        source: "MANUAL",
        reactions: [
          {
            reportedTerm: "RASHES",
            outcome: "FATAL",
            onsetDate: "2026-09-12",
            codedTerm: {
              term: "Rash",
              code: "10037844",
              dictionary: "MedDRA",
              dictionaryVersion: "x",
            },
          },
        ],
      },
    ],
    manualCaseIds: ["MN-1", "MN-12"],
    signals: [
      {
        id: "s",
        reference: "S",
        product: "paracetamol syrup",
        reaction: "severe hepatotoxicity",
        detectionMethod: "Local literature screening",
        detectionPeriod: "2026",
        caseCount: 0,
        statistic: [],
        supportingCaseIds: [],
        status: "UNDER_REVIEW",
        literature: {
          articleId: "a",
          publication: "Lagos Health Watch",
          headline: "h",
          publicationDate: "2026-03-10",
          author: "a",
          keywords: [],
          contextSnippet: "",
          riskLevel: "HIGH",
        },
      },
      {
        id: "t",
        reference: "T",
        product: "Paracetamolx",
        reaction: "x",
        detectionMethod: "m",
        detectionPeriod: "p",
        caseCount: 1,
        statistic: [],
        supportingCaseIds: [],
        status: "POTENTIAL",
      },
    ],
    registrations: [],
    organisation: "Demo",
  });

  it("counts serious in the table exactly as the text does", () => {
    const tableSerious = liveFacts.reactions.reduce(
      (n, r) => n + r.intervalSerious,
      0,
    );
    expect(tableSerious).toBe(liveFacts.interval.serious);
  });

  it("finds a signal naming the product as a whole word, shown as recorded", () => {
    expect(
      liveFacts.signals.map((s) => [s.product, s.origin, s.status]),
    ).toEqual([["paracetamol syrup", "Literature", "UNDER_REVIEW"]]);
  });

  it("flags the record problems before export", () => {
    const items = presubmissionCheck(
      { ...base, facts: liveFacts },
      "2026-09-10",
    );
    const get = (k: string) => items.find((i) => i.key === k)!;
    expect(get("DATA_FATAL_NOT_SERIOUS")).toMatchObject({
      result: "ACTION",
      detail: expect.stringContaining("MN-12"),
    });
    expect(get("DATA_CODED")).toMatchObject({
      result: "ACTION",
      detail: expect.stringContaining("MN-1"),
    });
    expect(get("DATA_ONSET_DATES")).toMatchObject({
      result: "ACTION",
      detail: expect.stringContaining("MN-12"),
    });
  });
});

describe("explicit data gaps", () => {
  it("blocks clean export while an author-action marker remains in the reviewed narrative", () => {
    const d = complete();
    d.inputs.literatureSummary =
      "[AUTHOR ACTION: reconcile outstanding source coverage]";
    expect(draftReadiness(d).cleanAllowed).toBe(false);
    expect(() => buildDraftDocx(d, "clean")).toThrow();
  });
});
