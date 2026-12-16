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
import { psurDrafts, type PsurDraft } from "@/services/psur/draft/drafts";
import { refreshDraftFacts } from "@/services/psur/draft/refresh";
import { isProductCase } from "@/services/psur/draft/facts";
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
}: {
  draft: PsurDraft;
  sectionId: DraftSectionId;
  onChange: (draft: PsurDraft) => void;
}) {
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [interpretations, setInterpretations] = useState<Record<string, string>>({});

  if (!(["S11", "S14", "S15"] as DraftSectionId[]).includes(sectionId)) return null;

  useEffect(() => {
    let cancelled = false;
    monitoring.saved(draft.productId)
      .then((result) => {
        if (cancelled) return;
        setEvidence(result.evidence);
        setLoaded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoaded(true);
        toast.error(err instanceof Error ? err.message : "Could not load persisted monitoring evidence.");
      });
    return () => { cancelled = true; };
  }, [draft.productId]);

  async function decide(record: EvidenceRecord, status: "INCLUDE_IN_PSUR" | "EXCLUDE_FROM_PSUR") {
    const actor = currentActor();
    const now = new Date().toISOString();
    const existing = draft.approvedExternalEvidence ?? [];
    const found = existing.find((item) => item.internalId === record.internal_id);
    const item: ApprovedExternalEvidence = found ? {
      ...found,
      psurSections: status === "INCLUDE_IN_PSUR"
        ? [...new Set([...found.psurSections, sectionId])]
        : found.psurSections.filter((id) => id !== sectionId),
      inclusionStatus: status,
      reviewerComment: comments[record.internal_id]?.trim() || found.reviewerComment,
      psurInterpretation: interpretations[record.internal_id]?.trim() || found.psurInterpretation,
      reviewer: actor.name,
      approvedAt: now,
    } : {
      internalId: record.internal_id,
      title: record.title,
      sourceName: record.source_name,
      sourceType: record.source_type,
      evidenceClass: record.evidence_class,
      jurisdiction: record.jurisdiction,
      publicationDate: record.publication_date,
      retrievedAt: record.retrieved_at,
      originalUrl: record.original_url,
      doi: record.doi,
      pmid: record.pmid,
      abstract: record.abstract,
      psurSections: status === "INCLUDE_IN_PSUR" ? [sectionId] : [],
      signalStatus: record.signal_status,
      reviewer: actor.name,
      approvedAt: now,
      inclusionStatus: status,
      reviewerComment: comments[record.internal_id]?.trim(),
      psurInterpretation: interpretations[record.internal_id]?.trim(),
    };
    const next = status === "INCLUDE_IN_PSUR"
      ? [...existing.filter((entry) => entry.internalId !== record.internal_id), item]
      : [...existing.filter((entry) => entry.internalId !== record.internal_id), ...(item.psurSections.length ? [item] : [])];
    setBusy(true);
    try {
      await monitoring.decide({
        evidence_id: record.internal_id,
        inclusion_status: status,
        reviewer_comment: item.reviewerComment,
        psur_interpretation: item.psurInterpretation,
      });
      onChange(await psurDrafts.update(draft, { approvedExternalEvidence: next }, `External evidence selection updated for ${sectionHeading(SECTION_BY_ID[sectionId])}`));
      toast.success(status === "INCLUDE_IN_PSUR" ? "Evidence included in the PSUR." : "Evidence excluded from the PSUR.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save evidence selection.");
    } finally {
      setBusy(false);
    }
  }

  const approved = draft.approvedExternalEvidence ?? [];

  return (
    <Section
      title="Reviewer-approved external evidence"
      description="Persisted, retrieved evidence for this product. Inclusion decisions do not change formal signal decisions."
    >
      {!loaded ? (
        <p className="text-sm text-muted-foreground">Loading persisted monitoring evidence…</p>
      ) : evidence.length === 0 ? (
        <p className="text-sm text-muted-foreground">No persisted evidence is available for this product. Run monitoring on the Literature page to retrieve and save evidence.</p>
      ) : (
        <div className="max-h-96 space-y-2 overflow-y-auto">
          {evidence.map((record) => {
            const isApproved = approved.some((item) => item.internalId === record.internal_id && item.psurSections.includes(sectionId));
            return (
              <div key={record.internal_id} className="space-y-2 rounded-md border border-border p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="block text-sm font-medium">{record.title}</span>
                    <span className="mono-num block text-xs text-muted-foreground">
                      {record.source_name} · {record.jurisdiction} · {record.publication_date ?? "Date not reported"}
                    </span>
                    {record.doi ? <span className="block text-xs text-muted-foreground">DOI: {record.doi}</span> : null}
                    {record.pmid ? <span className="block text-xs text-muted-foreground">PMID: {record.pmid}</span> : null}
                    {record.evidence_class === "PASSIVE_SURVEILLANCE" ? (
                      <span className="mt-1 block text-xs text-warning">Suspected association; not proof of causality or incidence.</span>
                    ) : null}
                  </div>
                  <StatusPill tone={isApproved ? "success" : "neutral"}>
                    {isApproved ? "Included" : "Not included"}
                  </StatusPill>
                </div>
                {record.original_url ? (
                  <a className="block text-xs text-primary underline" href={record.original_url} target="_blank" rel="noreferrer">Open original source</a>
                ) : null}
                <div className="grid gap-2 sm:grid-cols-2">
                  <Textarea
                    rows={2}
                    value={comments[record.internal_id] ?? ""}
                    onChange={(e) => setComments((v) => ({ ...v, [record.internal_id]: e.target.value }))}
                    placeholder="Reviewer comment"
                  />
                  <Textarea
                    rows={2}
                    value={interpretations[record.internal_id] ?? ""}
                    onChange={(e) => setInterpretations((v) => ({ ...v, [record.internal_id]: e.target.value }))}
                    placeholder="PSUR interpretation"
                  />
                </div>
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void decide(record, "INCLUDE_IN_PSUR")}>Include in PSUR</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(record, "EXCLUDE_FROM_PSUR")}>Exclude</Button>
                </div>
              </div>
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
}: {
  draft: PsurDraft;
  id: DraftSectionId;
  canEdit: boolean;
  status: SectionStatus;
  onChange: (d: PsurDraft) => void;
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
  const isNa = status === "NOT_APPLICABLE";

  async function run(fn: () => Promise<PsurDraft>, ok: string) {
    setBusy(true);
    try {
      onChange(await fn());
      toast.success(ok);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <ApprovedEvidenceSelector draft={draft} sectionId={id} onChange={onChange} />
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
          description="Only what you write here is printed as your text. Empty required fields print as a highlighted placeholder."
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
                </div>
              );
            })}
            {canEdit ? (
              <Button
                size="sm"
                disabled={busy || !dirty}
                onClick={() => run(() => psurDrafts.saveInputs(draft, values), "Saved.")}
              >
                {busy ? "Saving…" : "Save"}
              </Button>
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
              disabled={busy || status !== "READY_TO_REVIEW" || dirty}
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
  const canManage = usePermission("catalog.manage");
  const [selectedIds, setSelectedIds] = useState<string[]>(draft.manualCaseIds ?? []);
  const [search, setSearch] = useState("");
  const [reason, setReason] = useState(draft.manualCaseReason ?? "");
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
          Cases at Closed status are included automatically. A PV Manager or Administrator can
          manually include other cases for this draft.
          {(draft.manualCaseIds?.length ?? 0) > 0
            ? ` ${draft.manualCaseIds!.length} non-closed case(s) have been selected.`
            : ""}
        </p>
      </Section>
    );
  }

  const matchingCases = (query.data ?? [])
    .filter((c) => isProductCase(c, { id: draft.productId, name: draft.productName }))
    .sort((a, b) => a.receivedDate.localeCompare(b.receivedDate) || a.id.localeCompare(b.id));
  const closedCount = matchingCases.filter((c) => c.workflowStep === "CLOSED").length;
  const candidates = matchingCases.filter((c) => c.workflowStep !== "CLOSED");
  const selected = new Set(selectedIds);
  const selectedManualCount = candidates.filter((c) => selected.has(c.id)).length;
  const filteredCandidates = candidates.filter((c) =>
    `${c.id} ${c.product} ${c.reaction}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const hasChanges =
    [...selectedIds].sort().join("\n") !== [...(draft.manualCaseIds ?? [])].sort().join("\n") ||
    reason.trim() !== (draft.manualCaseReason ?? "");

  async function saveSelection() {
    if (selectedIds.length > 0 && !reason.trim()) {
      toast.error("Record why these non-closed cases belong in this PSUR.");
      return;
    }
    setSaving(true);
    try {
      const currentCandidates = new Set(candidates.map((c) => c.id));
      const ids = selectedIds.filter((id) => currentCandidates.has(id));
      onSaved(await psurDrafts.setManualCaseIds(draft, ids, reason));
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
      description="Closed cases are included automatically. A PV Manager can explicitly include other matching cases for this draft."
    >
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {closedCount} closed case(s) will be included automatically; {selectedManualCount} of{" "}
          {candidates.length} non-closed case(s) are selected manually. Included cases received
          after the data lock point appear as late-breaking information.
        </p>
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
              aria-label="Search cases for manual inclusion"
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
                No non-closed matching cases are available for manual inclusion.
              </p>
            )}
          </>
        ) : null}
        {selectedIds.length > 0 ? (
          <div className="space-y-1.5">
            <Label htmlFor="manual-case-reason">Reason for including non-closed cases</Label>
            <Textarea
              id="manual-case-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why these cases are suitable for this PSUR before closure."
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
  const query = useQuery({
    queryKey: ["psur-draft", draftId],
    queryFn: () => psurDrafts.get(draftId),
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

  const setDraft = (d: PsurDraft) => {
    queryClient.setQueryData(["psur-draft", draftId], d);
    queryClient.invalidateQueries({ queryKey: ["psur-drafts"] });
  };

  if (query.isPending) return <p className="p-6 text-sm text-muted-foreground">Loading draft…</p>;
  if (query.error || !query.data)
    return <p className="p-6 text-sm text-destructive">{query.error?.message ?? "Not found."}</p>;

  const draft = query.data;
  const readiness = draftReadiness(draft);

  async function exportDocx(version: DraftVersion) {
    setExporting(version);
    try {
      await downloadDraftDocx(draft, version);
      await recordAudit({
        action: version === "clean" ? "PSUR_DRAFT_EXPORTED_CLEAN" : "PSUR_DRAFT_EXPORTED_WORKING",
        entity: "PsurDraft",
        entityId: draft.id,
        newValue: `${draft.productName}, DLP ${draft.dlp}`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The draft could not be exported.");
    } finally {
      setExporting(null);
    }
  }

  async function refresh() {
    setRefreshing(true);
    try {
      setDraft(await refreshDraftFacts(draft, user?.organisation ?? "The holder"));
      toast.success("Data refreshed from the records.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read the records.");
    } finally {
      setRefreshing(false);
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
          </div>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="ghost">
              <Link to="/psur-drafts">
                <ArrowLeft className="size-4" /> All drafts
              </Link>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!!exporting}
              onClick={() => exportDocx("working")}
            >
              <Download className="size-4" />
              {exporting === "working" ? "Preparing…" : "Working draft (Word)"}
            </Button>
            <Button
              size="sm"
              disabled={!!exporting || !readiness.cleanAllowed}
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
            {canEdit ? (
              <Button size="sm" variant="outline" disabled={refreshing} onClick={refresh}>
                <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
                {refreshing ? "Reading records…" : "Refresh data from records"}
              </Button>
            ) : null}
          </div>
        }
      />
      <div className="px-6 pt-4">
        <CaseInclusionPanel draft={draft} onSaved={setDraft} />
      </div>
      <div className="grid gap-4 p-6 lg:grid-cols-[17rem_1fr]">
        <nav className="panel h-fit p-2 lg:sticky lg:top-16">
          <ul className="space-y-0.5">
            <li>
              <button
                type="button"
                onClick={() => setSelected("CHECK")}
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
                    onClick={() => setSelected(s.id)}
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
            <PresubmissionPanel draft={draft} />
          ) : (
            <SectionEditor
              key={selected}
              draft={draft}
              id={selected}
              canEdit={canEdit}
              status={readiness.statuses[selected]}
              onChange={setDraft}
            />
          )}
        </div>
      </div>
    </>
  );
}
