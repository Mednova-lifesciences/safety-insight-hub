import type { PsurDraft } from "./drafts";
import type { DraftFacts, LineListingRow, SignalFact } from "./facts";
import {
  INPUTS,
  SECTIONS,
  type DraftSectionId,
  type InputKey,
  type SectionDef,
} from "./template";
import { addDaysIso } from "@/services/api/regulatory-clock";

/**
 * What each section of the draft says, as blocks tagged with where they came
 * from. The workspace preview and the Word export both render these blocks,
 * so what a reviewer accepts is exactly what prints.
 *
 *   RECORDS      fixed wording filled with facts from the safety database
 *   AUTHOR       the author's own text, printed as written
 *   PLACEHOLDER  a required input is empty — printed highlighted, blocks the clean draft
 *   NA           the author's "not applicable" statement
 *   AID          help for the author (e.g. literature hits); working draft only
 *   FIXED        standard wording (headings, addressee, confidentiality, signature lines)
 *
 * Nothing here composes new claims: every sentence is either fixed wording,
 * a number or date taken from the facts, or the author's text.
 */

export type BlockOrigin =
  "RECORDS" | "AUTHOR" | "PLACEHOLDER" | "NA" | "AID" | "FIXED";

export type Block =
  | { kind: "subheading"; text: string; origin: BlockOrigin }
  | { kind: "para"; text: string; origin: BlockOrigin }
  | { kind: "field"; label: string; value: string; origin: BlockOrigin }
  | {
      kind: "table";
      caption: string;
      headers: string[];
      rows: string[][];
      origin: BlockOrigin;
      note?: string | undefined;
    };

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** 2026-08-31 → 31 August 2026 */
export function longDate(iso: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return iso ?? "";
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export const intervalFrom = (d: Pick<PsurDraft, "periodStart">) =>
  addDaysIso(d.periodStart, 1) ?? d.periodStart;

export const placeholderText = (key: InputKey) =>
  `[TO BE COMPLETED BY AUTHOR — ${INPUTS[key].label}: ${INPUTS[key].hint}]`;

const has = (v: string | undefined): v is string => !!v && v.trim().length > 0;

/** The author's text for an input, or a placeholder block. Optional inputs
 *  that are empty produce nothing. */
function input(draft: PsurDraft, key: InputKey, label?: string): Block[] {
  const v = draft.inputs[key];
  if (has(v)) {
    return label
      ? [{ kind: "field", label, value: v.trim(), origin: "AUTHOR" }]
      : [{ kind: "para", text: v.trim(), origin: "AUTHOR" }];
  }
  if (!INPUTS[key].required) return [];
  return label
    ? [
        {
          kind: "field",
          label,
          value: placeholderText(key),
          origin: "PLACEHOLDER",
        },
      ]
    : [{ kind: "para", text: placeholderText(key), origin: "PLACEHOLDER" }];
}

const value = (draft: PsurDraft, key: InputKey) => {
  const v = draft.inputs[key];
  return has(v) ? v.trim() : undefined;
};

const n = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

function noFacts(): Block[] {
  return [
    {
      kind: "para",
      text: "[DATA NOT YET TAKEN FROM THE RECORDS — refresh the data in the draft workspace.]",
      origin: "PLACEHOLDER",
    },
  ];
}

function sourceNote(f: DraftFacts): string {
  return `Source: ${f.source}; data extracted ${longDate(f.takenAt)}.`;
}

function safetyDataSentence(d: PsurDraft, f: DraftFacts): string {
  const i = f.interval;
  const c = f.cumulative;
  const fatal = i.fatal
    ? ` (${n(i.fatal, "with a fatal outcome", "with a fatal outcome")})`
    : "";
  return (
    `During the reporting interval (${longDate(intervalFrom(d))} to ${longDate(d.dlp)}), ` +
    `${n(i.total, "individual case safety report (ICSR)", "individual case safety reports (ICSRs)")} ` +
    `concerning ${d.productName} ${i.total === 1 ? "was" : "were"} recorded in the included MedNova PV Assist safety database snapshot, ` +
    `of which ${i.serious} ${i.serious === 1 ? "was" : "were"} serious${fatal}, ` +
    `${i.nonSerious} non-serious and ${i.unassessed} not yet assessed for seriousness; ` +
    `${i.nigerian} ${i.nigerian === 1 ? "was" : "were"} reported from Nigeria. ` +
    `Cumulatively to the data lock point, ${n(c.total, "ICSR has", "ICSRs have")} been recorded ` +
    `(${c.serious} serious, ${c.nigerian} from Nigeria).`
  );
}

const SIGNAL_STATE: Record<string, string> = {
  POTENTIAL: "Potential candidate (unconfirmed)",
  UNDER_REVIEW: "Ongoing",
  MONITOR: "Ongoing (monitoring)",
  CONFIRMED: "Confirmed — evaluation/action follow-up ongoing",
  REFUTED: "Closed — refuted",
};

function signalState(signal: SignalFact): string {
  return signal.status === "CONFIRMED" && signal.closedAt
    ? "Closed — confirmed"
    : (SIGNAL_STATE[signal.status] ?? signal.status);
}
function signalApplicability(signal: SignalFact, dlp: string): string {
  const text =
    signal.timing === "AFTER_DLP"
      ? `Detected after DLP (${signal.detectedAt}); see Section 14`
      : signal.timing === "IN_INTERVAL"
        ? `Detected in interval (${signal.detectedAt})`
        : signal.timing === "PRE_EXISTING"
          ? `Detected before interval (${signal.detectedAt}); review ongoing status`
          : "Detection date unavailable; review period applicability";
  const decision =
    signal.decidedAt && signal.decidedAt.slice(0, 10) > dlp
      ? `${text}; current decision recorded after DLP`
      : text;
  return signal.closedAt
    ? `${decision}; closure recorded ${signal.closedAt.slice(0, 10)}${signal.closedAt.slice(0, 10) > dlp ? " (after DLP)" : ""}`
    : decision;
}

function recordedSignalAssessments(
  signals: SignalFact[],
  dlp: string,
): Block[] {
  if (!signals.length) return [];
  return [
    {
      kind: "table",
      origin: "RECORDS",
      caption: "Recorded signal candidates and assessments",
      headers: [
        "Reference",
        "Concern",
        "Current stored status",
        "Report applicability",
        "Reviewer / decision date",
        "Recorded assessment",
        "Supporting source",
      ],
      rows: signals.map((signal) => [
        signal.reference || signal.id || "Not recorded",
        signal.reaction,
        signalState(signal),
        signalApplicability(signal, dlp),
        [
          signal.reviewer || "Reviewer not recorded",
          signal.decidedAt?.slice(0, 10) || "Decision date not recorded",
        ].join(" / "),
        [
          signal.rationale?.trim() || "Awaiting documented assessment",
          signal.closureRationale
            ? `Closure (${signal.closedBy ?? "reviewer not recorded"}): ${signal.closureRationale}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
        [
          signal.sourceTitle,
          signal.publicationDate,
          signal.sourceUrl,
          signal.documentReference,
        ]
          .filter(Boolean)
          .join(" | ") || signal.origin,
      ]),
      note: "These are current recorded candidates and reviewer decisions, not automatically confirmed risks or a conclusion for this reporting period. Post-DLP information and undated records require explicit applicability review.",
    },
  ];
}

function signalsSentence(d: PsurDraft, f: DraftFacts): string {
  if (f.signals.length === 0 && f.clusters.length === 0)
    return `No signals concerning ${d.productName} are recorded in the signal management system, and no batch or branch clusters of serious cases were identified in the reporting interval.`;
  const parts: string[] = [];
  if (f.signals.length)
    parts.push(
      `${n(f.signals.length, "signal record is", "signal records are")} recorded for ${d.productName}`,
    );
  if (f.clusters.length)
    parts.push(
      `${n(f.clusters.length, "batch or branch cluster", "batch or branch clusters")} of serious cases ${f.clusters.length === 1 ? "was" : "were"} identified in the interval`,
    );
  return `${parts.join("; ")} (see Sections 15 and 16).`;
}

const SAFETY_CONCERNS: { label: string; start: InputKey; end: InputKey }[] = [
  {
    label: "Important identified risks — all indications",
    start: "identifiedRisksAllStart",
    end: "identifiedRisksAllEnd",
  },
  {
    label: "Important identified risks — specific indications/populations",
    start: "identifiedRisksSpecificStart",
    end: "identifiedRisksSpecificEnd",
  },
  {
    label: "Important potential risks — all indications",
    start: "potentialRisksAllStart",
    end: "potentialRisksAllEnd",
  },
  {
    label: "Important potential risks — specific populations",
    start: "potentialRisksSpecificStart",
    end: "potentialRisksSpecificEnd",
  },
  {
    label: "Missing information — all indications",
    start: "missingInformationAllStart",
    end: "missingInformationAllEnd",
  },
];

function safetyConcernTable(
  draft: PsurDraft,
  caption: string,
  period: "start" | "end",
): Block {
  const entries = SAFETY_CONCERNS.map(({ label, start, end }) => ({
    label,
    key: period === "start" ? start : end,
  }));
  const keys = entries.map(({ key }) => key);
  return {
    kind: "table",
    caption,
    headers: ["Safety concern", "Details"],
    rows: entries.flatMap(({ label, key }) => {
      const details = value(draft, key);
      const lines = details
        ?.split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      return (
        lines?.length ? lines : [details ? details : placeholderText(key)]
      ).map((line) => [label, line]);
    }),
    origin: keys.every((key) => has(draft.inputs[key]))
      ? "AUTHOR"
      : "PLACEHOLDER",
  };
}

function lineTable(rows: LineListingRow[], caption: string): Block {
  return {
    kind: "table",
    caption,
    origin: "RECORDS",
    headers: [
      "Case ID",
      "Received",
      "Sex / age",
      "Reaction",
      "Onset",
      "Seriousness",
      "Criteria",
      "Outcome",
      "Batch",
      "Source",
    ],
    rows: rows.map((r) => [
      r.caseId,
      r.receivedDate,
      [r.sex?.toLowerCase(), r.age].filter(Boolean).join(" / ") || "—",
      r.coded ? r.reaction : `${r.reaction} (not yet coded)`,
      r.onsetDate ?? "—",
      r.seriousness.replace("_", "-").toLowerCase(),
      r.criteria.join("; ") || "—",
      r.outcome.replaceAll("_", " ").toLowerCase(),
      r.batch ?? "—",
      r.source,
    ]),
  };
}

function reactionSummaryTable(f: DraftFacts, caption: string): Block {
  const reactions = [...f.reactions].sort((a, b) =>
    socRank(a).localeCompare(socRank(b)),
  );
  const withSoc = f.reactions.some((r) => r.soc);
  return {
    kind: "table",
    caption,
    origin: "RECORDS",
    headers: withSoc
      ? [
          "System organ class",
          "Preferred term",
          "Interval (serious)",
          "Cumulative (serious)",
        ]
      : [
          "Reaction (MedDRA term where coded)",
          "Interval (serious)",
          "Cumulative (serious)",
        ],
    rows: reactions.map((r) =>
      withSoc
        ? [
            r.soc ?? (r.coded ? "SOC not resolved" : "Not yet coded"),
            r.coded ? r.term : `${r.term} (as reported)`,
            `${r.interval} (${r.intervalSerious})`,
            `${r.cumulative} (${r.cumulativeSerious})`,
          ]
        : [
            r.coded ? r.term : `${r.term} (not yet coded)`,
            `${r.interval} (${r.intervalSerious})`,
            `${r.cumulative} (${r.cumulativeSerious})`,
          ],
    ),
    note: f.reactions.length
      ? sourceNote(f)
      : `${sourceNote(f)} No product-matched reaction records were present in this snapshot; reconcile source completeness before treating this as a nil report.`,
  };
}

/** SOCs alphabetically (ICH order is per SOC); unresolved, then uncoded, last. */
function socRank(r: { soc?: string | undefined; coded: boolean }): string {
  return r.soc ? `0${r.soc}` : r.coded ? "1" : "2";
}

function naOr(draft: PsurDraft, s: SectionDef, key: InputKey): Block[] {
  const reason = draft.sections[s.id]?.notApplicable?.reason;
  if (s.naAllowed && has(reason))
    return [{ kind: "para", text: reason.trim(), origin: "NA" }];
  return input(draft, key);
}

function sectionBlocksGenerated(draft: PsurDraft, id: DraftSectionId): Block[] {
  const f = draft.facts;
  const s = SECTIONS.find((x) => x.id === id)!;
  const reg =
    value(draft, "nafdacRegNo") ?? f?.registration?.registrationNumber;
  const mah = value(draft, "mahName");
  const from = longDate(intervalFrom(draft));
  const dlp = longDate(draft.dlp);

  switch (id) {
    case "COVER_LETTER":
      return [
        ...input(draft, "mahName", "From"),
        ...input(draft, "mahAddress", "Address"),
        {
          kind: "field",
          label: "To",
          value:
            "The Director, Pharmacovigilance Directorate, National Agency for Food and Drug Administration and Control (NAFDAC)",
          origin: "FIXED",
        },
        {
          kind: "field",
          label: "Subject",
          value: `Periodic Safety Update Report (PSUR/PBRER) for ${draft.productName}${reg ? ` — NAFDAC Reg. No. ${reg}` : ""} — reporting interval ${from} to ${dlp}`,
          origin: "RECORDS",
        },
        ...input(draft, "strengthsAndForms", "Strength(s) / dosage form(s)"),
        ...(reg ? [] : input(draft, "nafdacRegNo", "NAFDAC Reg. No.")),
        ...input(draft, "renewalNo", "Renewal / application no."),
        {
          kind: "para",
          text: `Please find enclosed the Periodic Safety Update Report for ${draft.productName} covering the reporting interval ${from} to ${dlp} (data lock point ${dlp}), prepared in accordance with the NAFDAC PSUR template and ICH E2C(R2).`,
          origin: "FIXED",
        },
        ...input(draft, "qppvName", "QPPV"),
        ...input(draft, "qppvPhone", "Telephone"),
        ...input(draft, "qppvEmail", "E-mail"),
        {
          kind: "field",
          label: "Signature and date",
          value: "______________________",
          origin: "FIXED",
        },
      ];

    case "TITLE_PAGE": {
      const qppvKeys: InputKey[] = [
        "qppvName",
        "qppvPhone",
        "qppvEmail",
        "deputyQppvName",
        "deputyQppvPhone",
        "deputyQppvEmail",
      ];
      return [
        ...input(draft, "activeSubstance", "Active substance"),
        {
          kind: "field",
          label: "Product name",
          value: draft.productName,
          origin: "RECORDS",
        },
        ...input(draft, "atcCode", "ATC code"),
        ...input(
          draft,
          "authorisationProcedure",
          "Marketing authorisation procedure",
        ),
        draft.ibd
          ? {
              kind: "field",
              label: "International birth date (IBD)",
              value: longDate(draft.ibd),
              origin: "RECORDS",
            }
          : draft.ibdUnavailableReason
            ? {
                kind: "field",
                label: "International birth date (IBD)",
                value: "NIL",
                origin: "AUTHOR",
              }
            : {
                kind: "field",
                label: "International birth date (IBD)",
                value:
                  "[TO BE COMPLETED — set the IBD on the PSUR calendar schedule.]",
                origin: "PLACEHOLDER",
              },
        ...(draft.ibdUnavailableReason
          ? [
              {
                kind: "field" as const,
                label: "Basis for IBD unavailable",
                value: draft.ibdUnavailableReason,
                origin: "AUTHOR" as const,
              },
            ]
          : []),
        ...input(
          draft,
          "firstNigerianRegistration",
          "NBD / date of first NAFDAC registration",
        ),
        {
          kind: "field",
          label: "Reporting interval",
          value: `${from} to ${dlp}`,
          origin: "RECORDS",
        },
        {
          kind: "field",
          label: "Date of this report",
          value: longDate(new Date().toISOString()),
          origin: "FIXED",
        },
        ...input(draft, "strengthsAndForms", "Strength(s) / dosage form(s)"),
        reg
          ? {
              kind: "field",
              label: "NAFDAC Reg. No.",
              value: reg,
              origin: has(draft.inputs.nafdacRegNo) ? "AUTHOR" : "RECORDS",
            }
          : input(draft, "nafdacRegNo", "NAFDAC Reg. No.")[0]!,
        {
          kind: "field",
          label: "Data lock point",
          value: dlp,
          origin: "RECORDS",
        },
        ...input(draft, "mahName", "Company name"),
        ...input(draft, "mahAddress", "Holder address"),
        {
          kind: "table",
          caption: "NAME AND CONTACT DETAILS OF THE QPPV",
          headers: ["Role", "Name", "Telephone", "E-mail"],
          rows: [
            [
              "Nigeria Qualified Person",
              value(draft, "qppvName") ?? placeholderText("qppvName"),
              value(draft, "qppvPhone") ?? placeholderText("qppvPhone"),
              value(draft, "qppvEmail") ?? placeholderText("qppvEmail"),
            ],
            [
              "Nigeria Qualified Person Deputy",
              value(draft, "deputyQppvName") ??
                placeholderText("deputyQppvName"),
              value(draft, "deputyQppvPhone") ??
                placeholderText("deputyQppvPhone"),
              value(draft, "deputyQppvEmail") ??
                placeholderText("deputyQppvEmail"),
            ],
          ],
          origin: qppvKeys.every((key) => has(draft.inputs[key]))
            ? "AUTHOR"
            : "PLACEHOLDER",
        },
        {
          kind: "para",
          text: `Confidential. This report contains confidential information of ${mah ?? "the marketing authorisation holder"} and is submitted to NAFDAC for regulatory purposes only.`,
          origin: "FIXED",
        },
        {
          kind: "field",
          label: "Signature / date",
          value:
            "Signature: ______________________    Date: ______________________",
          origin: "FIXED",
        },
      ];
    }

    case "EXEC_SUMMARY": {
      const closedSignals =
        f?.signals.filter((signal) => {
          const closed =
            signal.status === "REFUTED"
              ? signal.decidedAt
              : signal.status === "CONFIRMED"
                ? signal.closedAt
                : undefined;
          return (
            !!closed &&
            closed.slice(0, 10) > draft.periodStart &&
            closed.slice(0, 10) <= draft.dlp
          );
        }) ?? [];
      return [
        {
          kind: "subheading",
          text: "Marketing authorisation",
          origin: "FIXED",
        },
        ...input(draft, "worldwideStatus"),
        {
          kind: "subheading",
          text: "Clinical trials exposure",
          origin: "FIXED",
        },
        ...input(draft, "clinicalTrialExposure"),
        {
          kind: "subheading",
          text: "Post-marketing exposure",
          origin: "FIXED",
        },
        ...input(
          draft,
          "exposureNigeriaInterval",
          "Nigeria, reporting interval",
        ),
        ...input(draft, "exposureNigeriaCumulative", "Nigeria, cumulative"),
        ...input(draft, "exposureGlobal", "Global exposure"),
        {
          kind: "subheading",
          text: "Reference Safety Information (RSI)",
          origin: "FIXED",
        },
        ...input(draft, "rsiTypeVersion"),
        ...input(draft, "rsiChanges"),
        {
          kind: "subheading",
          text: "Actions taken for safety reasons",
          origin: "FIXED",
        },
        ...input(draft, "safetyActions"),
        { kind: "subheading", text: "Safety signals", origin: "FIXED" },
        ...(f
          ? [
              {
                kind: "para" as const,
                text: safetyDataSentence(draft, f),
                origin: "RECORDS" as const,
              },
            ]
          : noFacts()),
        {
          kind: "para",
          text: closedSignals.length
            ? "Recorded signal closures during the reporting interval:"
            : "No dated signal closure was found within this reporting interval in the saved records.",
          origin: "FIXED",
        },
        {
          kind: "table",
          caption: "Closed Signal",
          headers: ["Closed Signal", "Category"],
          rows: closedSignals.length
            ? closedSignals.map((signal) => [
                signal.reaction,
                signal.status === "CONFIRMED" ? "Confirmed" : "Refuted",
              ])
            : f
              ? [
                  [
                    "No dated closed-signal evaluation recorded within this interval",
                    "Data snapshot",
                  ],
                ]
              : [],
          origin: f ? "RECORDS" : "PLACEHOLDER",
        },
        {
          kind: "subheading",
          text: "Safety concerns:",
          origin: "FIXED",
        },
        {
          kind: "subheading",
          text: "Safety Concerns at the Beginning of the Reporting Interval",
          origin: "FIXED",
        },
        safetyConcernTable(
          draft,
          "Safety Concerns at the Beginning of the Reporting Interval",
          "start",
        ),
        {
          kind: "subheading",
          text: "Updated Safety Concerns",
          origin: "FIXED",
        },
        safetyConcernTable(draft, "Updated Safety Concerns", "end"),
      ];
    }

    case "S1":
      return [
        {
          kind: "para",
          text: `This Periodic Safety Update Report (PSUR) for ${draft.productName}${value(draft, "activeSubstance") ? ` (${value(draft, "activeSubstance")})` : ""} covers the ${draft.intervalMonths}-month reporting interval ${from} to ${dlp}. It presents the safety information received by the marketing authorisation holder during the interval and cumulatively, and evaluates the benefit-risk balance of the product in its approved indication(s).`,
          origin: "RECORDS",
        },
        ...input(draft, "indications", "Approved indication(s)"),
      ];

    case "S2":
      return input(draft, "worldwideStatus");
    case "S3":
      return input(draft, "safetyActions");
    case "S4":
      return [
        ...input(draft, "rsiTypeVersion", "Reference safety information"),
        ...input(draft, "rsiChanges"),
      ];

    case "S5":
      return [
        ...input(
          draft,
          "clinicalTrialExposure",
          "Cumulative subject exposure in clinical trials",
        ),
        ...input(
          draft,
          "exposureNigeriaInterval",
          "Nigerian exposure, reporting interval",
        ),
        ...input(
          draft,
          "exposureNigeriaCumulative",
          "Nigerian exposure, cumulative",
        ),
        ...input(draft, "exposureGlobal", "Global exposure"),
        ...input(draft, "exposureMethod", "Method of estimation"),
      ];

    case "S6": {
      if (!f) return noFacts();
      const blocks: Block[] = [
        { kind: "para", text: safetyDataSentence(draft, f), origin: "RECORDS" },
        reactionSummaryTable(
          f,
          `Summary tabulation of post-marketing adverse reactions for ${draft.productName}: reporting interval and cumulative to ${dlp}`,
        ),
      ];
      if (f.uncodedInInterval > 0)
        blocks.push({
          kind: "para",
          text: `${n(f.uncodedInInterval, "case", "cases")} in the interval had not been coded to MedDRA at the time of extraction and ${f.uncodedInInterval === 1 ? "is" : "are"} tabulated by the reported term.`,
          origin: "RECORDS",
        });
      return [...blocks, ...input(draft, "tabulationComment", "Comment")];
    }

    case "S7":
      return naOr(draft, s, "clinicalTrials");
    case "S8":
      return naOr(draft, s, "nonInterventional");
    case "S9":
      return naOr(draft, s, "otherSources");
    case "S10":
      return naOr(draft, s, "nonClinical");
    case "S12":
      return naOr(draft, s, "otherPeriodicReports");
    case "S13":
      return naOr(draft, s, "lackOfEfficacy");

    case "S11": {
      const aid: Block[] =
        f && f.literature.length
          ? [
              {
                kind: "table",
                caption:
                  "Literature screening hits recorded for this product (for the author's assessment — not printed in the clean draft)",
                origin: "AID",
                headers: ["Publication", "Headline", "Date", "Risk"],
                rows: f.literature.map((l) => [
                  l.publication,
                  l.headline,
                  l.date,
                  l.risk.toLowerCase(),
                ]),
              },
            ]
          : [];
      const approvedLiterature = (draft.approvedExternalEvidence ?? []).filter(
        (item) => item.psurSections.includes("S11"),
      );
      const approvedBlocks: Block[] = approvedLiterature.length
        ? [
            {
              kind: "table",
              caption:
                "Reviewer-approved external literature and public safety evidence",
              origin: "RECORDS",
              headers: [
                "Source",
                "Evidence",
                "Jurisdiction",
                "Date",
                "Retrieval",
                "Original source",
              ],
              rows: approvedLiterature.map((item) => [
                item.sourceName,
                item.title,
                item.jurisdiction,
                item.publicationDate ?? "Not reported",
                item.retrievedAt.slice(0, 10),
                item.originalUrl,
              ]),
            },
          ]
        : [];
      return [
        ...approvedBlocks,
        ...input(draft, "literatureSummary"),
        {
          kind: "para",
          text: "The literature search strategy is given in Appendix VI; cited references are listed in Section 20.",
          origin: "FIXED",
        },
        ...aid,
      ];
    }

    case "S14": {
      if (!f) return noFacts();
      const late = f.lateBreaking;
      const head: Block =
        late.length === 0
          ? {
              kind: "para",
              text: `No included ICSRs concerning ${draft.productName} were recorded in the saved safety database snapshot between the data lock point (${dlp}) and ${longDate(f.takenAt)}.`,
              origin: "RECORDS",
            }
          : {
              kind: "para",
              text: `${n(late.length, "ICSR concerning", "ICSRs concerning")} ${draft.productName} ${late.length === 1 ? "was" : "were"} recorded between the data lock point (${dlp}) and ${longDate(f.takenAt)}, of which ${late.filter((r) => r.seriousness === "SERIOUS").length} serious.`,
              origin: "RECORDS",
            };
      const approvedLate = (draft.approvedExternalEvidence ?? []).filter(
        (item) => item.psurSections.includes("S14"),
      );
      const externalLate: Block[] = approvedLate.length
        ? [
            {
              kind: "table",
              caption:
                "Reviewer-approved late-breaking external safety information",
              origin: "RECORDS",
              headers: [
                "Source",
                "Information",
                "Jurisdiction",
                "Date",
                "Original source",
              ],
              rows: approvedLate.map((item) => [
                item.sourceName,
                item.title,
                item.jurisdiction,
                item.publicationDate ?? "Not reported",
                item.originalUrl,
              ]),
            },
          ]
        : [];
      return [
        head,
        ...(late.length
          ? [lineTable(late, "Cases received after the data lock point")]
          : []),
        ...externalLate,
        ...recordedSignalAssessments(
          f.signals.filter(
            (signal) =>
              signal.timing === "AFTER_DLP" ||
              (!!signal.decidedAt &&
                signal.decidedAt.slice(0, 10) > draft.dlp) ||
              (!!signal.closedAt && signal.closedAt.slice(0, 10) > draft.dlp),
          ),
          draft.dlp,
        ),
        ...input(draft, "lateBreakingComment", "Assessment"),
      ];
    }

    case "S15": {
      if (!f) return noFacts();
      const approvedSignals = (draft.approvedExternalEvidence ?? []).filter(
        (item) =>
          item.psurSections.includes("S15") || item.signalStatus === "ACCEPTED",
      );
      const blocks: Block[] = [
        { kind: "para", text: signalsSentence(draft, f), origin: "RECORDS" },
      ];
      if (approvedSignals.length)
        blocks.push({
          kind: "table",
          caption: `Reviewer-approved external signal overview for ${draft.productName}`,
          origin: "RECORDS",
          headers: [
            "Source",
            "Evidence / concern",
            "Jurisdiction",
            "Date",
            "Signal status",
            "Original source",
          ],
          rows: approvedSignals.map((item) => [
            item.sourceName,
            item.title,
            item.jurisdiction,
            item.publicationDate ?? "Not reported",
            item.signalStatus,
            item.originalUrl,
          ]),
        });
      if (f.signals.length)
        blocks.push({
          kind: "table",
          caption: `Signals recorded for ${draft.productName}`,
          origin: "RECORDS",
          headers: [
            "Product (as recorded)",
            "Reaction",
            "Source",
            "Status",
            "Detection method",
            "Period",
            "Cases",
            "Decision rationale",
          ],
          rows: f.signals.map((x) => [
            `${x.product}\n${x.reference || x.id || "Reference not recorded"}`,
            x.reaction,
            x.origin,
            signalState(x),
            x.method,
            `${x.detectionPeriod || "Not recorded"}\n${signalApplicability(x, draft.dlp)}`,
            String(x.caseCount),
            x.rationale ?? "—",
          ]),
          note: sourceNote(f),
        });
      if (f.clusters.length)
        blocks.push({
          kind: "table",
          caption:
            "Batch and branch clusters of serious cases in the interval (two or more within 30 days)",
          origin: "RECORDS",
          headers: ["Type", "Batch / branch", "Cases", "From", "To"],
          rows: f.clusters.map((c) => [
            c.kind === "BATCH" ? "Batch" : "Branch",
            c.label,
            String(c.cases),
            c.from,
            c.to,
          ]),
        });
      return blocks;
    }

    case "S16":
      return [
        {
          kind: "subheading",
          text: "Signal evaluation and characterisation of risks",
          origin: "FIXED",
        },
        ...recordedSignalAssessments(f?.signals ?? [], draft.dlp),
        ...(f && !f.signals.length
          ? [
              {
                kind: "para" as const,
                origin: "AID" as const,
                text: "No signal records for this product are present in the saved snapshot. Create or review the candidate on the Signal review page, then choose Refresh data from records.",
              },
            ]
          : []),
        ...input(draft, "signalEvaluation"),
        {
          kind: "subheading",
          text: "Effectiveness of risk minimisation",
          origin: "FIXED",
        },
        ...(has(draft.inputs.riskMinimisation)
          ? input(draft, "riskMinimisation")
          : [
              {
                kind: "para" as const,
                text: placeholderText("riskMinimisation"),
                origin: "AID" as const,
              },
            ]),
      ];
    case "S17":
      return input(draft, "benefitEvaluation");
    case "S18":
      return input(draft, "integratedBenefitRisk");
    case "S19":
      return input(draft, "conclusionsActions");
    case "QUERY_RESPONSE":
      return input(draft, "previousQueries");

    case "S20": {
      const references = draft.approvedExternalEvidence ?? [];
      return [
        ...input(draft, "references"),
        ...(references.length
          ? [
              {
                kind: "table" as const,
                caption:
                  "References from approved external evidence (verify citation details)",
                origin: "RECORDS" as const,
                headers: [
                  "Title",
                  "Source",
                  "Publication date",
                  "DOI / PMID",
                  "Original source",
                ],
                rows: references.map((item) => [
                  item.title,
                  item.sourceName,
                  item.publicationDate ?? "Not reported",
                  [
                    item.doi ? `DOI: ${item.doi}` : "",
                    item.pmid ? `PMID: ${item.pmid}` : "",
                  ]
                    .filter(Boolean)
                    .join("; ") || "Not reported",
                  item.originalUrl,
                ]),
              },
            ]
          : []),
      ];
    }

    case "S21": {
      const s7na = draft.sections.S7?.notApplicable?.reason;
      const blocks: Block[] = [
        {
          kind: "subheading",
          text: "Appendix I — Reference Information",
          origin: "FIXED",
        },
        ...input(
          draft,
          "rsiTypeVersion",
          "Reference safety information (type, version and date)",
        ),
        ...input(draft, "rmpVersion", "Risk management plan version"),
        {
          kind: "para",
          text: "Attach the current approved reference safety information (e.g. SmPC) to the final submission. This Word export cannot verify or embed the source document.",
          origin: "AID",
        },
        {
          kind: "subheading",
          text: "Appendix II — Cumulative Summary Tabulations of Serious Adverse Events from Clinical Trials",
          origin: "FIXED",
        },
        ...(has(s7na)
          ? [
              {
                kind: "para" as const,
                text: s7na.trim(),
                origin: "NA" as const,
              },
            ]
          : input(draft, "clinicalTrials")),
        {
          kind: "para",
          text: "The clinical-trial narrative in Section 7 is not a substitute for an applicable cumulative SAE tabulation; attach the tabulation or explain why it is not applicable.",
          origin: "AID",
        },
        {
          kind: "subheading",
          text: "Appendix III — Interval Summary Tabulations from Post-Marketing Data Sources",
          origin: "FIXED",
        },
      ];

      if (f) {
        blocks.push(
          reactionSummaryTable(
            f,
            `Interval and cumulative post-marketing reaction summary for ${draft.productName} to ${dlp}`,
          ),
        );
      } else {
        blocks.push(...noFacts());
      }

      blocks.push(
        {
          kind: "para",
          text: "These counts reflect the included organisation database snapshot only; reconcile them against all other sources used for the report.",
          origin: "AID",
        },
        {
          kind: "subheading",
          text: "Appendix IV — Tabular Summary of Safety Signals",
          origin: "FIXED",
        },
      );

      if (!f) {
        blocks.push(...noFacts());
      } else if (f.signals.length) {
        blocks.push({
          kind: "table",
          caption: `Signals recorded for ${draft.productName} as at ${longDate(f.takenAt)}`,
          origin: "RECORDS",
          headers: [
            "Product as recorded",
            "Reaction",
            "Source",
            "Status",
            "Detection method",
            "Period",
            "Cases",
            "Decision rationale",
          ],
          rows: f.signals.map((signal) => [
            signal.product,
            signal.reaction,
            signal.origin,
            signalState(signal),
            signal.method,
            signal.detectionPeriod || "Not recorded",
            String(signal.caseCount),
            signal.rationale ?? "—",
          ]),
          note: sourceNote(f),
        });
      } else {
        blocks.push({
          kind: "para",
          text: `No signals for ${draft.productName} were found in the included signal records as at ${longDate(f.takenAt)}. This does not confirm that no signals exist outside this organisation's records.`,
          origin: "RECORDS",
        });
      }

      blocks.push({
        kind: "subheading",
        text: "Appendix V — Details of Individual Cases Received from Post-Marketing Data Sources",
        origin: "FIXED",
      });

      if (!f) {
        blocks.push(...noFacts());
      } else if (f.lineListing.length) {
        blocks.push(
          lineTable(
            f.lineListing,
            `Individual cases concerning ${draft.productName} recorded ${from} to ${dlp}`,
          ),
        );
      } else {
        blocks.push({
          kind: "para",
          text: `No matching cases are present in the included database snapshot for ${from} to ${dlp}. Reconcile with other case sources before making a nil statement.`,
          origin: "RECORDS",
        });
      }

      blocks.push(
        {
          kind: "subheading",
          text: "Appendix VI — List of the Sources of Information Used to Prepare the PSUR",
          origin: "FIXED",
        },
        ...(f
          ? [
              {
                kind: "para" as const,
                text: `${f.source}. Extracted ${longDate(f.takenAt)}. Included cases by recorded source: ${f.byChannel.length ? f.byChannel.map((channel) => `${channel.name} (${channel.count})`).join("; ") : "none in this database snapshot"}.`,
                origin: "RECORDS" as const,
              },
            ]
          : noFacts()),
        ...(draft.literatureSearchHistory?.length
          ? [
              {
                kind: "table" as const,
                caption:
                  "Recorded monitoring searches for this product (review reporting-period coverage)",
                origin: "RECORDS" as const,
                headers: [
                  "Search completed",
                  "Requested date range",
                  "Recorded search terms",
                  "Source status",
                  "Returned records",
                ],
                rows: draft.literatureSearchHistory.map((run) => [
                  run.completedAt,
                  `${run.fromDate ?? "Not specified"} – ${run.toDate ?? "Not specified"}`,
                  run.query,
                  run.sources.join("; "),
                  String(run.retrieved),
                ]),
              },
            ]
          : []),
        ...input(
          draft,
          "literatureStrategy",
          "Literature search strategy and sources",
        ),
        {
          kind: "para",
          text: "Sales/exposure records, regulator correspondence, clinical-trial registers, study reports and external literature databases are not automatically retrieved by this draft. List and reconcile each source actually used.",
          origin: "AID",
        },
      );
      if (draft.documentEvidence?.length)
        blocks.push({
          kind: "table",
          caption: "Manager-approved document evidence used in this draft",
          origin: "RECORDS",
          headers: [
            "Field",
            "Source document version",
            "Location",
            "Source excerpt",
          ],
          rows: draft.documentEvidence.map((source) => [
            source.sourceField,
            source.documentVersionId,
            source.pageNumber
              ? `Page ${source.pageNumber}`
              : source.sourceReference || "Source text",
            source.sourceQuote?.slice(0, 500) || "See saved document evidence",
          ]),
          note: "These values were approved for this product. Period-specific evidence is included only when its reporting period matches this draft.",
        });
      return blocks;
    }
  }
}

const MASTER_FIELDS: Partial<Record<DraftSectionId, InputKey[]>> = {
  S1: ["compositionRows"],
  S4: ["rsiSummaryRows", "rsiFullText"],
  S5: ["annualExposureRows"],
  S6: ["rsiReactionRows"],
};
export function sectionBlocks(draft: PsurDraft, id: DraftSectionId): Block[] {
  const dedicated = (MASTER_FIELDS[id] ?? []).flatMap((key) =>
    input(draft, key, INPUTS[key].label),
  );
  return [...sectionBlocksWithNarrative(draft, id), ...dedicated];
}
function sectionBlocksWithNarrative(
  draft: PsurDraft,
  id: DraftSectionId,
): Block[] {
  const override = draft.sectionNarratives?.[id]?.trim();
  if (!override) return sectionBlocksGenerated(draft, id);
  // Narrative overrides stay authoritative for prose, but must not hide
  // synchronized literature, signal, reference or search-history tables.
  const synchronizedTables = (
    ["S6", "S11", "S14", "S15", "S16", "S20", "S21"] as DraftSectionId[]
  ).includes(id)
    ? sectionBlocksGenerated(draft, id).filter(
        (block) => block.kind === "table" && block.origin === "RECORDS",
      )
    : [];
  return [
    {
      kind: "subheading",
      text: "Author revision (authoritative for this report)",
      origin: "AUTHOR",
    },
    {
      kind: "para",
      text: override,
      origin: "AUTHOR",
    },
    ...synchronizedTables,
  ];
}

/** Whether a block prints in the given version of the draft. */
export function printsIn(block: Block, version: "working" | "clean"): boolean {
  return version === "working" || block.origin !== "AID";
}

export const ABBREVIATIONS: [string, string][] = [
  ["ADR", "Adverse drug reaction"],
  ["DLP", "Data lock point"],
  ["IBD", "International birth date"],
  ["ICH", "International Council for Harmonisation"],
  ["ICSR", "Individual case safety report"],
  ["MAH", "Marketing authorisation holder"],
  ["MedDRA", "Medical Dictionary for Regulatory Activities"],
  ["NAFDAC", "National Agency for Food and Drug Administration and Control"],
  ["PBRER", "Periodic benefit-risk evaluation report"],
  ["PSUR", "Periodic safety update report"],
  ["PT", "Preferred term"],
  ["QPPV", "Qualified person for pharmacovigilance"],
  ["RMP", "Risk management plan"],
  ["RSI", "Reference safety information"],
  ["SmPC", "Summary of product characteristics"],
];
