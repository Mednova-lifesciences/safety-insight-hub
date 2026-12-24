# Sygen organization audit

Audit started 23 December 2026 and completed 24 December 2026 (Africa/Lagos). Target: https://pv-assist.mednovalife.com, **SYGEN Pharmaceuticals Limited**.

## Scope and handling of live data

The audit used the actual Sygen organization, with three temporary accounts for PV Manager, PV Coordinator and Field Associate. Business writes used a clearly labelled audit product, synthetic reporters/patients, a dedicated branch and a working PSUR draft. Existing personnel passwords were preserved. The original 19-product catalog, original product documents and original PSUR draft were preserved. Test business records and copied uploads were removed after verification, audit sessions were revoked, and temporary accounts were removed. Immutable audit events were retained.

Supporting-document tests used copies of the supplied Sygen NGC Expectorant registration certificate, SmPC and previous PSUR. The image-intake fixture contained synthetic information only. No regulatory submission, email or WhatsApp message was sent.

## Verified user journeys

| Area | Observed result |
| --- | --- |
| Sign-in and navigation | All three roles signed in to Sygen. Thirteen routes per role were exercised; restricted field-associate routes displayed the access restriction. |
| Drug catalog | Add, search, pagination, edit and save worked; the product search profile persisted with the new drug. |
| Registration | A new registration persisted and linked to the correct catalog product. |
| Branches and reporting link | Branch creation, organization-specific QR display and anonymous branch-link reporting worked. The reported branch and intake channel persisted. |
| Case intake and handoffs | A field-associate report reached the coordinator; transitions through Triage, Coding, Review, QC and Regulatory ready persisted. The manager closed it with password confirmation. Closure is an administrative workflow state, not proof of causality. |
| Coding | The coordinator selected and accepted the exact MedDRA Rash term; the coded reaction persisted. |
| Image extraction | Reporter/patient/reaction information was extracted into editable ICSR fields. The extracted patient age could be corrected before submission. |
| Product documents | Certificate, SmPC and previous PSUR uploads completed, with saved versions, completed extraction and source-linked field proposals. |
| Source approval | Reviewed pack size and indication values saved correctly. Coordinators could not approve manager-only application of document fields. Replaying an approval was idempotent. |
| Document-to-draft flow | **Load approved document fields** imported the approved indication and provenance into an existing working draft. Refresh and Word export succeeded. Unreviewed source proposals were not treated as approved facts. |
| Literature retrieval | A live NGC search exercised PubMed, Europe PMC, EMA and MHRA. PubMed and Europe PMC returned 25 records each before deduplication/filtering; the resulting 12 scientific records had traceable HTTPS sources and ingredient matches. EMA/MHRA returned zero matches for that run. |
| Literature assessment | Detailed title/context review identified veterinary, topical and nonclinical evidence that should not receive the same relevance classification as direct human-product evidence. The classifier changes below address that distinction. |
| Quality control | Browser source registration and CSV export worked. Deployed database checks verified routine sampling of at least 10% of registered reports, independent reviewers, mandatory checklist completion, periodic journal selection and full-issue reread requirements. |
| Calendar and draft export | Schedule persistence, draft creation, refresh and nonempty working Word export succeeded. |
| Monthly reports and mobile | Monthly Word download worked. Coordinator mobile navigation reached QC at 390 × 844 without horizontal page overflow. |
| Tenant permissions | Another organization's user could not read Sygen cases or product documents; field associates could not write the catalog or perform restricted QC actions. |

Targeted reruns resolved test-harness timing, pagination and repeat-run fixture issues. Private raw reports retain those attempts alongside the successful checks; passing page navigation is not counted as proof of every button or every possible input combination.

## Changes made

### PSUR case scope

The former rule automatically selected only closed cases and required manual selection of open cases. The revised rule includes valid suspected reports regardless of workflow closure. It checks for an identifiable reporter, identifiable patient, suspect product, suspected reaction and valid receipt date. Missing criteria and future dates remain visible for reconciliation rather than silently becoming a nil-report assertion.

Receipt dates determine interval inclusion: start-exclusive, data-lock-point-inclusive. Later reports remain separately identified as late-breaking. Repeated IDs are counted once. A possible-duplicate flag alone does not discard a report; a manager documents exclusions and the retained/disposed record. Exclusions invalidate the previous evidence snapshot and review marks. Clean export is blocked while unresolved excluded intake records remain, and older closed-only snapshots require refresh.

The database guard requires a PV Manager, an editable draft, an exclusion reason of at least ten characters, and cases belonging to the draft's product and organization. It also invalidates stale evidence if a caller omits the client-side reset. The additive migration was rehearsed inside a rollback-only transaction, applied, and retested against the deployed database. Local migration filename matches the applied migration version: `20261223225556_psur_case_scope_guard.sql`.

The candidate frontend was tested against the same Sygen database using a local production build. Its snapshot included one closed and one open valid report, changed from two to one after a documented exclusion, and returned to two when that exclusion was removed. No signal was automatically created by including those cases.

### Literature relevance

Veterinary reports without established applicability to a human medicine now receive **UNCERTAIN**, rather than strong product relevance. Clearly different administration routes and nonclinical studies receive **RELATED_PRODUCT** with an explicit contextual-evidence explanation. Human overdose evidence remains potentially relevant; it is not discarded merely because the product is normally used as a cough medicine. Exact product matches and existing source/reviewer controls remain in place.

### Preserved PSUR format

The report template, Word exporter and Word master-layout files were not changed. Existing sections, headings, tables, page layout and export structure remain in use. The changes affect case scope, reconciliation checks, evidence classification and reviewer controls.

## Validation

- Full frontend regression suite: **5,124 passed, 2 skipped, 0 failed**.
- Selected Python regression suite covering document extraction, monitoring, source matching, provenance, PSUR appraisal and related API safeguards: **124 passed**.
- TypeScript check: passed.
- Production builds: passed; a Node production preview was used for candidate browser verification after local Vite/TanStack preview startup problems.
- Candidate PSUR browser verification against live Sygen data: **3 groups passed**.
- Deployed database/RLS/QC/document/exclusion verification: **7 groups passed**; the test transaction was rolled back.
- Security-advisor comparison: the new trigger introduced no additional advisor findings.

Private evidence is under ignored `e2e-out/sygen-audit/`: navigation inventories, workflow results, document extraction, literature retrieval, source-review/QC checks, candidate scope checks, database checks, test reports, exported documents and cleanup evidence. Credentials, sessions, clinical reference documents and raw private artifacts are excluded from this commit.

## Remaining readiness items

1. **Product schedules:** 18 of the original 19 catalog products had no approved PSUR schedule at the start of this audit. The NGC Expectorant schedule describes a historical 2019–2024 interval with IBD recorded as unavailable. That history does not establish a future recurring regulatory frequency. These require verified product-specific information and manager approval.
2. **Current source records:** the supplied certificate includes a 2024 expiry date. Current renewal evidence was not supplied in this audit. The certificate and later product documents also name different manufacturer/legal entities; reconcile the applicable versions before replacing controlled product information.
3. **Literature coverage and decisions:** this live retrieval run covered four selected services. Other source integrations, ongoing weekly coverage and article-level PSUR inclusion still require their own operational/reviewer checks. Ingredient matching does not by itself establish clinical relevance or a confirmed signal. The retrieved original-product evidence remains available for review.
4. **Delivery and submission:** outbound email/WhatsApp delivery and actual regulator submission were not exercised. The anonymous reporting link itself was exercised successfully.
5. **Platform hardening:** existing security advisories include the vector extension in the public schema and disabled leaked-password protection. Anonymous reporting RPCs and role-gated SECURITY DEFINER RPCs also produce advisory warnings; their intended public/staff access should not be indiscriminately revoked. These findings are separate from the new trigger and the verified tenant/role controls.

## Automation follow-up completed 24 December 2026

Document processing creates a first calendar schedule when current source excerpts establish the reporting interval and the required dates. An explicitly stated initial report period stays tied to those dates. A registration expiry date by itself leaves the schedule incomplete. The documents dialog displays the processing outcome, and existing calendar settings are protected.

Sygen's Supabase job `sygen-create-due-psur-draft` checks every five minutes for a due schedule. It reuses an existing draft for the same product and period and records the run in the same transaction. Opening or refreshing an editable draft loads approved source fields and refreshes the safety records while preserving authored values. The existing PSUR format is preserved.

The browser test used a labelled Sygen test product and followed an uploaded document through live extraction, calendar creation and draft creation. The rollback-only checks in `e2e/sygen-audit-schedules.cjs --deployed` replayed the saved NGC and DAGA evidence, tested schedule creation and submission rollover, and verified scheduled draft recovery. The original 18 unscheduled products still need sufficient product-specific evidence. The Render workspace currently has no deployed document cron for background processing retries, and scheduled literature retrieval was not configured.

## Basis for the case-inclusion rule

[NAFDAC Good Pharmacovigilance Practice guidelines](https://www.nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/PVG_GUIDELINES/NAFDAC-Guidelines-on-Good-Pharmacovigilance-2021.pdf) describe minimum ICSR criteria and follow-up of incomplete reports. [EMA GVP Module VII](https://www.ema.europa.eu/en/documents/scientific-guideline/guideline-good-pharmacovigilance-practices-gvp-module-vii-periodic-safety-update-report_en.pdf) describes evaluation of available safety data, reporting intervals and aggregate benefit-risk assessment. Administrative case closure is not a substitute for those criteria or for scientific signal assessment. Product-specific conclusions and regulatory actions remain reviewer decisions.

## Reproducing the audit

The `e2e/sygen-audit-*.cjs` scripts require the configured server-side connection and explicitly authorized access to Sygen. `sygen-audit-probe.cjs --provision` creates labelled role accounts; workflow, document, review and database scripts use the ignored private run manifest. `sygen-audit-case-scope.cjs` accepts `SYGEN_AUDIT_BASE_URL` for a candidate frontend connected to the same database. `sygen-audit-cleanup.cjs --cleanup` checks the audit marker and organization before removing its fixtures, preserves the original catalog and audit events, revokes sessions and removes the temporary accounts. Start a fresh private run manifest for another audit after cleanup.
