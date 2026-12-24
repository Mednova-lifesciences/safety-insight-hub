import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, RefreshCw, Undo2 } from "lucide-react";
import { PermissionGate } from "@/components/pv/permission-gate";
import { PageHeader, Paged, Section, StatusPill, type Tone } from "@/components/pv/primitives";
import { DraftBlocks } from "@/components/pv/draft-blocks";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useCurrentUser, usePermission } from "@/lib/auth";
import { currentActor } from "@/services/api/db";
import { cases as casesApi } from "@/services/api/cases";
import { literatureRuns } from "@/services/api/literature-runs";
import { productDocuments } from "@/services/api/product-documents";
import { psurDrafts, type PsurDraft } from "@/services/psur/draft/drafts";
import { PsurEvidencePreparation } from "@/components/pv/psur-evidence-preparation";
import { refreshDraftFacts } from "@/services/psur/draft/refresh";
import { evidenceForSection, isCentralApproval, isScreenableEvidence } from "@/services/psur/draft/literature-selection";
import { hasCompleteStrengthsAndForms } from "@/services/psur/draft/strengths-and-forms";
import { DraftDocumentReviewNotice } from "@/components/pv/draft-document-review-notice";
import { isProductCase } from "@/services/psur/draft/facts";
import { caseScopeIssues, hasLegacyCaseScope } from "@/services/psur/draft/case-scope";
import {
  INPUTS,
  SECTIONS,
  SECTION_BY_ID,
  sectionHeading,
  type DraftSectionId,
  type InputKey,
} from "@/services/psur/draft/template";
import { intervalFrom, longDate, sectionBlocks } from "@/services/psur/draft/content";
import { STATUS_LABELS, draftReadiness, type SectionStatus } from "@/services/psur/draft/status";
import { cn } from "@/lib/utils";
import { downloadDraftDocx, type DraftVersion } from "@/services/psur/draft/draft-docx";
import {
  presubmissionCheck,
  presubmissionSummary,
  type CheckResult,
} from "@/services/psur/draft/presubmission";
import { recordAudit } from "@/services/api/db";
import { ClipboardCheck, Download } from "lucide-react";
import { monitoring, type EvidenceRecord } from "@/services/api/monitoring";
import type { ApprovedExternalEvidence } from "@/services/psur/draft/drafts";
import { WORKFLOW_LABELS } from "@/types/pv";

const CHECK_TONE: Record<CheckResult, Tone> = {
  PASS: "success",
  ACTION: "warning",
  MANUAL: "info",
};
const CHECK_LABEL: Record<CheckResult, string> = {
  PASS: "Pass",
  ACTION: "Action needed",
  MANUAL: "Confirm by hand",
};

function FirstPsurReadinessPanel({ draft }: { draft: PsurDraft }) {
  const [loading, setLoading] = useState(true);
  const [documentCount, setDocumentCount] = useState(0);
  const [completedDocumentCount, setCompletedDocumentCount] = useState(0);
  const [literatureCount, setLiteratureCount] = useState(0);
  const [approvedLiteratureCount, setApprovedLiteratureCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      productDocuments.list(draft.productId),
      literatureRuns.evidenceForProduct(draft.productId),
    ])
      .then(([documents, literature]) => {
        if (!active) return;
        setDocumentCount(documents.length);
        setCompletedDocumentCount(
          documents.filter((document) =>
            document.versions.some((version) => version.uploadStatus === "UPLOADED"),
          ).length,
        );
        setLiteratureCount(literature.filter(isScreenableEvidence).length);
        setApprovedLiteratureCount(
          literature.filter(record => isScreenableEvidence(record) && isCentralApproval(record)).length,
        );
        setError(null);
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(
            caught instanceof Error ? caught.message : "Evidence readiness could not be checked.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [draft.productId]);

  const items = [
    {
      label: "Product document library",
      value: documentCount,
      detail:
        documentCount === 0
          ? "No supporting documents uploaded."
          : `${completedDocumentCount} of ${documentCount} logical documents has a completed version.`,
    },
    {
      label: "Literature evidence",
      value: literatureCount,
      detail:
        literatureCount === 0
          ? "No literature evidence retrieved for this product."
          : `${approvedLiteratureCount} record(s) marked for PSUR inclusion or context.`,
    },
    {
      label: "Interval case evidence",
      value: draft.facts?.interval.total ?? 0,
      detail: draft.facts
        ? `${draft.facts.interval.total} ICSR(s) in the reporting interval.`
        : "Refresh data from records before relying on case counts.",
    },
    {
      label: "Exposure evidence",
      value:
        draft.inputs.exposureNigeriaInterval ||
        draft.inputs.exposureNigeriaCumulative ||
        draft.inputs.exposureGlobal
          ? 1
          : 0,
      detail:
        draft.inputs.exposureNigeriaInterval ||
        draft.inputs.exposureNigeriaCumulative ||
        draft.inputs.exposureGlobal
          ? "At least one exposure field is recorded."
          : "Patient or population exposure has not been recorded.",
    },
    {
      label: "Evidence snapshot",
      value: draft.evidenceSnapshot ? 1 : 0,
      detail: draft.evidenceSnapshot
        ? `Frozen ${draft.evidenceSnapshot.takenAt}; hash ${draft.evidenceSnapshot.immutableHash.slice(0, 12)}`
        : "No immutable evidence snapshot has been saved.",
    },
  ];

  return (
    <Section
      title="First-PSUR evidence readiness"
      description="This readiness summary identifies missing evidence. It does not approve or generate regulatory claims."
    >
      {loading ? (
        <p className="text-sm text-muted-foreground">Checking evidence sources…</p>
      ) : error ? (
        <p className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={item.label}
              className="grid gap-1 rounded-md border border-border p-3 sm:grid-cols-[14rem_1fr]"
            >
              <div className="flex items-center gap-2">
                <StatusPill tone={item.value > 0 ? "success" : "warning"}>
                  {item.value > 0 ? "Available" : "Missing"}
                </StatusPill>
                <span className="text-sm font-medium">{item.label}</span>
              </div>
              <span className="text-sm text-muted-foreground">{item.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function PresubmissionPanel({ draft }: { draft: PsurDraft }) {
  const items = presubmissionCheck(draft);
  const sum = presubmissionSummary(items);
  return (
    <Section
      title="Pre-submission check"
      description="The draft checked the way NAFDAC's Review Officer will screen it: the 16 items of the PSUR Administrative Screening Checklist, plus the Nigerian requirements of the V4 evaluation form."
      actions={
        <div className="flex gap-2">
          <StatusPill tone="success">{sum.pass} pass</StatusPill>
          <StatusPill tone="warning">{sum.action} action</StatusPill>
          <StatusPill tone="info">{sum.manual} by hand</StatusPill>
        </div>
      }
    >
      <ul className="space-y-2">
        {items.map((i) => (
          <li
            key={i.key}
            className="grid gap-1 border-b border-border pb-2 last:border-0 sm:grid-cols-[8.5rem_1fr]"
          >
            <span>
              <StatusPill tone={CHECK_TONE[i.result]}>{CHECK_LABEL[i.result]}</StatusPill>
            </span>
            <span className="text-sm">
              <span className="font-medium">
                {i.number ? `${i.number}. ` : ""}
                {i.label}
              </span>
              <span className="block text-muted-foreground">{i.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export const Route = createFileRoute("/_app/psur-drafts/$draftId")({
  head: () => ({ meta: [{ title: "PSUR draft — MedNova PV Assist" }] }),
  component: () => (
    <PermissionGate permission="team.view">
      <DraftWorkspace />
    </PermissionGate>
  ),
});

const STATUS_TONE: Record<SectionStatus, Tone> = {
  NOT_APPLICABLE: "neutral",
  NEEDS_AUTHOR: "warning",
  NEEDS_DATA: "warning",
  READY_TO_REVIEW: "info",
  REVIEWED: "success",
};

const SOURCE_LABEL = {
  RECORDS: "Filled from your records",
  MIXED: "Records + author",
  AUTHOR: "Written by the author",
} as const;

function ApprovedEvidenceSelector({
  draft,
  sectionId,
  onChange,
  canEdit,
}: {
  draft: PsurDraft;
  sectionId: DraftSectionId;
  canEdit: boolean;
  onChange: (draft: PsurDraft) => void;
}) {
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [searched, setSearched] = useState(false);

  const { productId, periodStart, dlp } = draft;
  useEffect(() => {
    if (sectionId !== "S11" && sectionId !== "S14") return;
    let active = true;
    setLoadingSaved(true);
    literatureRuns.evidenceForProduct(productId)
      .then(records => { if (active) { setEvidence(evidenceForSection(records, { periodStart, dlp }, sectionId)); setSearched(true); } })
      .catch(error => { if (active) toast.error(error instanceof Error ? error.message : "Saved evidence could not be loaded."); })
      .finally(() => { if (active) setLoadingSaved(false); });
    return () => { active = false; };
  }, [productId, periodStart, dlp, sectionId]);
  if (sectionId === "S15" || sectionId === "S16") return (
    <Section title="Signal records" description="Product-linked candidates and reviewer assessments are synchronized from Signal Review when this draft opens or records are refreshed.">
      <Button asChild variant="outline" size="sm"><Link to="/signals" search={{ product: draft.productId, productName: draft.productName }}>Open signal review</Link></Button>
    </Section>
  );
  if (sectionId !== "S11" && sectionId !== "S14") return null;

  async function search() {
    setBusy(true);
    try {
      const result = await monitoring.sync({
        product_id: draft.productId,
        product: draft.productName,
        from_date: sectionId === "S14" ? new Date(Date.parse(draft.dlp) + 86400000).toISOString().slice(0, 10) : intervalFrom(draft),
        to_date: sectionId === "S14" ? new Date().toISOString().slice(0, 10) : draft.dlp,
        sources: [
          "pubmed",
          "europepmc",
          "openfda_drug",
          "openfda_device",
          "clinicaltrials",
          "fda_recalls",
          "nafdac",
          "ema",
          "mhra",
          "tga",
          "health_canada",
        ],
      });
      setEvidence(evidenceForSection(result.evidence, draft, sectionId));
      setSearched(true);
      try {
        const saved = await literatureRuns.save(draft.productId, draft.productName, result);
        setEvidence(evidenceForSection(await literatureRuns.evidenceForProduct(draft.productId), draft, sectionId));
        toast.success(`${result.evidence.length} external evidence record(s) retrieved and saved.`);
      } catch (err) {
        toast.error(
          `Evidence was retrieved, but could not be saved for your organisation: ${
            err instanceof Error ? err.message : "unknown error"
          }`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not search external evidence.");
    } finally {
      setBusy(false);
    }
  }

  async function loadSavedEvidence() {
    setLoadingSaved(true);
    try {
      const saved = await literatureRuns.evidenceForProduct(draft.productId);
      setEvidence(evidenceForSection(saved, draft, sectionId));
      setSearched(true);
      toast.success(`${saved.length} saved evidence record(s) loaded for ${draft.productName}.`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Saved external evidence could not be loaded.",
      );
    } finally {
      setLoadingSaved(false);
    }
  }

  async function toggle(record: EvidenceRecord, checked: boolean) {
    const actor = currentActor();
    const now = new Date().toISOString();
    const existing = draft.approvedExternalEvidence ?? [];
    let next: ApprovedExternalEvidence[];

    if (checked) {
      const found = existing.find((item) => item.internalId === record.internal_id);
      if (found) {
        next = existing.map((item) =>
          item.internalId === record.internal_id
            ? { ...item, psurSections: [...new Set([...item.psurSections, sectionId])] }
            : item,
        );
      } else {
        next = [
          ...existing,
          {
            internalId: record.internal_id,
            title: record.title,
            sourceName: record.source_name,
            sourceType: record.source_type,
            evidenceClass: record.evidence_class,
            jurisdiction: record.jurisdiction,
            ...(record.publication_date !== undefined
              ? { publicationDate: record.publication_date }
              : {}),
            retrievedAt: record.retrieved_at,
            originalUrl: record.original_url,
            ...(record.doi !== undefined ? { doi: record.doi } : {}),
            ...(record.pmid !== undefined ? { pmid: record.pmid } : {}),
            ...(record.abstract !== undefined ? { abstract: record.abstract } : {}),
            psurSections: [sectionId],
            signalStatus: record.signal_status,
            reviewer: actor.name,
            approvedAt: now,
          },
        ];
      }
    } else {
      next = existing
        .map((item) =>
          item.internalId === record.internal_id
            ? { ...item, psurSections: item.psurSections.filter((id) => id !== sectionId) }
            : item,
        )
        .filter((item) => item.psurSections.length > 0);
    }

    try {
      onChange(
        await psurDrafts.update(
          draft,
          { approvedExternalEvidence: next, evidenceSnapshot: undefined, sections: {
            ...draft.sections,
            [sectionId]: { ...draft.sections[sectionId], reviewed: undefined },
            S20: { ...draft.sections.S20, reviewed: undefined },
            S21: { ...draft.sections.S21, reviewed: undefined },
          } },
          `External evidence selection updated for ${sectionHeading(SECTION_BY_ID[sectionId])}`,
        ),
      );
      toast.success(
        checked
          ? "External evidence approved for this PSUR section."
          : "Evidence removed from this PSUR section.",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save evidence selection.");
    }
  }

  const approved = draft.approvedExternalEvidence ?? [];

  return (
    <Section
      title="Reviewer-approved external evidence"
      description="Approved literature from central monitoring loads automatically for this reporting period. Review additional evidence only if needed; separate searches are optional."
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy || loadingSaved}
            onClick={loadSavedEvidence}
          >
            {loadingSaved ? "Loading…" : "Load saved Literature results"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy || loadingSaved} onClick={search}>
            {busy ? "Searching…" : "Search external sources"}
          </Button>
        </div>
      }
    >
      {!searched ? (
        <p className="text-sm text-muted-foreground">
          Loading saved monitoring evidence…
        </p>
      ) : evidence.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No relevant saved evidence is available for this section. The source-health results remain visible on the Literature &
          Global Safety Monitoring page.
        </p>
      ) : (
        <div className="max-h-96 space-y-2 overflow-y-auto">
          {evidence.map((record) => {
            const isApproved = approved.some(
              (item) =>
                item.internalId === record.internal_id && item.psurSections.includes(sectionId),
            );
            const centrallySelected = approved.some(item => item.internalId === record.internal_id &&
              item.psurSections.includes(sectionId) && item.selectionOrigin === "LITERATURE_MONITORING");
            return (
              <label
                key={record.internal_id}
                className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3"
              >
                <Checkbox
                  checked={isApproved}
                  disabled={!canEdit || centrallySelected}
                  onCheckedChange={(checked) => void toggle(record, checked === true)}
                  aria-label={`Approve ${record.title}`}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{record.title}</span>
                  <span className="mono-num block text-xs text-muted-foreground">
                    {record.source_name} · {record.jurisdiction} ·{" "} 
                    {record.publication_date ?? "Date not reported"}
                  </span>
                  {centrallySelected ? <span className="block text-xs text-primary">Approved via Literature Monitoring — change the decision there.</span> : null}
                  {record.evidence_class === "PASSIVE_SURVEILLANCE" ? (
                    <span className="mt-1 block text-xs text-warning">
                      Suspected association; not proof of causality or incidence.
                    </span>
                  ) : null}
                  <a
                    className="mt-1 block text-xs text-primary underline"
                    href={record.original_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open original source
                  </a>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </Section>
  );
}

function SectionEditor({
  draft,
  id,
  canEdit,
  status,
  onChange,
  onDirtyChange,
}: {
  draft: PsurDraft;
  id: DraftSectionId;
  canEdit: boolean;
  status: SectionStatus;
  onChange: (d: PsurDraft) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const s = SECTION_BY_ID[id];
  const [values, setValues] = useState<Partial<Record<InputKey, string>>>({});
  const [naReason, setNaReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [narrative, setNarrative] = useState("");
  const [narrativeDirty, setNarrativeDirty] = useState(false);

  useEffect(() => {
    setValues(Object.fromEntries(s.inputs.map((k) => [k, draft.inputs[k] ?? ""])));
    setNaReason(draft.sections[id]?.notApplicable?.reason ?? "");
    setNarrative(draft.sectionNarratives?.[id] ?? "");
    setNarrativeDirty(false);
    // Reset only when switching section, not on every save of this one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const dirty = s.inputs.some((k) => (values[k] ?? "") !== (draft.inputs[k] ?? ""));
  useEffect(() => {
    onDirtyChange(dirty || narrativeDirty);
    return () => onDirtyChange(false);
  }, [dirty, narrativeDirty, onDirtyChange]);
  const isNa = status === "NOT_APPLICABLE";

  async function run(fn: () => Promise<PsurDraft>, ok: string, afterSave?: () => void) {
    setBusy(true);
    try {
      onChange(await fn());
      afterSave?.();
      toast.success(ok);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <ApprovedEvidenceSelector draft={draft} sectionId={id} onChange={onChange} canEdit={canEdit} />
      <Section
        title={sectionHeading(s)}
        description={s.guidance}
        actions={
          <div className="flex items-center gap-2">
            <StatusPill tone="neutral">{SOURCE_LABEL[s.source]}</StatusPill>
            <StatusPill tone={STATUS_TONE[status]}>{STATUS_LABELS[status]}</StatusPill>
          </div>
        }
      >
        <p className="label-caps mb-2">As it will print</p>
        <DraftBlocks blocks={sectionBlocks(draft, id)} />
      </Section>

      {s.inputs.length > 0 && !isNa ? (
        <Section
          title="Author input"
          description="Manager-approved document values are prefilled here. Review or edit them before submission. Empty required fields print as a highlighted placeholder."
        >
          <div className="space-y-3">
            {s.inputs.map((k) => {
              const def = INPUTS[k];
              return (
                <div key={k} className="space-y-1">
                  <Label htmlFor={`in-${k}`}>
                    {def.label}{" "}
                    {def.required ? null : (
                      <span className="text-xs text-muted-foreground">(optional)</span>
                    )}
                  </Label>
                  {def.multiline ? (
                    <Textarea
                      id={`in-${k}`}
                      rows={4}
                      disabled={!canEdit}
                      value={values[k] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
                    />
                  ) : (
                    <Input
                      id={`in-${k}`}
                      disabled={!canEdit}
                      value={values[k] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
                    />
                  )}
                  <p className="text-xs text-muted-foreground">{def.hint}</p>
                  {k === "strengthsAndForms" &&
                  values[k]?.trim() &&
                  !hasCompleteStrengthsAndForms(values[k]) ? (
                    <p className="text-sm text-amber-700">
                      Incomplete: include the ingredient strengths and dosage form, with the
                      explicit dose basis for liquids. Load a complete approved document proposal or
                      correct this value using the source.
                    </p>
                  ) : null}
                </div>
              );
            })}
            {canEdit ? (
              <div className="flex gap-2">
                <Button size="sm" disabled={busy || !dirty} onClick={() => run(() => psurDrafts.saveInputs(draft, values), "Saved.")}>{busy ? "Saving…" : "Save"}</Button>
                <Button size="sm" variant="ghost" disabled={busy || !dirty} onClick={() => setValues(Object.fromEntries(s.inputs.map(k => [k,draft.inputs[k] ?? ""])))}>Discard unsaved input changes</Button>
              </div>
            ) : null}
          </div>
        </Section>
      ) : null}

      {!isNa ? (
        <Section
          title="Report-specific section narrative"
          description="This saved text is authoritative for this PSUR and is used in the Word export. It does not change the source case, catalog or signal records."
        >
          <div className="space-y-2">
            <Textarea
              rows={8}
              disabled={!canEdit}
              value={narrative}
              onChange={(e) => {
                setNarrative(e.target.value);
                setNarrativeDirty(true);
              }}
              placeholder="Write or revise the complete narrative for this report section."
            />
            {canEdit ? (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={busy || !narrativeDirty}
                  onClick={() =>
                    run(
                      () => psurDrafts.saveSectionNarrative(draft, id, narrative),
                      "Section narrative saved.",
                      () => setNarrativeDirty(false),
                    )
                  }
                >
                  {busy ? "Saving…" : "Save narrative"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || !narrativeDirty}
                  onClick={() => {
                    setNarrative(draft.sectionNarratives?.[id] ?? "");
                    setNarrativeDirty(false);
                  }}
                >
                  Cancel changes
                </Button>
              </div>
            ) : null}
          </div>
        </Section>
      ) : null}

      {s.naAllowed && canEdit ? (
        <Section
          title="Not applicable"
          description="Only if this section genuinely does not apply. The reason is printed in the section."
        >
          <div className="space-y-2">
            <Textarea
              rows={2}
              aria-label="Reason not applicable"
              placeholder="State why this section does not apply."
              value={naReason}
              onChange={(e) => setNaReason(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              {s.naSuggestion && !naReason ? (
                <Button size="sm" variant="ghost" onClick={() => setNaReason(s.naSuggestion!)}>
                  Use suggested wording
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !naReason.trim()}
                onClick={() =>
                  run(
                    () =>
                      psurDrafts.setSection(
                        draft,
                        id,
                        { notApplicable: { reason: naReason.trim() } },
                        "marked not applicable",
                      ),
                    "Marked not applicable.",
                  )
                }
              >
                Mark not applicable
              </Button>
              {isNa ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => psurDrafts.setSection(draft, id, {}, "not-applicable mark removed"),
                      "Section is applicable again.",
                    )
                  }
                >
                  <Undo2 className="size-3.5" /> It does apply
                </Button>
              ) : null}
            </div>
          </div>
        </Section>
      ) : null}

      {canEdit && !isNa ? (
        <div className="flex flex-wrap items-center gap-2">
          {status === "REVIEWED" ? (
            <>
              <StatusPill tone="success">
                Reviewed by {draft.sections[id]?.reviewed?.by} ·{" "}
                {draft.sections[id]?.reviewed?.at.slice(0, 16).replace("T", " ")}
              </StatusPill>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  run(
                    () =>
                      psurDrafts.setSection(
                        draft,
                        id,
                        { ...draft.sections[id], reviewed: undefined },
                        "review withdrawn",
                      ),
                    "Review withdrawn.",
                  )
                }
              >
                <Undo2 className="size-3.5" /> Withdraw review
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              disabled={busy || status !== "READY_TO_REVIEW" || dirty || narrativeDirty}
              onClick={() =>
                run(
                  () =>
                    psurDrafts.setSection(
                      draft,
                      id,
                      {
                        ...draft.sections[id],
                        reviewed: { by: currentActor().name, at: new Date().toISOString() },
                      },
                      "reviewed",
                    ),
                  "Section marked reviewed.",
                )
              }
            >
              <CheckCircle2 className="size-4" /> I have reviewed this section as it will print
            </Button>
          )}
          {status === "NEEDS_AUTHOR" ? (
            <span className="text-xs text-muted-foreground">
              Complete the highlighted placeholders first.
            </span>
          ) : null}
          {status === "NEEDS_DATA" ? (
            <span className="text-xs text-muted-foreground">Refresh data from records first.</span>
          ) : null}
          {dirty ? (
            <span className="text-xs text-muted-foreground">Save your changes first.</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CaseInclusionPanel({
  draft,
  onSaved,
}: {
  draft: PsurDraft;
  onSaved: (draft: PsurDraft) => void;
}) {
  const canManage = usePermission("catalog.manage") && draft.status === "DRAFT";
  const [selectedIds, setSelectedIds] = useState<string[]>(draft.excludedCaseIds ?? []);
  const [search, setSearch] = useState("");
  const [reason, setReason] = useState(draft.caseExclusionReason ?? "");
  const [saving, setSaving] = useState(false);
  const query = useQuery({
    queryKey: ["psur-case-inclusion", draft.productId],
    queryFn: () => casesApi.list(),
    enabled: canManage,
  });

  if (!canManage) {
    return (
      <Section title="Case inclusion">
        <p className="text-sm text-muted-foreground">
          Valid suspected reports are included regardless of workflow status. A PV Manager can
          document exclusions for duplicates or nonqualifying records.
          {(draft.excludedCaseIds?.length ?? 0) > 0
            ? ` ${draft.excludedCaseIds!.length} record(s) have a documented exclusion.`
            : ""}
        </p>
      </Section>
    );
  }

  const matchingCases = (query.data ?? [])
    .filter((c) => isProductCase(c, { id: draft.productId, name: draft.productName }))
    .sort((a, b) => a.receivedDate.localeCompare(b.receivedDate) || a.id.localeCompare(b.id));
  const validCount = matchingCases.filter((c) => caseScopeIssues(c).length === 0).length;
  const candidates = matchingCases;
  const selected = new Set(selectedIds);
  const selectedExcludedCount = candidates.filter((c) => selected.has(c.id)).length;
  const filteredCandidates = candidates.filter((c) =>
    `${c.id} ${c.product} ${c.reaction}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const hasChanges =
    [...selectedIds].sort().join("\n") !== [...(draft.excludedCaseIds ?? [])].sort().join("\n") ||
    reason.trim() !== (draft.caseExclusionReason ?? "");

  async function saveSelection() {
    if (selectedIds.length > 0 && !reason.trim()) {
      toast.error("Record why these reports are excluded from this PSUR.");
      return;
    }
    setSaving(true);
    try {
      const currentCandidates = new Set(candidates.map((c) => c.id));
      const ids = selectedIds.filter((id) => currentCandidates.has(id));
      onSaved(await psurDrafts.setExcludedCaseIds(draft, ids, reason));
      setSelectedIds(ids);
      toast.success(
        "Case inclusion saved. Refresh the records before reviewing the updated draft.",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the case inclusion.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Section
      title="Case inclusion"
      description="Valid suspected reports contribute before closure. Select a record only to exclude it, with a documented reason."
    >
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {validCount} record(s) meet the minimum ICSR criteria; {selectedExcludedCount} of{" "}
          {candidates.length} matching record(s) are selected for exclusion. Reports received after
          the data lock point appear separately as late-breaking information. An included report
          does not establish a confirmed signal or change the benefit-risk conclusion.
        </p>
        {hasLegacyCaseScope(draft.facts) ? (
          <p role="alert" className="text-sm text-destructive">
            Refresh records to replace the previous case scope before reviewing or exporting a clean draft.
          </p>
        ) : null}
        {draft.facts?.excludedCases?.some(c => !c.reviewed) ? (
          <p role="alert" className="text-sm text-destructive">
            Resolve incomplete intake records or document their disposition before exporting a clean draft.
          </p>
        ) : null}
        {query.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading matching cases…
          </p>
        ) : null}
        {query.isError ? (
          <p role="alert" className="text-sm text-destructive">
            Could not load cases for inclusion: {query.error.message}
          </p>
        ) : null}
        {query.data ? (
          <>
            <Input
              aria-label="Search cases for reviewed exclusion"
              placeholder="Search by case ID, product, or reaction"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {filteredCandidates.length ? (
              <Paged items={filteredCandidates}>
                {(pageCases) => (
                  <ul className="space-y-2">
                    {pageCases.map((c) => (
                      <li key={c.id}>
                        <label className="flex items-start gap-3 rounded-md border p-3 text-sm">
                          <Checkbox
                            aria-label={`Exclude ${c.id} from this draft`}
                            checked={selected.has(c.id)}
                            onCheckedChange={(checked) =>
                              setSelectedIds((ids) =>
                                checked === true
                                  ? [...new Set([...ids, c.id])]
                                  : ids.filter((id) => id !== c.id),
                              )
                            }
                          />
                          <span>
                            <span className="font-medium">{c.id}</span>
                            <span className="block text-xs text-muted-foreground">
                              Received {c.receivedDate} · {WORKFLOW_LABELS[c.workflowStep]} ·{" "}
                              {c.reaction}
                              {c.receivedDate > draft.dlp ? " · after DLP" : ""}
                              {caseScopeIssues(c).length ? ` · Needs follow-up: ${caseScopeIssues(c).join("; ")}` : ""}
                            </span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </Paged>
            ) : (
              <p className="text-sm text-muted-foreground">
                No matching cases are available for review.
              </p>
            )}
          </>
        ) : null}
        {selectedIds.length > 0 ? (
          <div className="space-y-1.5">
            <Label htmlFor="manual-case-reason">Reason for excluding these reports</Label>
            <Textarea
              id="manual-case-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For duplicates, identify the retained case; for nonqualifying records, document the follow-up and disposition."
            />
          </div>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          disabled={
            !hasChanges ||
            saving ||
            query.isPending ||
            query.isError ||
            (selectedIds.length > 0 && !reason.trim())
          }
          onClick={saveSelection}
        >
          {saving ? "Saving…" : "Save case selection"}
        </Button>
        <p className="text-xs text-muted-foreground">
          Changing this list removes the previous data snapshot. Then choose “Refresh data from
          records” above; data-based sections must be reviewed again.
        </p>
      </div>
    </Section>
  );
}

function DraftWorkspace() {
  const { draftId } = Route.useParams();
  const user = useCurrentUser();
  const canEdit = usePermission("case.assign");
  const queryClient = useQueryClient();
  const [syncError, setSyncError] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["psur-draft", draftId],
    queryFn: async () => {
      const saved = await psurDrafts.get(draftId);
      if (!canEdit || saved.status !== "DRAFT") return saved;
      let current = saved;
      try {
        current = (await psurDrafts.loadApprovedInputs(saved.id)).draft;
        const refreshed = await refreshDraftFacts(current, user?.organisation ?? "The holder", true);
        setSyncError(null);
        return refreshed;
      } catch (error) {
        setSyncError(error instanceof Error ? error.message : "Records could not be synchronized.");
        return current;
      }
    },
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [selected, setSelected] = useState<DraftSectionId | "CHECK">("TITLE_PAGE");
  const contentRef = useRef<HTMLDivElement>(null);
  // Picking a section low in the list leaves the page scrolled down; bring
  // the chosen section's start back into view.
  useEffect(() => {
    const el = contentRef.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start" });
  }, [selected]);
  const [exporting, setExporting] = useState<DraftVersion | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingDocumentFields, setLoadingDocumentFields] = useState(false);
  const [sectionDirty, setSectionDirty] = useState(false);
  const [preparingEvidence, setPreparingEvidence] = useState(false);
  const [documentLoadRevision, setDocumentLoadRevision] = useState(0);

  const chooseSection = (id: DraftSectionId | "CHECK") => {
    if (sectionDirty && id !== selected) { toast.warning("Save or discard the current section edits before switching sections."); return; }
    setSelected(id);
  };

  const setDraft = (d: PsurDraft) => {
    queryClient.setQueryData(["psur-draft", draftId], d);
    queryClient.invalidateQueries({ queryKey: ["psur-drafts"] });
  };

  if (query.isPending || query.isFetching) return <p className="p-6 text-sm text-muted-foreground">Loading and synchronizing draft…</p>;
  if (query.error || !query.data)
    return <p className="p-6 text-sm text-destructive">{query.error?.message ?? "Not found."}</p>;

  const draft = query.data;
  const readiness = draftReadiness(draft);

  async function exportDocx(version: DraftVersion) {
    setExporting(version);
    toast.message(
      version === "clean" ? "Preparing clean PSUR draft…" : "Preparing working PSUR draft…",
    );
    try {
      if (sectionDirty) throw new Error("Save your section edits before exporting.");
      let current = draft;
      if (canEdit && draft.status === "DRAFT") {
        const loaded = (await psurDrafts.loadApprovedInputs(draft.id)).draft;
        if (loaded.updatedAt !== draft.updatedAt) setDraft(loaded);
        current = await refreshDraftFacts(loaded, user?.organisation ?? "The holder", true);
        if (current !== loaded) setDraft(current);
      }
      if (version === "clean" && !draftReadiness(current).cleanAllowed)
        throw new Error("Records changed. Review the affected sections before exporting a clean draft.");
      await downloadDraftDocx(current, version);
      await recordAudit({
        action: version === "clean" ? "PSUR_DRAFT_EXPORTED_CLEAN" : "PSUR_DRAFT_EXPORTED_WORKING",
        entity: "PsurDraft",
        entityId: draft.id,
        newValue: `${draft.productName}, DLP ${draft.dlp}`,
      });
      toast.success(
        version === "clean" ? "Clean PSUR draft downloaded." : "Working PSUR draft downloaded.",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The draft could not be exported.");
    } finally {
      setExporting(null);
    }
  }

  async function refresh() {
    setRefreshing(true);
    try {
      if (sectionDirty) throw new Error("Save your section edits before refreshing.");
      if (draft.status !== "DRAFT") throw new Error("Only editable drafts can be refreshed.");
      const { draft: current } = await psurDrafts.loadApprovedInputs(draft.id);
      setDraft(current);
      setDraft(await refreshDraftFacts(current, user?.organisation ?? "The holder", true));
      setSyncError(null);
      toast.success("Data refreshed from the records.");
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "Could not read the records.");
      toast.error(err instanceof Error ? err.message : "Could not read the records.");
    } finally {
      setRefreshing(false);
    }
  }

  async function loadDocumentFields() {
    setLoadingDocumentFields(true);
    try {
      const result = await psurDrafts.loadApprovedInputs(draft.id);
      setDraft(result.draft);
      setDocumentLoadRevision((revision) => revision + 1);
      toast.success(`Loaded ${result.changed.length} approved document field(s).`);
      if (result.skipped.length)
        toast.message(
          `Kept authored values for: ${result.skipped.map((key) => INPUTS[key].label).join(", ")}. Review these against the document decisions.`,
        );
      try {
        setDraft(await refreshDraftFacts(result.draft, user?.organisation ?? "The holder", true));
        setSyncError(null);
      } catch {
        setSyncError("The document fields were saved but records could not be refreshed.");
        toast.message(
          "Document fields were saved. Refresh data from records to update the evidence snapshot.",
        );
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not load approved document fields.",
      );
    } finally {
      setLoadingDocumentFields(false);
    }
  }

  return (
    <>
      <PageHeader
        title={`PSUR draft — ${draft.productName}`}
        description={`Reporting interval ${longDate(intervalFrom(draft))} to ${longDate(draft.dlp)} · data lock point ${longDate(draft.dlp)}${draft.ibd ? ` · IBD ${longDate(draft.ibd)}` : draft.ibdUnavailableReason ? " · IBD NIL (basis recorded)" : ""}`}
        meta={
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={readiness.cleanAllowed ? "success" : "neutral"}>
              {readiness.done} of {readiness.total} sections done
            </StatusPill>
            <StatusPill tone={draft.facts ? "neutral" : "warning"}>
              {draft.facts
                ? `Records read ${draft.facts.takenAt.slice(0, 16).replace("T", " ")}`
                : "Records not read yet"}
            </StatusPill>
            <StatusPill tone="neutral">
              {draft.documentEvidence?.length ?? 0} approved document fields loaded
            </StatusPill>
          </div>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {canEdit && draft.status === "DRAFT" ? (
              <Button
                size="sm"
                variant="outline"
                disabled={preparingEvidence || loadingDocumentFields || refreshing || !!exporting || sectionDirty}
                title={
                  sectionDirty
                    ? "Save your section edits before loading document fields."
                    : undefined
                }
                onClick={() => void loadDocumentFields()}
              >
                {loadingDocumentFields
                  ? "Loading document fields..."
                  : "Load approved document fields"}
              </Button>
            ) : null}
            <Button asChild size="sm" variant="ghost">
              <Link to="/psur-drafts">
                <ArrowLeft className="size-4" /> All drafts
              </Link>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={preparingEvidence || !!exporting || sectionDirty || refreshing || loadingDocumentFields}
              onClick={() => exportDocx("working")}
            >
              <Download className="size-4" />
              {exporting === "working" ? "Preparing…" : "Working draft (Word)"}
            </Button>
            <Button
              size="sm"
              disabled={preparingEvidence || !!exporting || !readiness.cleanAllowed || !!syncError || sectionDirty || refreshing}
              title={
                readiness.cleanAllowed
                  ? undefined
                  : "Every section must be reviewed or marked not applicable first."
              }
              onClick={() => exportDocx("clean")}
            >
              <Download className="size-4" />
              {exporting === "clean" ? "Preparing…" : "Clean draft (Word)"}
            </Button>
            {canEdit && draft.status === "DRAFT" ? (
              <Button
                size="sm"
                variant="outline"
                disabled={preparingEvidence || refreshing || loadingDocumentFields || sectionDirty || !!exporting}
                title={
                  sectionDirty ? "Save your section edits before refreshing the draft." : undefined
                }
                onClick={refresh}
              >
                <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
                {refreshing ? "Reading records…" : "Refresh data from records"}
              </Button>
            ) : null}
          </div>
        }
      />
      {sectionDirty ? <p role="status" className="mx-6 mt-3 rounded-md border border-warning p-3 text-sm">Unsaved section changes. Save or discard them before switching sections or exporting.</p> : null}
      {syncError ? <div role="alert" className="mx-6 mt-4 rounded-md border border-warning bg-warning-soft p-3 text-sm"><strong>Records could not be synchronized.</strong> The saved snapshot is displayed, but clean export is blocked until a successful refresh. {syncError}</div> : null}
      <div className="px-6 pt-4">
        <DraftDocumentReviewNotice productId={draft.productId} productName={draft.productName} />
      </div>
      {canEdit && draft.status === "DRAFT" ? <div className="px-6 pt-4"><PsurEvidencePreparation draft={draft} organisation={user?.organisation ?? "The holder"} disabled={sectionDirty || refreshing || loadingDocumentFields || !!exporting} onSaved={(updated)=>{setDraft(updated);setDocumentLoadRevision(r=>r+1);}} onBusy={setPreparingEvidence}/></div> : null}
      <div className="px-6 pt-4">
        <CaseInclusionPanel draft={draft} onSaved={setDraft} />
      </div>
      <div className="grid gap-4 p-6 lg:grid-cols-[17rem_1fr]">
        <nav className="panel h-fit p-2 lg:sticky lg:top-16">
          <ul className="space-y-0.5">
            <li>
              <button
                type="button"
                onClick={() => chooseSection("CHECK")}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm font-medium",
                  selected === "CHECK" ? "bg-accent" : "hover:bg-muted",
                )}
              >
                <ClipboardCheck className="size-4" /> Pre-submission check
              </button>
            </li>
            {SECTIONS.map((s) => {
              const st = readiness.statuses[s.id];
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => chooseSection(s.id)}
                    className={cn(
                      "flex w-full items-start justify-between gap-2 rounded px-2 py-1.5 text-left text-sm",
                      selected === s.id ? "bg-accent" : "hover:bg-muted",
                    )}
                  >
                    <span className="min-w-0">{sectionHeading(s)}</span>
                    <span
                      className={cn(
                        "mt-1 size-2 shrink-0 rounded-full",
                        st === "REVIEWED" || st === "NOT_APPLICABLE"
                          ? "bg-success"
                          : st === "READY_TO_REVIEW"
                            ? "bg-info"
                            : "bg-warning",
                      )}
                      aria-label={STATUS_LABELS[st]}
                      title={STATUS_LABELS[st]}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <div ref={contentRef} className="min-w-0 scroll-mt-20">
          {selected === "CHECK" ? (
            <div className="space-y-4">
              <FirstPsurReadinessPanel draft={draft} />
              <PresubmissionPanel draft={draft} />
            </div>
          ) : (
            <SectionEditor
              key={`${selected}-${documentLoadRevision}`}
              draft={draft}
              id={selected}
              canEdit={canEdit && draft.status === "DRAFT" && !loadingDocumentFields && !refreshing}
              status={readiness.statuses[selected]}
              onChange={setDraft}
              onDirtyChange={setSectionDirty}
            />
          )}
        </div>
      </div>
    </>
  );
}
