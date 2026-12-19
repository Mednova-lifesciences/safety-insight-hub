import { evidenceTasks } from "./automation";
import JSZip from "jszip";
import type { PsurDraft } from "./drafts";
import {
  intervalFrom,
  longDate,
  placeholderText,
  printsIn,
  sectionBlocks,
  type Block,
} from "./content";
import {
  INPUTS,
  SECTIONS,
  type DraftSectionId,
  type InputKey,
} from "./template";
import { draftReadiness } from "./status";
import { MASTER } from "./word-master";

export type DraftVersion = "working" | "clean";
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const esc = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
type Format = { p: string; r: string };
const formats: Record<string, Format> = MASTER.paragraphs;
function run(text: string, properties = "", highlight = false) {
  const rp = highlight
    ? properties
      ? properties.replace("</w:rPr>", '<w:highlight w:val="yellow"/></w:rPr>')
      : '<w:rPr><w:highlight w:val="yellow"/></w:rPr>'
    : properties;
  return (
    "<w:r>" +
    rp +
    text
      .split(/\r?\n/)
      .map(
        (line, i) =>
          (i ? "<w:br/>" : "") +
          '<w:t xml:space="preserve">' +
          esc(line) +
          "</w:t>",
      )
      .join("") +
    "</w:r>"
  );
}
function para(text: string, index = 114, highlight = false) {
  const fmt = formats[String(index)] ?? formats["114"]!;
  return "<w:p>" + fmt.p + run(text, fmt.r, highlight) + "</w:p>";
}
const br = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
const h = (text: string) => para(text, 113);
const sub = (text: string) => para(text, 117);
const caption = (index: number) => para(MASTER.captions[index]!, 118);
function labelLine(
  label: string,
  value: string,
  index: number,
  working: boolean,
) {
  const fmt = formats[String(index)]!;
  return (
    "<w:p>" +
    fmt.p +
    run(label, fmt.r) +
    run(value, "", working && value.startsWith("[")) +
    "</w:p>"
  );
}
function table(index: number, rows: string[][], headers?: string[]) {
  const spec = MASTER.tables[index]!;
  const row = (values: string[], style: typeof spec.body, header = false) =>
    "<w:tr>" +
    (header
      ? style.props
        ? style.props.replace("</w:trPr>", "<w:tblHeader/></w:trPr>")
        : "<w:trPr><w:tblHeader/></w:trPr>"
      : style.props) +
    style.cells
      .map(
        (cell, i) =>
          "<w:tc>" +
          cell.props +
          "<w:p>" +
          cell.p +
          run(values[i] ?? "", cell.r) +
          "</w:p></w:tc>",
      )
      .join("") +
    "</w:tr>";
  return (
    "<w:tbl>" +
    spec.props +
    spec.grid +
    row(headers ?? MASTER.tableHeaders[index]!, spec.header, true) +
    rows
      .map((r, i) => row(r, i === rows.length - 1 ? spec.last : spec.body))
      .join("") +
    "</w:tbl>"
  );
}
const missing = (key: InputKey) => placeholderText(key);
const appendix = MASTER.appendixHeadings;
const TOC_APPENDIX = appendix.map((s) => s.replace(": ", " – "));
const SMPC_MAJOR = ["Name of the Medicinal Product", "Qualitative and Quantitative Composition", "Pharmaceutical Form", "Clinical Particulars", "Pharmacological Properties", "Pharmaceutical Particulars", "Marketing Authorisation Holder", "Marketing Authorisation Number(s)", "Date of First Authorisation/Renewal of the Authorisation", "Date of Revision of the Text"];
function smpcParagraph(line: string) {
  const normalized = line.trim().replace(/^\d+\.?\s+/, "").replace(/:$/, "");
  const major = SMPC_MAJOR.findIndex(title=>title.toLowerCase()===normalized.toLowerCase());
  if (major >= 0) return sub((major+1)+". "+SMPC_MAJOR[major]);
  return /^\d+\.\d+(?:\.\d+)*\.?\s+[A-Za-z]/.test(line) ? sub(line) : para(line);
}
const RSI_TOC =
  "SUMMARY OF PRODUCT CHARACTERISTICS (REFERENCE SAFETY INFORMATION)";
const RSI_TITLE =
  "SUMMARY OF PRODUCT CHARACTERISTICS (SmPC) – REFERENCE SAFETY INFORMATION";

/** The Word master is extracted from the supplied report, not reconstructed
 * from generic docx styles. Only generic labels and formatting are shipped:
 * all patient, product, company, evidence and signature data are runtime only.
 * The seven numbered tables follow the original captions and column layouts.
 * Additional monitoring records are rendered as cited prose in their original
 * report sections rather than adding unrelated table formats to the master.
 */
export function buildDraftDocx(
  draft: PsurDraft,
  version: DraftVersion,
): Promise<Blob> {
  if (version === "clean" && !draftReadiness(draft).cleanAllowed)
    throw new Error(
      "The clean draft needs every report section reviewed or marked not applicable.",
    );
  return generate(draft, version);
}
async function generate(
  draft: PsurDraft,
  version: DraftVersion,
): Promise<Blob> {
  const working = version === "working";
  const input = (key: InputKey) => draft.inputs[key]?.trim() || missing(key);
  const coverInput = (key: InputKey) =>
    draft.inputs[key]?.trim() ||
    "[TO BE COMPLETED BY AUTHOR — " + INPUTS[key].label + "]";
  const interval = longDate(intervalFrom(draft)) + " to " + longDate(draft.dlp);
  const dedicatedLabels = new Set(
    (
      [
        "compositionRows",
        "rsiSummaryRows",
        "annualExposureRows",
        "rsiReactionRows",
        "rsiFullText",
      ] as InputKey[]
    ).map((k) => INPUTS[k].label),
  );
  const get = (id: DraftSectionId) =>
    sectionBlocks(draft, id).filter(
      (b) =>
        printsIn(b, version) &&
        !(b.kind === "field" && dedicatedLabels.has(b.label)),
    );
  const render = (blocks: Block[]): string =>
    blocks
      .map((b) => {
        if (b.kind === "subheading")
          return b.text.startsWith("Author revision") ? "" : sub(b.text);
        if (b.kind === "field")
          return para(
            b.label + ": " + b.value,
            114,
            working && b.origin === "PLACEHOLDER",
          );
        if (b.kind === "para")
          return para(
            (b.origin === "AID" ? "Author aid (working draft only): " : "") +
              b.text,
            114,
            working && b.origin === "PLACEHOLDER",
          );
        return (
          sub(b.caption) +
          (b.rows.length
            ? b.rows
                .map((row) =>
                  para(row.map((c, i) => b.headers[i] + ": " + c).join("; ")),
                )
                .join("")
            : para("No rows in the saved source.")) +
          (b.note ? para(b.note) : "")
        );
      })
      .join("");
  const textRows = (key: InputKey, count: number): string[][] => {
    const v = draft.inputs[key]?.trim();
    if (!v) return [[missing(key), ...Array<string>(count - 1).fill("—")]];
    return v
      .split(/\r?\n/)
      .filter((s) => s.trim())
      .map((line) => {
        const cells = line.split("|").map((s) => s.trim());
        return Array.from({ length: count }, (_, i) =>
          i === count - 1
            ? cells.slice(i).join(" | ") || "Not specified"
            : cells[i] || "Not specified",
        );
      });
  };
  const field = (name: string) =>
    get("TITLE_PAGE").find(
      (b): b is Extract<Block, { kind: "field" }> =>
        b.kind === "field" && b.label === name,
    )?.value;
  const f = draft.facts;
  const concernKeys: [InputKey, InputKey][] = [
    ["identifiedRisksAllStart", "identifiedRisksAllEnd"],
    ["identifiedRisksSpecificStart", "identifiedRisksSpecificEnd"],
    ["potentialRisksAllStart", "potentialRisksAllEnd"],
    ["potentialRisksSpecificStart", "potentialRisksSpecificEnd"],
    ["missingInformationAllStart", "missingInformationAllEnd"],
  ];
  const concernRows = MASTER.riskCategories.map((label, i) => [
    label,
    input(concernKeys[i]![0]),
    input(concernKeys[i]![1]),
  ]);
  const closed = get("EXEC_SUMMARY").find(
    (b): b is Extract<Block, { kind: "table" }> =>
      b.kind === "table" && b.caption === "Closed Signal",
  );
  const counts = (k: "serious" | "nonSerious" | "total" | "unassessed") => [
    String(f?.interval[k] ?? "Not available"),
    String(f?.cumulative[k] ?? "Not available"),
  ];
  const body: string[] = [];
  const add = (...parts: string[]) => body.push(...parts);
  // Exact cover order, using the master paragraph formatting. Signature stays unsigned.
  add(
    para("                               PERIODIC SAFETY UPDATE REPORT for", 0),
    para("", 1),
    labelLine("ACTIVE SUBSTANCE: ", coverInput("activeSubstance"), 2, working),
    para("", 3),
    para("", 4),
    labelLine("PRODUCT NAME: ", draft.productName, 5, working),
    labelLine("ATC CODE: ", coverInput("atcCode"), 6, working),
    labelLine(
      "AUTHORISATION PROCEDURE in Nigeria: ",
      coverInput("authorisationProcedure"),
      7,
      working,
    ),
    labelLine(
      "INTERNATIONAL BIRTH DATE: ",
      field("International birth date (IBD)") ?? "Not recorded",
      8,
      working,
    ),
    labelLine(
      "NIGERIAN BIRTH DATE (DATE OF FIRST AUTHORIZATION IN NIGERIA): ",
      coverInput("firstNigerianRegistration"),
      9,
      working,
    ),
    labelLine("INTERVAL COVERED BY THIS REPORT: ", interval, 10, working),
    labelLine(
      "DATE OF THIS REPORT: ",
      field("Date of this report") ?? longDate(new Date().toISOString()),
      11,
      working,
    ),
    para("SIGNATURE: ________________________\tDate: __________", 12),
    table(0, [
      [
        "Nigeria Qualified Person\n" + coverInput("qppvName"),
        "telephone: " +
          coverInput("qppvPhone") +
          "\nemail: " +
          coverInput("qppvEmail"),
      ],
      [
        "Nigeria Qualified Person Deputy\n" + coverInput("deputyQppvName"),
        "Telephone: " +
          coverInput("deputyQppvPhone") +
          "\nemail: " +
          coverInput("deputyQppvEmail"),
      ],
    ]),
    labelLine("Company name: ", coverInput("mahName"), 13, working),
    para(
      "This document contains confidential and proprietary information belonging to " +
        (draft.inputs.mahName || "the Marketing Authorisation Holder") +
        " and is intended solely for submission to the National Agency for Food and Drug Administration and Control (NAFDAC). It must not be copied, disclosed or distributed to any third party without the prior written consent of the Marketing Authorisation Holder.",
      14,
    ),
    para(
      working
        ? "CONFIDENTIAL — WORKING DRAFT — NOT FOR SUBMISSION"
        : "CONFIDENTIAL",
      15,
    ),
  );
  // Cover section break from the original; the source's page-one label is retained.
  add(
    "<w:p><w:pPr>" +
      MASTER.sections[0] +
      "</w:pPr>" +
      run("Page 1", formats["16"]!.r) +
      "</w:p>",
  );
  // Same front-matter order and TOC headings as the uploaded example.
  add(para("TABLE OF CONTENTS", 17), para("", 18));
  for (const title of [
    "EXECUTIVE SUMMARY",
    "LIST OF TABLES",
    "LIST OF FIGURES",
    "APPENDICES",
    "LIST OF ABBREVIATIONS",
  ])
    add(para(title, 19));
  const sections = SECTIONS.filter((s) => s.number && s.id !== "S21");
  for (const s of sections) {
    if (s.id === "S20") add(para(RSI_TOC, 24));
    add(para(s.number + ". " + s.title.toUpperCase(), 24));
    for (const ss of s.subsections ?? [])
      add(para(ss.number + ". " + ss.title, ss.level === 4 ? 56 : 29));
  }
  add(h("EXECUTIVE SUMMARY"));
  if (working)
    add(
      sub("Evidence basis and review limits"),
      para(
        "This report uses saved author inputs and " +
          (f
            ? f.source + " (snapshot " + longDate(f.takenAt) + ")"
            : "no refreshed safety-record snapshot yet") +
          ". Verify source completeness before submission.",
      ),
      para(
        draft.manualCaseIds?.length
          ? "Case inclusion: closed cases plus manually selected cases (" +
              draft.manualCaseIds.join(", ") +
              "). Reason: " +
              (draft.manualCaseReason || "not provided")
          : "Case inclusion: cases in Closed workflow status were included in the saved snapshot.",
      ),
    );
  // The original puts the closure and risk tables in Section 6, not the executive summary.
  add(render(get("EXEC_SUMMARY").filter((b) => b.kind !== "table")));
  add(
    h("LIST OF TABLES"),
    ...MASTER.tocCaptions.map((s) => para(s, 96)),
    h("LIST OF FIGURES"),
    para("No figures are included in this report.", 104),
    h("APPENDICES"),
    ...TOC_APPENDIX.map((s) => para(s, 106)),
    h("LIST OF ABBREVIATIONS"),
    table(1, MASTER.abbreviations.slice(1), MASTER.abbreviations[0]),
  );
  for (const s of sections) {
    if (s.id === "S20") {
      add(h(RSI_TITLE));
      const full = draft.inputs.rsiFullText?.trim();
      if (full)
        add(
          ...full
            .split(/\r?\n/)
            .filter(Boolean)
            .map(smpcParagraph),
        );
      else add(para(missing("rsiFullText"), 114, working));
      add(h("20. REFERENCES"));
      // Appendices sit within section 20, followed by the references, just as in the master.
      let appendixIndex = 0;
      for (const b of get("S21")) {
        if (b.kind === "subheading" && /^Appendix [IVX]+/.test(b.text))
          add(sub(appendix[appendixIndex++] ?? b.text));
        else if (
          b.kind === "para" &&
          b.text.includes("cannot verify or embed")
        ) {
          if (!full && working)
            add(
              para(
                "Attach or enter the complete approved SmPC before final submission.",
              ),
            );
        } else add(render([b]));
      }
      add(sub("References"), render(get("S20")));
      continue;
    }
    add(h(s.number + ". " + s.title.toUpperCase()));
    let blocks = get(s.id);
    const narrative = draft.sectionNarratives?.[s.id]?.trim();
    const headingMap = new Map((s.subsections ?? []).map((x) => [x.number, x]));
    const subsection = (number: string) => {
      const x = headingMap.get(number);
      if (x) add(sub(x.number + ". " + x.title));
    };
    // If the author supplied numbered prose, split it into the corresponding master headings.
    let authoredBySub = new Map<string, string>();
    if (narrative && headingMap.size) {
      const re = /^\s*(\d+(?:\.\d+)+)\.?\s+[^\n]*\n/gm;
      const matches = [...narrative.matchAll(re)].filter((m) =>
        headingMap.has(m[1]!),
      );
      if (matches.length) {
        for (let i = 0; i < matches.length; i++) {
          const m = matches[i]!;
          authoredBySub.set(
            m[1]!,
            narrative
              .slice(
                m.index! + m[0].length,
                matches[i + 1]?.index ?? narrative.length,
              )
              .trim(),
          );
        }
        const intro = narrative.slice(0, matches[0]!.index).trim();
        blocks = blocks.filter((b) => b.kind === "table");
        if (intro) add(para(intro));
      }
    }
    const perSub = (number: string, fallback?: string) => {
      subsection(number);
      const authored = authoredBySub.get(number);
      if (authored) {
        add(para(authored));
        if (fallback && ["6.3", "16.2.2"].includes(number)) add(fallback);
      } else if (fallback) add(fallback);
      else if (working)
        add(
          para(
            "[AUTHOR ACTION — review and complete this subsection, or state why it is not applicable.]",
            114,
            true,
          ),
        );
    };
    if (s.id === "S1") {
      add(
        render(blocks),
        para("Strength(s) / dosage form(s): " + input("strengthsAndForms")),
        para(
          "NAFDAC Reg. No.: " +
            (field("NAFDAC Reg. No.") ?? input("nafdacRegNo")),
        ),
        para("Holder address: " + input("mahAddress")),
        para("Data lock point: " + longDate(draft.dlp)),
      );
      if (draft.ibdUnavailableReason)
        add(para("Basis for IBD unavailable: " + draft.ibdUnavailableReason));
      add(
        sub("Product composition and pharmacological class"),
        caption(0),
        table(2, textRows("compositionRows", 3)),
      );
    } else if (s.id === "S3") {
      add(render(blocks), sub("Market integrity and surveillance"));
      if (working)
        add(
          para(
            "[AUTHOR ACTION — document relevant quality surveillance and market integrity findings.]",
            114,
            true,
          ),
        );
    } else if (s.id === "S4") {
      add(render(blocks), caption(1), table(3, textRows("rsiSummaryRows", 2)));
    } else if (s.id === "S5") {
      if (narrative && !authoredBySub.size) add(render(blocks));
      perSub(
        "5.1",
        para(
          input("clinicalTrialExposure"),
          114,
          working && !draft.inputs.clinicalTrialExposure,
        ),
      );
      perSub(
        "5.2",
        render(
          blocks.filter(
            (b) =>
              b.kind === "field" && !b.label.startsWith("Cumulative subject"),
          ),
        ),
      );
      const bottlePack = (
        draft.inputs.strengthsAndForms +
        " " +
        draft.inputs.annualExposureRows
      ).match(/\b(\d+)\s*m[lL]\s*(?:PET\s*)?bottle/i) ?? draft.inputs.annualExposureRows?.match(/bottles? sold,\s*(\d+)\s*m[lL]\s*pack/i);
      add(
        caption(2),
        table(4, textRows("annualExposureRows", 3), [
          "Year",
          bottlePack
            ? "Bottles sold (" + bottlePack[1] + " mL)"
            : "Units sold (pack size)",
          "Estimated patients exposed (range)",
        ]),
      );
    } else if (s.id === "S6") {
      add(render(blocks.filter((b) => b.kind !== "table")));
      perSub(
        "6.1",
        para("Reference safety information: " + input("rsiTypeVersion")),
      );
      perSub("6.2", para(input("clinicalTrialExposure")));
      perSub(
        "6.3",
        caption(3) +
          table(
            5,
            [
              ["Serious reports (including fatal)", ...counts("serious")],
              ["Non-serious reports", ...counts("nonSerious")],
              ...(f && (f.interval.unassessed || f.cumulative.unassessed)
                ? [
                    [
                      "Reports not yet assessed for seriousness",
                      ...counts("unassessed"),
                    ],
                  ]
                : []),
              ["Total reports", ...counts("total")],
            ],
            [
              "Reports received",
              "Interval (" + longDate(intervalFrom(draft)) + " – " + longDate(draft.dlp) + ")",
              "Cumulative (since first authorisation)",
            ],
          ),
      );
      // The listed-reaction table is not a case-count table.
      add(
        caption(4),
        table(6, textRows("rsiReactionRows", 3)),
        render(blocks.filter((b) => b.kind === "table")),
        caption(5),
        table(
          7,
          closed?.rows.length
            ? closed.rows
            : [["Not assessed / no dated closure recorded", "Verify source"]],
        ),
        caption(6),
        table(8, concernRows),
      );
    } else if (s.id === "S10") {
      add(
        sub("10.1. Summary of established non-clinical findings"),
        render(blocks),
        sub("Recent non-clinical safety information"),
      );
      if (working)
        add(
          para(
            "[AUTHOR ACTION — summarise any recent product-relevant non-clinical information or justify not applicable.]",
            114,
            true,
          ),
        );
    } else if (s.id === "S11") {
      add(
        sub("Safety information from regulators and reviews"),
        render(
          blocks.filter((b) => b.kind === "table" && b.origin === "RECORDS"),
        ),
      );
      add(
        sub(
          /expectorant|cough/i.test(draft.productName)
            ? "Systematic reviews on cough and cold medicines"
            : "Systematic reviews on the medicinal product and its indications",
        ),
      );
      if (working)
        add(
          para(
            "[AUTHOR ACTION — assess relevant systematic reviews and their applicability.]",
            114,
            true,
          ),
        );
      add(sub("Safety in specific populations"));
      if (working)
        add(
          para(
            "[AUTHOR ACTION — discuss any safety-relevant literature in specific populations.]",
            114,
            true,
          ),
        );
      add(
        sub("Conclusion of literature review"),
        render(
          blocks.filter((b) => b.kind !== "table" || b.origin !== "RECORDS"),
        ),
      );
    } else if (s.id === "S12") {
      add(
        render(blocks),
        sub("Pharmaceutical composition and active ingredient profiling"),
      );
      if (working)
        add(
          para(
            "[AUTHOR ACTION — reconcile relevant periodic reports for the covered active substances.]",
            114,
            true,
          ),
        );
    } else if (s.id === "S19") {
      add(render(blocks), sub("Actions"));
      if (working)
        add(
          para(
            "[AUTHOR ACTION — identify actions, owners and timelines, or justify that none are necessary.]",
            114,
            true,
          ),
        );
    } else if (s.id === "S16") {
      perSub(
        "16.1",
        para(
          "The safety concerns at the beginning and end of the reporting interval are presented in Table 7, Section 6.",
        ),
      );
      perSub(
        "16.2",
        para(
          "Recorded signal assessments are presented in Sections 15 and 16.2.2.",
        ),
      );
      perSub(
        "16.2.1",
        para(
          "See Table 6 for recorded closures within the reporting interval.",
        ),
      );
      perSub("16.2.2", render(blocks.filter((b) => b.kind === "table")));
      perSub(
        "16.3",
        render(
          blocks.filter(
            (b) =>
              b.kind === "para" && b.text !== draft.inputs.riskMinimisation,
          ),
        ),
      );
      for (const x of s.subsections ?? [])
        if (x.number.startsWith("16.3.") || x.number.startsWith("16.4"))
          perSub(x.number);
      perSub(
        "16.5",
        draft.inputs.riskMinimisation?.trim()
          ? para(draft.inputs.riskMinimisation)
          : undefined,
      );
    } else if (s.subsections?.length) {
      const na = draft.sections[s.id]?.notApplicable?.reason;
      if (!authoredBySub.size) add(render(blocks));
      for (const x of s.subsections)
        perSub(x.number, na ? para(na) : undefined);
      if (authoredBySub.size) add(render(blocks));
    } else {
      add(render(blocks));
    }
    if (working) {
      const task = evidenceTasks(draft, new Date().toISOString().slice(0,10)).find(t => t.section === s.id);
      if (task) add(para("Evidence review — " + task.detail));
      const assessment = draft.assessmentProposals;
      if (assessment && assessment.snapshotHash === draft.evidenceSnapshot?.immutableHash) {
        for (const proposal of assessment.proposals.filter(p=>s.inputs.includes(p.key))) {
          add(para("Unreviewed AI assessment proposal — "+INPUTS[proposal.key].label+": "+proposal.narrative+" Sources: "+proposal.sources.map(src=>src.id+" "+src.reference).join("; "),114,true));
        }
      }
    }
  }
  const zip = await JSZip.loadAsync(MASTER.assets, { base64: true });
  zip.file(
    "word/document.xml",
    "<w:document " +
      MASTER.namespaces +
      "><w:body>" +
      body.join("") +
      MASTER.sections[1] +
      "</w:body></w:document>",
  );
  const header = await zip.file("word/header1.xml")!.async("string");
  zip.file("word/header1.xml", header.replace("{{INTERVAL}}", esc(interval)));
  const partTypes: Record<string, string> = {
    document: "document.main",
    styles: "styles",
    settings: "settings",
    fontTable: "fontTable",
    header1: "header",
    footer1: "footer",
    numbering: "numbering",
  };
  const parts = Object.entries(partTypes).filter(([name]) =>
    zip.file("word/" + name + ".xml"),
  );
  zip.file(
    "[Content_Types].xml",
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      parts
        .map(
          ([name, type]) =>
            '<Override PartName="/word/' +
            name +
            '.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.' +
            type +
            '+xml"/>',
        )
        .join("") +
      '<Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<Relationships xmlns="' +
      PKG +
      '"><Relationship Id="rId1" Type="' +
      REL +
      '/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  const targets = [
    ["rId1", "styles", "styles.xml"],
    ["rId2", "settings", "settings.xml"],
    ["rId3", "fontTable", "fontTable.xml"],
    ["rId4", "theme", "theme/theme1.xml"],
    ["rId5", "numbering", "numbering.xml"],
    ["rId8", "header", "header1.xml"],
    ["rId9", "footer", "footer1.xml"],
  ];
  zip.file(
    "word/_rels/document.xml.rels",
    '<Relationships xmlns="' +
      PKG +
      '">' +
      targets
        .filter((x) => zip.file("word/" + x[2]))
        .map(
          ([id, type, target]) =>
            '<Relationship Id="' +
            id +
            '" Type="' +
            REL +
            "/" +
            type +
            '" Target="' +
            target +
            '"/>',
        )
        .join("") +
      "</Relationships>",
  );
  return zip.generateAsync({
    type: "blob",
    mimeType: MIME,
    compression: "DEFLATE",
  });
}
export async function downloadDraftDocx(
  draft: PsurDraft,
  version: DraftVersion,
): Promise<void> {
  const blob = await buildDraftDocx(draft, version);
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download =
      "PSUR-" +
      draft.productName.replace(/[^a-z0-9]+/gi, "-") +
      "-DLP-" +
      draft.dlp +
      "-" +
      version +
      ".docx";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
