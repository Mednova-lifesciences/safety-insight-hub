# E2B(R3) for NAFDAC / VigiFlow — Architecture, Status, and Open Decisions

> **Verification on 4 December 2026:** The current HL7 v3 E2B(R3) export is
> wired into the `/e2b` screen. All 14 checked-in XML fixtures pass the
> official ICH schema set v2.5 using
> `python scripts/validate-e2b-xml.py`. An official XSD pass checks structure;
> it does not prove that VigiFlow accepts the file or that its case content is
> clinically correct. No VigiFlow validated import or acknowledgement log has
> been obtained. UMC says validated import for MAH ICSRs requires a report type,
> reporter identifier and qualification, patient identifier, MedDRA-coded
> reaction, and suspect drug, and caps a file at 100 ICSRs. Import access may
> need UMC enablement. The next acceptance gate is a synthetic-file import in
> the intended VigiFlow environment, followed by inspection of import status,
> rejected-case reasons, and the acknowledgement log. See
> [UMC import instructions](https://support.who-umc.org/vigiflow/import-data/importing-e2b-xml-files)
> and [validated-import requirements](https://support.who-umc.org/vigiflow/import-data/the-differences-between-validated-and-non-validated-import).
>
> **Diagnostic scope:** `artifacts/e2b-r3/ondo-real-dataset-report.json` runs
> 231 source rows with `UNCONFIRMED_DEFAULT_CONFIG` and unavailable MedDRA and
> WHODrug providers on purpose. Its 0-ready result tests the blocking gates;
> it does not measure the saved configuration of a live organisation. The
> report now separates blocking errors, warnings, and information. The next
> meaningful measurement is a preflight of a real job with its actual
> organisation configuration, coding, and recorded C.1.7 decisions.

> **Live demo check (4 December 2026):** The 70-row Ondo-layout demo job
> `ll-ba83a938-1199-4deb-a430-6de1aed07c32` has written reactions, so it
> was moved through the audited UI to the new `ondo-aefi-verbatim` profile.
> Its two spreadsheet footer rows were dropped as non-cases. The latest
> line-list check shows **zero E2B data-blocked cases** among the 68 included
> cases; two case-ID format issues remain in line-list validation. E2B
> preflight still blocks all 68 because their latest C.1.7 recommendations
> await qualified human decisions. The demo organisation's saved transmission
> settings are test settings; they do not establish NAFDAC approval for actual
> transmission. The earlier 69-case preflight under the coded profile was a
> source-form mismatch, not a MedDRA service outage.

> **Update (this session): Source Profile architecture.** The engine
> (`mapping.ts`, `validation.ts`, `serializer.ts`, `batching.ts`) no longer
> contains any Ondo-specific assumption — every source-specific detail
> (column names, local reaction codebook, delimiter conventions, reporter
> vocabulary) now lives in a `SourceProfile` object
> (`src/services/e2b-r3/source-profiles/`). Ondo is the first configured
> profile (`ondo-aefi`), not a special case the engine knows about. See
> **`docs/E2B-R3-SOURCE-PROFILES.md`** for the full architecture, and
> `source-agnosticism.test.ts` for the proof (a second, synthetic source
> profile runs through the identical engine code). This also means:
> local reaction codes now go through an explicit **source-codebook
> decoding step before MedDRA coding is ever attempted** — an unrecognised
> local code (or an ambiguously-delimited multi-value field) quarantines
> the case rather than reaching MedDRA at all — and **WHODrug coding is no
> longer a blocker** for validated export (Option A, a MedNova business
> decision): the reported/verbatim product name always exports; WHODrug's
> absence is informational only. The two "not yet built" claims later in
> this document (serializer, UI wiring) are now stale — both exist; see
> the "Honest current status" section, which was updated, not the
> "Two pipelines" table immediately below, which was not.
>
> Current production export uses `meddra29Provider` backed by the
> authenticated MedDRA 29.1 service. WHODrug remains unavailable and its
> reported product name path is informational for validated export. Older
> historical sections below that say neither provider is configured describe
> the initial implementation, not the deployed state.

This document describes the rebuilt E2B(R3) pipeline in `src/services/e2b-r3/`,
its relationship to the still-live legacy generator (`src/services/api/e2b.ts`),
and exactly what remains blocked and why. It is written against two sources
of truth: the official ICH E2B(R3) ICSR schema package, and
`regulatory-assets/e2b-r3/Ondo_AEFI_E2B_R3_Developer_Spec.docx` (the
project-specific developer spec supplied by the user, referred to below as
"the Ondo spec"). Nothing in this document states or implies that NAFDAC or
VigiFlow has approved, accepted, or certified this pipeline — that has not
happened and cannot be claimed by this codebase.

## What "E2B(R3)" actually is here

- **Standard**: ICH E2B(R3) Implementation Guide, the current international
  format for exchanging Individual Case Safety Reports (ICSRs) with
  regulators and UMC's VigiFlow.
- **Real wire structure**: a nested HL7 v3 message — root
  `<MCCI_IN200100UV01>` transmission-acknowledgement wrapper containing one
  or more `<PORR_IN049016UV>` ICSR messages, namespace `urn:hl7-org:v3` —
  **not** the flat `<ichicsr><safetyreport>...` shape the original live
  generator produces (that shape is closer to E2B(R2)). Confirmed by direct
  inspection of the official ICH reference instance, not assumed.
- **Schema source**: `regulatory-assets/e2b-r3/official-ich/` — the official
  ICH ICSR XML Schema Set (v2.5), Reference Instances (v3.1), and Example
  Instances (v2.0), downloaded from FDA's published E2B(R3) guidance page.
  See `PROVENANCE.md` in that directory for exact source URLs, retrieval
  date, and checksums.

## Two pipelines currently exist in this repo

| | `src/services/api/e2b.ts` | `src/services/e2b-r3/` |
|---|---|---|
| Status | Live, wired to the `/e2b` page's download button | Not wired to any route yet |
| XML shape | Flat, E2B(R2)-like | Domain model only — no XML serializer yet |
| Patient privacy | Fixed this session (was exposing full names) | N/A — model stores only derived initials/nullFlavor |
| Purpose | Keep the shipped feature honest and non-harmful while the real rebuild is in progress | The actual E2B(R3)-conformant replacement, built to spec |

The old generator was not deleted or hidden — it's still what NAFDAC receives
today from this app if someone clicks Export. It was patched (commit
`b58477c`) to stop leaking patient names and to populate every real field
the source data actually supports, but it does not produce genuine E2B(R3)
XML and should not be described to anyone as such.

## New pipeline architecture (`src/services/e2b-r3/`)

```
RawLineListRow  →  mapRowToPVCase()  →  PVCase  →  validateBusinessRules() /
                       (mapping.ts)      (types.ts)   validateVigiFlowPreflight()
                                                            (validation.ts)
                                                                 │
                                                    splitIntoBatches()
                                                       (batching.ts)
                                                                 │
                                              [NOT YET BUILT: HL7 v3 serializer]
```

- **`types.ts`** — `PVCase`, the canonical domain model. Field names follow
  this codebase's convention, not E2B tag names — the XML shape is a
  serialization concern for a later stage, not baked into the model.
  Every field is annotated with the real E2B(R3) element number it will
  eventually serialize to (C.1.1, C.1.8.1, E.i.3.2a-f, G.k.1, H.1, etc.),
  taken from spec section 5 — never invented.
  - `RequiredValue<T>` forces every required-but-possibly-unknown element to
    carry an explicit HL7 nullFlavor (`NI`/`MSK`/`UNK`/`NA`/`ASKU`/`NASK`)
    instead of an empty string or a silent default.
  - `SeriousnessCriteria` (E.i.3.2a-f) lives on each `PVReaction`, not once
    per case — E2B(R3) has no case-level seriousness element, so the
    source's case-level "NON SERIOUS"/"SERIOUS" value cannot be safely
    decomposed into the six specific criteria without guessing which one(s)
    apply. That raw value is preserved on `PVCase.aggregateSeriousnessAsReported`
    for audit purposes but is never itself exported as a seriousness flag.
  - `OtherCaseIdentifiers` (C.1.9.1) is a discriminated union specifically so
    that "false" — which the spec confirms is not a legal E2B value for this
    element — cannot even be constructed by mistake.
- **`coding-provider.ts`** — the MedDRA/WHODrug coding boundary.
  `unavailableMedDraProvider` / `unavailableWhoDrugProvider` are the only
  implementations actually wired into the app; both mark every term
  `PROVIDER_UNAVAILABLE` honestly (a fourth, more precise status than a
  plain "unmapped" — see `CodingStatus` in `types.ts`: `MAPPED` / `UNMAPPED`
  / `INVALID` / `PROVIDER_UNAVAILABLE`, each meaning something different for
  what a reviewer should do next). No licensed dictionary is bundled,
  embedded, or ever will be — both are commercially licensed products
  (MedDRA via MSSO, WHODrug Global via UMC). `AuthorizedMappingTableMedDraProvider`
  / `AuthorizedMappingTableWhoDrugProvider` also exist as real, functioning
  implementations — but only over a mapping table explicitly supplied by
  the caller (never fabricated); no table is populated anywhere in this
  codebase, since Ondo's own reaction/outcome codebook has never been
  supplied. `WhoDrugCodedProduct` (in `types.ts`) carries the richer WHODrug
  Global C3 shape (MPID, substance, strength, pharmaceutical form, RID) a
  real provider could return — every extra field stays `undefined` until a
  real provider actually populates it.
- **`mapping.ts`** — `mapRowToPVCase()` turns one already-column-mapped
  line-list row into a `PVCase`. Splits multi-value reaction/product cells
  ("8,19,21", "PENTA,IPV,PCV") into separate reaction/product records
  instead of collapsing them into one field. Fields gated on open decisions
  D1–D4 (see below) are populated with the spec's own documented interim
  option where one exists, or left explicitly unresolved otherwise — never
  defaulted on the mapper's own authority.
- **`validation.ts`** — two-level, fail-closed gate:
  - `validateBusinessRules()` — the required administrative element set
    named explicitly in spec sections 6.3 and 9 (C.1.1, C.1.3, C.1.5, C.1.7,
    C.1.8, C.2.r.3, C.3.2) plus the four minimum-content criteria
    (identifiable patient, identifiable reporter, ≥1 reaction, ≥1
    suspect/interacting product).
  - `validateVigiFlowPreflight()` — the stricter validated-import gate: a
    genuinely MedDRA-coded reaction and a genuinely WHODrug-coded
    suspect/interacting product, plus a captured reporter qualification.
  - `runPreflight()` — aggregates both across a batch of cases into a
    `PreflightSummary` with per-code counts and an overall
    `READY_FOR_VALIDATED_IMPORT` / `BLOCKED` status.
- **`batching.ts`** — splits at the ICSR-object level (never by slicing XML
  text) at the documented VigiFlow limit of 100 ICSRs per transmission file,
  matching the spec's own worked example (231 cases → 100/100/31).
- **`serializer.ts`** — `PVCase[]` → real E2B(R3) XML (`serializeBatchToXml`).
  Every element's position was derived empirically by loading the official
  ICH reference instance into an XML tree and iteratively pruning it against
  the real downloaded XSD, keeping a removal only when the tree still
  validated — never typed from memory of the HL7 v3 R-MIM. Handles C.1.10
  follow-up (a linked-report `<id>`, present only when `previousTransmissionRef`
  is set — there's no separate boolean flag element in the schema).
- **`transmission-config.ts`** — the explicit, non-hardcoded home for the
  shape of decisions D2–D4 (sender/receiver identifiers, report type).
  `UNCONFIRMED_DEFAULT_CONFIG` is the shipped default — every field is a
  sentinel meaning "nobody has confirmed this yet." `isTransmissionConfigConfirmed()`
  checks sender organisation, sender identifier, receiver identifier, AND
  the separate `reportTypeConfirmed` flag — report type is gated
  independently of sender/receiver (a config can have D3 confirmed before
  D4 lands, or vice versa), and `reportType`'s mere presence (it always
  carries a syntactically valid value, even the `"4"` placeholder) is
  never treated as proof it was confirmed.
- **`regulatory-config.ts` / `regulatory-readiness.ts`** — the persistent,
  org-level configuration layer decisions D2–D4 actually live in now (no
  longer function-parameter-only). `OrgRegulatoryConfig` bundles an
  `E2bTransmissionConfig` with an
  open-ended reporter-qualification designation → code table (never
  hardcoded to any one source's vocabulary — CHEW, CHO, Nurse, Midwife,
  Doctor, HMIS, OIC, DENTAL, or anything else a line-list uses).
  `mergeOrgRegulatoryConfigIntoProfile` layers an org's own persisted
  mappings on top of a base `SourceProfile`'s hardcoded map (kept only as
  a seed), following the same "base + overlay, never mutate" pattern
  `runtime-profile.ts` already established for discovered codebooks.
  `computeOrganizationReadiness`/`summarizeCaseLevelBlockers` produce the
  two-tier readiness check the `/e2b` and `/settings` pages render:
  ORGANIZATION-level gaps (sender/receiver/report-type/outcome-codelist —
  resolved once by an admin) shown separately from CASE-level gaps (this
  job's rows have an unmapped designation, an unconfigured outcome).
  Persisted via `services/api/regulatory-config.ts` — one
  `pv_regulatory_config` row per org plus an open-ended
  `pv_reporter_qualification_mappings` table, both org-isolated by RLS
  exactly like every other `pv_*` table, every write audited via
  `recordAudit`. Configured from Settings → Regulatory Profiles → NAFDAC
  E2B(R3). Values are only ever entered by an admin — never inferred,
  copied from `docs/ONDO.xml`'s observed values, or defaulted from this
  document's own illustrative numbering.
- **`export.ts`** — the real, UI-wired pipeline for one line-list job:
  normalize → map → validate → VigiFlow preflight → batch → serialize,
  gated on both VigiFlow preflight passing AND the transmission config
  being confirmed (two independent gates, checked separately on purpose).
  Records an audit trail entry for every consequential step (preflight run,
  preflight blocked, batch generated, export generated, export downloaded).

## Batch wrapper (N.1), message header (N.2.r) and case identifiers

Three things here are easy to get wrong, and each was settled against the
official ICH package in `regulatory-assets/e2b-r3/official-ich/` rather than
from memory or from an E2B(R2)-era habit.

**N.1.1 is coded, and it is not the string `ichicsr`.** In R2 the batch
carried `<messagetype>ichicsr</messagetype>`. R3 has no such element: N.1.1
"Type of Messages in Batch" is `<name code="1"
codeSystem="2.16.840.1.113883.3.989.2.1.1.1"/>`, which is what every ICH
example instance emits, and what the developer spec (5.1) states — "Value
1 = ichicsr". Emitting the literal text would be an R2 shape in an R3
document and would not survive schema validation.

**The batch's own sender and receiver come after the messages.**
`MCCI_MT200100UV.Batch`'s content model is `id, creationTime,
securityText?, responseModeCode, versionCode?, interactionId,
referenceControlId?, name?, batchComment*, transmissionQuantity?,
batchTotalNumber?, choice(PORR_IN049016UV…)+, receiver, respondTo*,
sender, attentionLine*`. Reading the document, the trailing
`<receiver>/<sender>` pair looks misplaced; moving it ahead of the
`<PORR_IN049016UV>` messages makes the file schema-invalid (the validator
reports it confusingly as "expected attentionLine"). ICH's own reference
instance has the same trailing pair. Batch sender is N.1.3 (OID
...2.1.3.13) and batch receiver N.1.4 (...2.1.3.14); the message-level pair
is N.2.r.2 (...2.1.3.11) and N.2.r.3 (...2.1.3.12). Both pairs are filled
from the organization's configured transmission identifiers — never a
hardcoded regulator or receiver.

**N.2.r.1 and C.1.1 are one identifier, not two.** The spec (5.1) requires
`N.2.r.1 = C.1.1`, and both carry namespace OID ...2.1.3.1. The serializer
therefore reads `PVCase.caseSafetyReportId` for both; there is no separate
message-id scheme that could drift out of step. `C.1.8.1` carries the same
value (spec 5.2), and `C.1.8.2` — First Sender of This Case, OID
...2.1.1.3 — is emitted on every case and always has been.

## Honest current status

**Built and independently verified this session**: the HL7 v3 XML
serializer, wired into the `/e2b` page's real "Validated E2B(R3) export"
section (not just present in source — the UI button calls it, proven by a
dedicated `legacy-isolation.test.ts` regression test and manual re-grep).
Every generated XML artifact in `artifacts/e2b-r3/` was independently
re-validated against the official ICH XSD (via `lxml`) and confirmed
well-formed by a second, structurally independent parser (Python's stdlib
`ElementTree`/expat) — both checks were re-run directly, not merely quoted
from an earlier pass.

The current deployed export uses MedDRA 29.1. A source whose reaction field
holds local codes still needs its authoritative codebook; a source whose
reaction field holds words uses the corresponding verbatim profile. The
current Ondo-layout demo has no E2B data-blocked cases after its form and
footer corrections, but its C.1.7 decisions remain open. WHODrug is not
configured; the reported product name is exported under the documented
Option A policy. **Technical XSD validity is not the same thing as VigiFlow
acceptance or NAFDAC readiness** — no validated import has yet been run.

**Tests**: 143 tests passing across 13 files (up from 67/125 earlier this
session) — the increase covers the new provider abstraction, transmission
config, C.1.10 follow-up (5 explicit scenarios: initial report, follow-up
with a valid reference, follow-up with a missing reference correctly
blocked, a mixed batch, and date-based versioning), and legacy-generator
isolation. `npx tsc --noEmit -p .` clean for every e2b-r3/e2b.tsx/e2b.ts
file touched (pre-existing, unrelated errors remain in `linelist.ts`,
`psur.ts`, `demo/dataset.ts` — not part of this work). `npm run build`
succeeds.

## Open decisions (D1–D7) — from the Ondo spec, section 3

These require a decision from MedNova's leadership, Ondo State, and/or
NAFDAC/UMC — they are not something this codebase can resolve on its own,
and nothing below has been defaulted silently.

| ID | Decision | Status | Current pipeline behaviour |
|---|---|---|---|
| D1 | How is patient identity represented (initials vs. medical record number vs. nullFlavor)? | Interim: option (a) implemented | `mapRowToPVCase` derives initials ("ADEBOLA ESTHER" → "A.E.") when a patient identifier exists, since the spec itself lists this as a pre-approved option — not because D1 has been formally signed off |
| D2 | Who is the reporter (C.2.r.1 name), and how is `reporter_designation` bound to an Appendix I(F) qualification code? | **Mechanism built; values unresolved** | `reporter.name` is always `{present:false, nullFlavor:"NASK"}` regardless of D2 (source has no name column). `reporter.qualificationCode` resolves via `regulatory-config.ts`'s org-level, admin-editable, Appendix-I(F) designation→code table (Settings → Regulatory Profiles), seeded (not authoritatively confirmed) by `ondo-aefi.ts`'s example mappings. `E2B-REPORTER-QUALIFICATION-UNRESOLVED` case-level findings auto-discover a new/unmapped designation into that table so it appears there for an admin to configure — no code change needed to support a new designation |
| D3 | Report type (C.1.3) for routine AEFI surveillance — 1/3/4? | **Mechanism built; value unresolved** | `pv_regulatory_config.report_type_confirmed` is a separate, explicit boolean an admin must set — `report_type`'s mere presence (even the `"4"` placeholder) is never read as confirmation; every case is `BLOCKING` on `E2B-C1.3-UNRESOLVED` until an admin confirms the real value in Settings → Regulatory Profiles |
| D4 | Sender/receiver identifiers (C.3.2 and transmission-level identifiers), agreed bilaterally with NAFDAC | **Mechanism built; values unresolved** | Persisted per-org in `pv_regulatory_config`, configured from Settings → Regulatory Profiles. Unset fields resolve to the explicit sentinel (`"__UNCONFIRMED__"`); `isTransmissionConfigConfirmed()` returns `false` and blocks export until an admin enters real NAFDAC-supplied values |
| D5 | MedDRA subscription/version | **MedDRA 29.1 service deployed; clinical term review remains required** | `meddra29Provider` resolves exact LLTs through the authenticated backend. Local source codes still need an authoritative source codebook before MedDRA lookup. |
| D6 | Is WHODrug coding required by NAFDAC? (contact vigibase@who-umc.org) | **Unresolved** | `unavailableWhoDrugProvider` marks every product `PROVIDER_UNAVAILABLE`. `AuthorizedMappingTableWhoDrugProvider` exists as the same kind of real, unpopulated plumbing |
| D8 | C.1.7 — does the case fulfil local criteria for an expedited report? | **Rule agreed and in force** | Seriousness decides it: a case meeting any ICH/WHO seriousness criterion (death, life-threatening, hospitalisation, disability, congenital anomaly, other medically important) or recorded as serious by the file is recommended YES, plus the AEFI triggers WHO and Nigeria add (cluster, immunization error, community concern). Every framework checked expedites a serious case: ICH E2D, EU GVP VI, US FDA, NAFDAC GVP 2021 §5.72 (serious unexpected 72 hours, serious expected 15 days) and WHO/Nigeria AEFI surveillance (serious AEFI notified within 24 hours). Unexpectedness is deliberately not judged — it needs the product's labelling, which a line list does not carry. The rule is data, not code (`services/e2b-r3/c17-rule.ts`): any qualified assessor edits it under Settings → C.1.7, each change a new version signed with their password (`pv_e2b_c17_rules`). It RECOMMENDS only; a qualified assessor still finalizes every case, and "accept the recommendations" records one audited decision per case. Where a line list never states seriousness, the model reads that case and suggests an answer — stored apart from the assessment, never able to finalize |
| D7 | Validated vs. non-validated VigiFlow import | Recommend validated | `validateVigiFlowPreflight` is built assuming validated import is the target; if non-validated is chosen instead, this gate can be relaxed |

### Multiple line lists

Every uploaded line list is its own job and is processed independently —
any source profile, any number of uploads. Case identity is scoped per job:
`internalCaseId` is `<jobId>-<row>`, and when a line list has no `case_id`
column the C.1.1/C.1.8.1 id is `<prefix>-<job code>-<row>` (e.g.
`NG-MEDNOVA-3F9A1C2E-17`), where the job code is the last 8 alphanumerics
of the job id (`mapping.ts`'s `jobCaseCode`). Each line list is treated as
new cases, so ids never collide across uploads and stay stable when the
same line list is re-run. A line list that carries its own `case_id` uses
it unchanged.

## External dependencies

| Dependency | Status |
|---|---|
| Official ICH E2B(R3) schema package | Obtained — `regulatory-assets/e2b-r3/official-ich/` |
| Ondo AEFI reaction codebook (source category numbers → real terms) | **Not requested** |
| Ondo AEFI outcome codebook (raw source outcome codes) | **Not requested** |
| Batch/lot number data completeness | **Not requested** |
| MedDRA dictionary service (decision D5) | MedDRA 29.1 deployed for authenticated coding; external import and clinical coding acceptance remain unverified |
| WHODrug Global subscription (decision D6) | Not resolved |
| NAFDAC sender/receiver identifiers (decision D4) | Not resolved |
| ICH Appendix I(F) — ICH E2B code lists (the actual numeric values behind every coded element, per the developer spec section 10's "Reference package" table) | **Not obtained**. This repo's `regulatory-assets/e2b-r3/official-ich/` only has the schema set + reference/example instances, not this separate ICH-published document. Cross-checked this session (see `serializer.ts`'s `DRUG_CHARACTERIZATION_CODE`/`OUTCOME_CODE` doc comments): **G.k.1 (drug characterization) is now CONFIRMED** — the developer spec section 5.6 states its 1-4 codelist verbatim, matching this codebase exactly. **E.i.7 (outcome) is now application-controlled** — `outcome-codes.ts` binds the six concepts to the ICH E2B(R3) codelist (0 unknown, 1 recovered/resolved, 2 recovering/resolving, 3 not recovered/not resolved/ongoing, 4 recovered/resolved with sequelae, 5 fatal). It is no longer organization configuration: the legacy `pv_regulatory_config.outcome_codes` column is ignored and there is no longer an outcome-codelist readiness gate |

## Limitations honestly carried into the model

- `dateOfCreation`, `dateFirstReceived`, and `dateMostRecentInfo` are all set
  to the pipeline's processing timestamp — the source line-lists have no
  "date received" column. This is a conservative stand-in, not a fabricated
  historical date, and is flagged here as a known gap to close if Ondo State
  ever supplies a real received-date column.
- `PVPatient.ageUnit` is left unset whenever the source doesn't state a unit
  — guessing years vs. months for pediatric AEFI data would be actively
  dangerous, not merely imprecise.
- `followUp.isFollowUp` is always `false` — this pipeline only handles
  first-time transmissions today; there is no follow-up source yet.
