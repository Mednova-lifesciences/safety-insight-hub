import "@/components/pv/linelist-workbench.css";
import { Link, createFileRoute } from "@tanstack/react-router";
import { PermissionGate } from "@/components/pv/permission-gate";
import { useEffect, useRef, useState } from "react";
import { Download, FileText, Sparkles, Upload, Wrench } from "lucide-react";
import { toast } from "sonner";
import {
  linelist as linelistApi,
  describeRow,
  fixActionableCount,
  isStaleForTermChoices,
} from "@/services/api/linelist";
import {
  E2bReadinessBanner,
  FixAction,
  ParsingOptionsPanel,
  ReactionTermsPanel,
} from "@/components/pv/linelist-e2b-panels";
import { CodeListPanel } from "@/components/pv/linelist-code-list-panel";
import { listSourceProfiles } from "@/services/e2b-r3/source-profiles/registry";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { demoLineListIssues, demoLineListJobs } from "@/services/demo/dataset";
import { usePvQuery } from "@/lib/data-source";
import { useLineListJob, type FullLineListJob } from "@/lib/use-linelist-job";
import { StaleJobError } from "@/services/api/linelist-job-store";
import { isNotConfigured } from "@/services/api/client";
import { AUTO_FIX_ENABLED, RULE_BASED_DETECTION_ENABLED } from "@/services/api/feature-flags";
import {
  EmptyState,
  Pager,
  PageHeader,
  paginate,
  QueryBoundary,
  Section,
  SourceTag,
  StatusPill,
} from "@/components/pv/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { LineListDecisionControl } from "@/components/pv/linelist-decision-control";
import { LineListChangesPanel } from "@/components/pv/linelist-changes-panel";
import {
  ClusterFlagsCard,
  CrossFileDuplicatesPanel,
  validatedJobsKey,
} from "@/components/pv/linelist-cross-file-panels";
import { notHeld } from "@/services/api/linelist-change-log";
import {
  decidedRowsWithoutIssues,
  decisionCounts,
  issuesForFilter,
  keptOnly,
  type DecisionFilter,
} from "@/services/api/linelist-decisions";
import type { LineListIssue, LineListJob } from "@/types/pv";
import { RepeatUploadNotice, useRepeatUploads } from "@/components/pv/linelist-repeat-notice";
import { useSameFileGuard } from "@/components/pv/psur-submission-relation";
import { findSameLineListFile } from "@/services/api/linelist-repeats";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/line-list")({
  // ?job= opens one line list — the batch/facility flags link to their cases.
  validateSearch: (search: Record<string, unknown>): { job?: string } =>
    typeof search["job"] === "string" && search["job"] ? { job: search["job"] } : {},
  head: () => ({
    meta: [
      { title: "Line-list processing, MedNova PV Assist" },
      {
        name: "description",
        content:
          "Upload, map, normalise and validate messy line-lists before preparing E2B(R3) output.",
      },
      { property: "og:title", content: "Line-list processing, MedNova PV Assist" },
      {
        property: "og:description",
        content: "AI-assisted line-list cleaning and validation with full issue visibility.",
      },
    ],
  }),
  component: () => (
    <PermissionGate permission="linelist.process">
      <LineListPage />
    </PermissionGate>
  ),
});

function LineListPage() {
  const jobs = usePvQuery(
    ["linelist", "jobs"],
    () => linelistApi.jobs(),
    () => demoLineListJobs,
  );
  const { job: jobFromLink } = Route.useSearch();
  const [selected, setSelected] = useState<string | null>(jobFromLink ?? null);
  useEffect(() => {
    if (jobFromLink) setSelected(jobFromLink);
  }, [jobFromLink]);
  // A selected job that is not in the list yet (just uploaded, list not yet
  // refetched) shows nothing rather than falling back to the first job: the
  // fallback put the PREVIOUS file on screen, and Re-run validation then
  // validated that file instead of the one just uploaded.
  const listed = jobs.data?.data ?? [];
  const activeJob = selected ? listed.find((j) => j.id === selected) : listed[0];
  const repeats = useRepeatUploads(listed.map((j) => j.id).join(","));
  // The list leaves each job's rows out; the open one is read in full for
  // the case IDs beside its issues and changes.
  const fullJob = useLineListJob(activeJob);
  const issues = usePvQuery(
    ["linelist", "issues", activeJob?.id ?? "none"],
    () => linelistApi.issues(activeJob!.id),
    () => demoLineListIssues,
  );
  // A line list last checked before the latest term, outcome or designation
  // choice — one the background update after that choice did not reach —
  // is brought up to date when it is opened. Asked once per job per visit.
  const [catchingUp, setCatchingUp] = useState(false);
  const askedAboutChoices = useRef(new Set<string>());
  useEffect(() => {
    const job = activeJob;
    if (!job || askedAboutChoices.current.has(job.id)) return;
    askedAboutChoices.current.add(job.id);
    let current = true;
    void (async () => {
      try {
        const last = await linelistApi.lastTermChoiceAt();
        if (!current || !isStaleForTermChoices(job, last)) return;
        setCatchingUp(true);
        // Skipped if the background update after the choice reached this
        // line list first: the listing it was opened from can be older.
        await linelistApi.recheckIfStale(job.id, last);
        if (current) {
          void jobs.refetch();
          void issues.refetch();
        }
      } catch {
        /* left as it was; Re-run validation still brings it up to date */
      } finally {
        if (current) setCatchingUp(false);
      }
    })();
    return () => {
      current = false;
    };
    // The job's identity is what matters; the queries are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeJob?.id]);

  // Automatic selection checks every reaction and the embedded legend.
  // A reviewer can still choose an explicit source form; code meanings
  // always come from a codebook, never from the detection heuristic.
  const [sourceProfileId, setSourceProfileId] = useState("auto");
  const [uploading, setUploading] = useState(false);
  const sameFile = useSameFileGuard(
    findSameLineListFile,
    "If you upload it again, its cases are counted once, signals, flags and observed vs expected use the first upload.",
  );
  const [validating, setValidating] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilter>("ALL");
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [jobsPage, setJobsPage] = useState(1);
  const [onlyE2bBlockers, setOnlyE2bBlockers] = useState(false);
  const [view, setView] = useState("mapping");
  const [codebookOpenJob, setCodebookOpenJob] = useState<string | null>(null);
  const needsCodebook = !!issues.data?.data.some(
    (issue) => issue.code === "REACTION_CODEBOOK_MISSING",
  );
  useEffect(() => {
    if (needsCodebook && activeJob) setCodebookOpenJob(activeJob.id);
  }, [needsCodebook, activeJob?.id]);
  const [search, setSearch] = useState("");
  const [inspection, setInspection] = useState<{
    jobId: string;
    row: number;
    column: string;
    code: string;
    message: string;
  } | null>(null);
  const inspectButton = useRef<HTMLButtonElement | null>(null);
  const inspected =
    inspection && inspection.jobId === activeJob?.id
      ? issues.data?.data.find(
          (issue) =>
            issue.row === inspection.row &&
            issue.column === inspection.column &&
            issue.code === inspection.code &&
            issue.message === inspection.message,
        )
      : undefined;

  function goToReview() {
    setView("review");
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const panel = document.getElementById("linelist-review");
        panel?.focus({ preventScroll: true });
        panel?.scrollIntoView({ block: "start" });
      }),
    );
  }

  function openFileSection(hash: string) {
    inspectButton.current = null;
    if (hash === "#code-list" && activeJob) setCodebookOpenJob(activeJob.id);
    if (hash === "#reaction-terms") setView("review");
    setInspection(null);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const target = document.getElementById(hash.slice(1));
        target?.scrollIntoView({ block: "start" });
      }),
    );
  }
  useEffect(() => {
    const followHash = () => {
      if (["#code-list", "#how-to-read", "#reaction-terms"].includes(window.location.hash)) {
        openFileSection(window.location.hash);
      }
    };
    followHash();
    window.addEventListener("hashchange", followHash);
    return () => window.removeEventListener("hashchange", followHash);
  }, [activeJob?.id]);

  useEffect(() => {
    setSearch("");
    setInspection(null);
  }, [activeJob?.id]);

  async function onFile(file: File) {
    setUploading(true);
    try {
      const { proceed, fileSha256 } = await sameFile.check(file);
      if (!proceed) return;
      const created = await linelistApi.upload(
        file,
        sourceProfileId,
        fileSha256 ? { fileSha256 } : {},
      );
      // Show the file just uploaded, so Re-run validation acts on it and
      // not on whichever job happened to be on screen before. The list is
      // refreshed first, so the new job is there the moment it is selected.
      await jobs.refetch();
      setSelected(created.id);
      setView(created.stage === "FAILED" ? "review" : "mapping");
      if (created.stage === "FAILED") {
        toast.error("This file could not be read. Review the file-level error below.");
      } else {
        toast.success("File uploaded. Column mapping is ready for review.");
      }
      setJobsPage(1);
    } catch (err) {
      toast.error(
        isNotConfigured(err)
          ? "Service temporarily unavailable, the file was not uploaded or processed."
          : err instanceof Error
            ? err.message
            : "Upload failed.",
      );
    } finally {
      setUploading(false);
    }
  }

  async function runValidate(jobId: string) {
    setValidating(true);
    try {
      const result = await linelistApi.validate(jobId);
      setAiNotice(
        result.aiUsed
          ? null
          : (result.aiError ??
              (RULE_BASED_DETECTION_ENABLED
                ? "AI analysis unavailable, showing rule-based findings only."
                : "AI analysis unavailable, rule-based detection is currently disabled, so no issues were flagged.")),
      );
      toast.success(
        result.aiUsed
          ? RULE_BASED_DETECTION_ENABLED
            ? "Validated with AI + rule-based checks."
            : "Validated with AI (rule-based detection disabled)."
          : RULE_BASED_DETECTION_ENABLED
            ? "Validated with rule-based checks (AI unavailable)."
            : "Validated, no findings (AI unavailable, rule-based detection disabled).",
      );
      issues.refetch();
      jobs.refetch();
    } catch (err) {
      toast.error(
        err instanceof StaleJobError
          ? err.message
          : isNotConfigured(err)
            ? "Service temporarily unavailable, validation was not run."
            : "Validation failed.",
      );
    } finally {
      setValidating(false);
    }
  }

  return (
    <div
      className="linelist-workbench"
      onClickCapture={(event) => {
        const anchor = (event.target as HTMLElement).closest("a");
        const hash = anchor?.getAttribute("href");
        if (hash && ["#code-list", "#how-to-read", "#reaction-terms"].includes(hash)) {
          event.preventDefault();
          openFileSection(hash);
        }
      }}
    >
      {sameFile.dialog}
      <PageHeader
        title="Line-list processing"
        description="Upload a file, check its findings, and decide which cases to keep, drop, or hold."
        meta={jobs.data ? <SourceTag source={jobs.data.source} /> : null}
      />

      <div className="space-y-4 p-6">
        <Section
          title="Upload a line-list"
          description="Upload a CSV or XLSX file. Automatic detection checks reactions and any embedded codebook."
          className="linelist-upload"
        >
          <div className="min-w-0">
            <p id="source-form-label" className="label-caps mb-1">
              Source form
            </p>
            <Select value={sourceProfileId} onValueChange={setSourceProfileId}>
              <SelectTrigger aria-labelledby="source-form-label" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Automatic detection (recommended)</SelectItem>
                {listSourceProfiles().map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="mt-1 text-xs text-muted-foreground">
              Embedded codebooks are used automatically. If reactions contain unresolved codes,
              supply their meanings in the codebook section above the workspace tabs. Reactions
              written in words do not need a local codebook. You can override the source form when
              you know its format.
            </p>
          </div>
          <label className="linelist-upload-target flex cursor-pointer flex-col items-center gap-2 rounded-md border border-dashed border-border px-6 py-5 text-center hover:bg-muted/50 focus-within:ring-2 focus-within:ring-primary">
            <Upload className="size-5 text-muted-foreground" />
            <span className="text-sm font-medium">
              {uploading ? "Uploading…" : "Choose a CSV or XLSX file"}
            </span>
            <span className="text-xs text-muted-foreground">
              Maximum one file per processing job.
            </span>
            <input
              type="file"
              accept=".csv,.xlsx"
              className="sr-only"
              disabled={uploading}
              onChange={(e) => {
                const f = e.target.files?.[0];
                // Clear the input immediately (before the async upload
                // even starts) so the browser never retains this File on
                // the element — otherwise a later stray event on the same
                // input can silently resubmit the same file as a second
                // upload, without the user choosing a file again.
                e.target.value = "";
                if (f) onFile(f);
              }}
            />
          </label>
        </Section>

        {activeJob && (
          <header className="linelist-file-header">
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">Selected file</p>
              <h2 className="mt-1 break-words text-xl font-semibold">{activeJob.filename}</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {activeJob.rows} rows | {activeJob.stage.replaceAll("_", " ").toLowerCase()}
              </p>
              <p className="mt-1 text-sm font-medium text-muted-foreground">
                Source:{" "}
                {listSourceProfiles().find((profile) => profile.id === activeJob.sourceProfileId)
                  ?.name ?? "Legacy source form"}
              </p>
            </div>
            <div className="linelist-file-picker min-w-0">
              <label className="mb-1 block text-xs font-medium" htmlFor="linelist-job">
                Switch file
              </label>
              <select
                id="linelist-job"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={activeJob.id}
                disabled={uploading || validating || fixing}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setView("mapping");
                }}
              >
                {listed.map((job) => (
                  <option key={job.id} value={job.id}>
                    {job.filename} | {job.uploadedAt.slice(0, 10)} | {job.uploadedAt.slice(11, 19)}
                  </option>
                ))}
              </select>
            </div>
          </header>
        )}
        {activeJob && (
          <p className="text-sm text-muted-foreground">
            {activeJob.stage === "FAILED"
              ? "This file could not be read. Open Review Issues for the error and upload a corrected file."
              : ["VALIDATED", "E2B_GENERATED"].includes(activeJob.stage)
                ? "Next: review the findings, apply eligible fixes and decide which cases to keep. Check Downloads when your review is complete."
                : "Column mapping is ready for review. Check the file settings and Column Mapping, then select Go to Review Issues and Run validation. Validation does not start automatically."}
          </p>
        )}
        {activeJob ? (
          <ParsingOptionsPanel
            key={activeJob.id}
            job={activeJob}
            onSaved={() => {
              jobs.refetch();
              issues.refetch();
            }}
          />
        ) : null}
        <details className="linelist-jobs">
          <summary>All processing jobs ({listed.length})</summary>
          <Section title="Processing jobs">
            <QueryBoundary query={jobs}>
              {(items) =>
                items.length === 0 ? (
                  <EmptyState
                    title="No processing jobs"
                    description="Upload a line-list to begin."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="linelist-jobs-table w-full min-w-[900px] text-sm">
                      <thead>
                        <tr className="border-b border-border bg-muted/50 text-left">
                          {[
                            "File",
                            "Uploaded",
                            "By",
                            "Rows",
                            "Stage",
                            "Valid",
                            "Invalid",
                            "Warnings",
                            "",
                          ].map((h) => (
                            <th key={h} className="label-caps px-3 py-2">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {paginate(items, jobsPage, 3).map((j) => (
                          <tr
                            key={j.id}
                            className={cn(
                              "border-b border-border last:border-0",
                              activeJob?.id === j.id && "bg-accent/50",
                            )}
                          >
                            <td className="px-3 py-2">{j.filename}</td>
                            <td className="mono-num px-3 py-2">{j.uploadedAt.slice(0, 10)}</td>
                            <td className="px-3 py-2">{j.uploadedBy}</td>
                            <td className="mono-num px-3 py-2">{j.rows}</td>
                            <td className="px-3 py-2">
                              <StatusPill
                                tone={
                                  j.stage === "FAILED"
                                    ? "critical"
                                    : j.stage === "E2B_GENERATED"
                                      ? "success"
                                      : "info"
                                }
                              >
                                {j.stage.replaceAll("_", " ").toLowerCase()}
                              </StatusPill>
                            </td>
                            <td className="mono-num px-3 py-2 text-success">{j.validCases}</td>
                            <td className="mono-num px-3 py-2 text-critical">{j.invalidCases}</td>
                            <td className="mono-num px-3 py-2 text-warning">{j.warnings}</td>
                            <td className="px-3 py-2">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setSelected(j.id);
                                  setView("review");
                                }}
                              >
                                Review issues
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <Pager
                      size={3}
                      page={jobsPage}
                      total={items.length}
                      onPageChange={setJobsPage}
                    />
                  </div>
                )
              }
            </QueryBoundary>
          </Section>
        </details>
        {activeJob && activeJob.stage !== "FAILED" ? (
          <details
            key={`codebook-${activeJob.id}`}
            className={cn(
              "rounded-lg border bg-background",
              needsCodebook ? "border-critical" : "border-border",
            )}
            open={codebookOpenJob === activeJob.id}
          >
            <summary
              className="cursor-pointer px-4 py-3 text-sm font-semibold"
              onClick={(event) => {
                event.preventDefault();
                setCodebookOpenJob(codebookOpenJob === activeJob.id ? null : activeJob.id);
              }}
            >
              Codebook: add, edit or remove
              {needsCodebook ? (
                <span className="ml-2 text-critical">Required for this file</span>
              ) : null}
            </summary>
            {needsCodebook ? (
              <p className="px-4 pb-3 text-sm font-medium text-critical" role="status">
                This file contains reaction codes without their meanings. Add its codebook below;
                applying it will recheck this file automatically.
              </p>
            ) : null}
            <CodeListPanel
              key={activeJob.id}
              job={activeJob}
              onSaved={() => Promise.all([jobs.refetch(), issues.refetch()])}
            />
          </details>
        ) : null}
        <Tabs value={view} onValueChange={setView} className="linelist-tabs">
          {activeJob && (
            <TabsList aria-label="Selected file workspace" className="linelist-tab-list">
              <TabsTrigger value="mapping">Column Mapping</TabsTrigger>
              <TabsTrigger value="review">Review Issues</TabsTrigger>
              <TabsTrigger value="changes">Changes &amp; duplicates</TabsTrigger>
              <TabsTrigger value="downloads">Downloads</TabsTrigger>
            </TabsList>
          )}
          <TabsContent
            value="mapping"
            forceMount
            className="space-y-4 data-[state=inactive]:hidden"
          >
            {catchingUp ? (
              <p className="text-sm text-muted-foreground">
                Updating this line list with the latest term and designation choices…
              </p>
            ) : null}
            {activeJob ? <ColumnMappingPanel job={activeJob} onContinue={goToReview} /> : null}
          </TabsContent>
          <TabsContent
            id="linelist-review"
            tabIndex={-1}
            value="review"
            forceMount
            className="space-y-4 data-[state=inactive]:hidden"
          >
            {activeJob ? (
              <RepeatUploadNotice of={repeats.data?.get(activeJob.id)} context="line-list" />
            ) : null}

            {activeJob ? (
              <Section
                title={`Validation issues, ${activeJob.filename}`}
                description="Every row-level error and warning, from both the AI analysis pass and deterministic rule checks."
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      // Not while a file is uploading: until it lands, the job on
                      // screen is the previous one.
                      disabled={validating || uploading}
                      onClick={() => runValidate(activeJob.id)}
                    >
                      {validating
                        ? "Validating..."
                        : ["VALIDATED", "E2B_GENERATED"].includes(activeJob.stage)
                          ? "Re-run validation"
                          : "Run validation"}
                    </Button>
                    <QueryBoundary query={issues}>
                      {(rows) => {
                        if (!AUTO_FIX_ENABLED) return null;
                        // Dropped and held cases are not fixed (spec 5.1), and
                        // neither is a cell a person took over with Undo.
                        const fixableCount = fixActionableCount(rows, activeJob);
                        return (
                          <div className="flex max-w-sm flex-col gap-1">
                            <Button
                              size="sm"
                              aria-describedby="linelist-fix-help"
                              disabled={fixing || uploading || validating || fixableCount === 0}
                              onClick={async () => {
                                setFixing(true);
                                try {
                                  const result = await linelistApi.fixIssues(activeJob.id);
                                  // Recovery moves need no AI, so "corrected" is
                                  // what happened, not whether the AI was called.
                                  if (!result.aiUsed && result.correctionsApplied === 0) {
                                    if (result.aiError) toast.error(result.aiError);
                                    else
                                      toast.info(
                                        `Nothing Fix could correct automatically.${result.unresolved.length ? ` ${result.unresolved.length} left for review.` : ""}`,
                                      );
                                  } else {
                                    toast.success(
                                      `${result.correctionsApplied} field(s) corrected, see the Changes & duplicates tab.${result.unresolved.length ? ` ${result.unresolved.length} left unresolved.` : ""}`,
                                    );
                                  }
                                  issues.refetch();
                                  jobs.refetch();
                                } catch (err) {
                                  toast.error(
                                    err instanceof StaleJobError
                                      ? err.message
                                      : isNotConfigured(err)
                                        ? "Service temporarily unavailable, no fix was applied."
                                        : "Fix failed. No changes were made.",
                                  );
                                } finally {
                                  setFixing(false);
                                }
                              }}
                            >
                              <Wrench className="size-4" />{" "}
                              {fixing ? "Fixing with AI…" : `Fix Issues (${fixableCount})`}
                            </Button>
                            <p id="linelist-fix-help" className="text-xs text-muted-foreground">
                              {fixableCount > 0
                                ? "Apply automatic corrections, then inspect them in Changes & duplicates."
                                : ["VALIDATED", "E2B_GENERATED"].includes(activeJob.stage)
                                  ? "No automatic fixes available. Use each finding action for items needing your decision."
                                  : "Run validation to find issues that can be fixed automatically."}
                            </p>
                          </div>
                        );
                      }}
                    </QueryBoundary>
                  </div>
                }
              >
                {needsCodebook ? (
                  <div
                    role="alert"
                    className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-critical bg-critical/5 p-3 text-sm"
                  >
                    <p className="font-medium text-critical">
                      Codebook required: add the meanings of this file's reaction codes to resolve
                      these errors.
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openFileSection("#code-list")}
                    >
                      Add codebook
                    </Button>
                  </div>
                ) : null}
                {aiNotice ? (
                  <div className="mb-3 flex items-start gap-2 rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-foreground">
                    <Sparkles className="mt-0.5 size-3.5 shrink-0 text-warning" />
                    <span>{aiNotice}</span>
                  </div>
                ) : null}
                <QueryBoundary query={issues}>
                  {(allRows) => {
                    const counted = keptOnly(allRows, activeJob.decisions);
                    // The filter row is hidden when there are no decisions, so a stale filter must not apply.
                    const effectiveFilter: DecisionFilter =
                      (activeJob.decisions ?? []).length > 0 ? decisionFilter : "ALL";
                    const base = allRows.filter(
                      (issue) =>
                        (!onlyE2bBlockers || issue.blocksE2b) &&
                        (!search.trim() ||
                          [
                            issue.column,
                            issue.message,
                            issue.value,
                            describeRow(fullJob ?? activeJob, issue.row).caseId,
                            describeRow(fullJob ?? activeJob, issue.row).fileRow ?? issue.row,
                          ]
                            .join(" ")
                            .toLowerCase()
                            .includes(search.trim().toLowerCase())),
                    );
                    const { kept, decided } = issuesForFilter(
                      base,
                      activeJob.decisions,
                      effectiveFilter,
                    );
                    const rows = [...kept, ...decided];
                    const { held } = decisionCounts(activeJob.decisions);
                    const withoutIssues = decidedRowsWithoutIssues(
                      allRows,
                      activeJob.decisions,
                      effectiveFilter,
                    ).filter(
                      (row) =>
                        !onlyE2bBlockers &&
                        (!search.trim() ||
                          [
                            describeRow(fullJob ?? activeJob, row).caseId,
                            describeRow(fullJob ?? activeJob, row).fileRow ?? row,
                          ]
                            .join(" ")
                            .toLowerCase()
                            .includes(search.trim().toLowerCase())),
                    );
                    const rowSource = fullJob ?? activeJob;
                    const refresh = () => {
                      issues.refetch();
                      jobs.refetch();
                    };
                    const renderIssueRow = (i: LineListIssue, idx: number, muted: boolean) => (
                      <tr
                        key={`${i.row}-${i.column}-${idx}`}
                        className={cn(
                          "border-b border-border last:border-0",
                          muted && "opacity-60",
                        )}
                      >
                        <td className="mono-num px-3 py-2">
                          <button
                            type="button"
                            className="linelist-inspect"
                            aria-label={`Inspect row ${describeRow(rowSource, i.row).fileRow ?? i.row}: ${i.column}`}
                            onClick={(event) => {
                              inspectButton.current = event.currentTarget;
                              setInspection({
                                jobId: activeJob.id,
                                row: i.row,
                                column: i.column,
                                code: i.code,
                                message: i.message,
                              });
                            }}
                          >
                            {i.row < 1
                              ? "File"
                              : (describeRow(rowSource, i.row).fileRow ?? `#${i.row}`)}
                            <span className="block text-xs font-normal">Inspect</span>
                          </button>
                        </td>
                        <td className="mono-num whitespace-nowrap px-3 py-2">
                          {describeRow(rowSource, i.row).caseId ?? "Not available"}
                        </td>
                        <td className="mono-num px-3 py-2">{i.column}</td>
                        <td className="px-3 py-2">
                          <StatusPill
                            tone={
                              i.severity === "CRITICAL"
                                ? "critical"
                                : i.severity === "HIGH"
                                  ? "warning"
                                  : i.severity === "MEDIUM"
                                    ? "info"
                                    : "neutral"
                            }
                          >
                            {i.severity.toLowerCase()}
                          </StatusPill>
                        </td>
                        <td className="px-3 py-2">
                          {i.blocksE2b ? (
                            <StatusPill tone="critical">Blocks</StatusPill>
                          ) : (
                            <span className="text-xs text-muted-foreground">Not available</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <p>{i.message}</p>
                          <FixLeftNote job={fullJob} row={i.row} column={i.column} />
                          <FixAction fixIn={i.fixIn} />
                        </td>
                        <td className="mono-num px-3 py-2 text-muted-foreground">
                          {i.value ?? "Not available"}
                        </td>
                        <td className="px-3 py-2">
                          <StatusPill
                            tone={
                              i.sources && i.sources.length > 1
                                ? "success"
                                : i.source === "ai"
                                  ? "assist"
                                  : "neutral"
                            }
                          >
                            {i.sources && i.sources.length > 1
                              ? "rule + AI"
                              : i.source === "ai"
                                ? "AI"
                                : "rule"}
                          </StatusPill>
                        </td>
                        <td className="px-3 py-2">
                          <LineListDecisionControl
                            job={activeJob}
                            row={i.row}
                            onChanged={refresh}
                          />
                        </td>
                      </tr>
                    );
                    return (
                      <div className="space-y-3">
                        <E2bReadinessBanner job={activeJob} issues={counted} />
                        <div className="flex flex-wrap items-center gap-3">
                          <Input
                            type="search"
                            aria-label="Search validation issues"
                            placeholder="Search row, case, field or issue"
                            className="max-w-md"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                          />
                          {search && (
                            <Button variant="ghost" size="sm" onClick={() => setSearch("")}>
                              Clear search
                            </Button>
                          )}
                          <p className="text-xs text-muted-foreground">
                            Select Inspect to view a finding and decide its case.
                          </p>
                        </div>
                        {allRows.some((i) => i.blocksE2b) ? (
                          <label className="flex items-center gap-2 text-xs">
                            <input
                              type="checkbox"
                              checked={onlyE2bBlockers}
                              onChange={(e) => setOnlyE2bBlockers(e.target.checked)}
                            />
                            Show only what blocks E2B(R3) / VigiFlow
                          </label>
                        ) : null}
                        {(activeJob.decisions ?? []).length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-muted-foreground">Show:</span>
                            {(
                              [
                                ["ALL", "All"],
                                ["KEPT", "Kept"],
                                ["DROPPED", "Dropped"],
                                ["HELD", `Held (${held})`],
                              ] as [DecisionFilter, string][]
                            ).map(([value, label]) => (
                              <Button
                                key={value}
                                size="sm"
                                variant={decisionFilter === value ? "default" : "outline"}
                                className="h-7 px-2.5 text-xs"
                                onClick={() => setDecisionFilter(value)}
                              >
                                {label}
                              </Button>
                            ))}
                          </div>
                        ) : null}
                        {rows.length === 0 && withoutIssues.length === 0 ? (
                          <EmptyState
                            title={
                              effectiveFilter !== "ALL" || search.trim() || onlyE2bBlockers
                                ? "No cases match these filters."
                                : activeJob.stage === "VALIDATED" ||
                                    activeJob.stage === "E2B_GENERATED"
                                  ? "Validation completed. No issues were detected in this file."
                                  : activeJob.stage === "FAILED"
                                    ? "This file could not be parsed, see the job's status above."
                                    : 'This file has not been validated yet, click "Re-run validation" above to check it.'
                            }
                          />
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="linelist-data-table w-full min-w-[900px] text-sm">
                              <thead>
                                <tr className="border-b border-border bg-muted/50 text-left">
                                  {[
                                    "File row",
                                    "Case ID",
                                    "Column",
                                    "Severity",
                                    "E2B",
                                    "Problem",
                                    "Value",
                                    "Source",
                                    "Decision",
                                  ].map((h) => (
                                    <th key={h} className="label-caps px-3 py-2">
                                      {h}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {kept.map((i, idx) => renderIssueRow(i, idx, false))}
                                {kept.length > 0 && decided.length + withoutIssues.length > 0 ? (
                                  <tr className="border-b border-border bg-muted/30">
                                    <td
                                      colSpan={9}
                                      className="px-3 py-1.5 text-xs text-muted-foreground"
                                    >
                                      Dropped or held, not counted
                                    </td>
                                  </tr>
                                ) : null}
                                {decided.map((i, idx) =>
                                  renderIssueRow(i, kept.length + idx, true),
                                )}
                                {withoutIssues.map((row) => (
                                  <tr
                                    key={`decided-${row}`}
                                    className="border-b border-border last:border-0 opacity-60"
                                  >
                                    <td className="mono-num px-3 py-2">
                                      {describeRow(rowSource, row).fileRow ?? `#${row}`}
                                    </td>
                                    <td className="mono-num whitespace-nowrap px-3 py-2">
                                      {describeRow(rowSource, row).caseId ?? "Not available"}
                                    </td>
                                    <td
                                      colSpan={6}
                                      className="px-3 py-2 text-xs text-muted-foreground"
                                    >
                                      No open issues
                                    </td>
                                    <td className="px-3 py-2">
                                      <LineListDecisionControl
                                        job={activeJob}
                                        row={row}
                                        onChanged={refresh}
                                      />
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        <ReactionTermsPanel
                          job={activeJob}
                          issues={allRows}
                          onDecided={() => {
                            jobs.refetch();
                            issues.refetch();
                          }}
                        />
                      </div>
                    );
                  }}
                </QueryBoundary>
              </Section>
            ) : null}
          </TabsContent>
          <TabsContent
            value="changes"
            forceMount
            className="space-y-4 data-[state=inactive]:hidden"
          >
            {activeJob && (
              <LineListChangesPanel
                job={fullJob ?? activeJob}
                onChanged={() => {
                  issues.refetch();
                  jobs.refetch();
                }}
              />
            )}
            {activeJob ? (
              <CrossFileDuplicatesPanel
                jobId={activeJob.id}
                stage={activeJob.stage}
                refreshKey={validatedJobsKey(jobs.data?.data ?? [])}
                onDecided={() => {
                  jobs.refetch();
                  issues.refetch();
                }}
              />
            ) : null}
            <ClusterFlagsCard refreshKey={validatedJobsKey(jobs.data?.data ?? [])} />
          </TabsContent>
          <TabsContent
            value="downloads"
            forceMount
            className="space-y-4 data-[state=inactive]:hidden"
          >
            {activeJob && (
              <Section
                title="Downloads"
                description="Download a copy for follow-up, review or regulatory preparation."
              >
                <div className="linelist-downloads">
                  {/* Offered once the file is validated, whether or not Fix changed
                    anything: the fixed file also carries the onset date used
                    for E2B and what still needs review. */}
                  {AUTO_FIX_ENABLED &&
                  (activeJob.fixedAt ||
                    (activeJob.decisions ?? []).length > 0 ||
                    activeJob.stage === "VALIDATED" ||
                    activeJob.stage === "E2B_GENERATED") ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await linelistApi.downloadCsv(activeJob.id);
                        } catch (err) {
                          toast.error(
                            err instanceof Error ? err.message : "Could not download this file.",
                          );
                        }
                      }}
                    >
                      <Download className="size-4" /> Download Fixed CSV
                    </Button>
                  ) : null}
                  {/* Only the cases set aside, to complete outside the tool and
                    upload again as a new line list. */}
                  {(activeJob.decisions ?? []).length > 0 ? (
                    <Button
                      size="sm"
                      variant="outline"
                      title="Every original column for the dropped and held cases only, with why each was set aside, complete them and upload the file as a new line list"
                      onClick={async () => {
                        try {
                          await linelistApi.downloadDecidedCasesCsv(activeJob.id);
                        } catch (err) {
                          toast.error(
                            err instanceof Error ? err.message : "Could not download this file.",
                          );
                        }
                      }}
                    >
                      <Download className="size-4" /> Download dropped &amp; held cases
                    </Button>
                  ) : null}
                  {activeJob.stage === "VALIDATED" || activeJob.stage === "E2B_GENERATED" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await linelistApi.downloadExecutiveSummary(activeJob.id);
                        } catch (err) {
                          toast.error(
                            err instanceof Error ? err.message : "Could not download the summary.",
                          );
                        }
                      }}
                    >
                      <FileText className="size-4" /> Download Executive Summary
                    </Button>
                  ) : null}
                </div>
                <p className="mt-4 text-sm text-muted-foreground">
                  The fixed CSV contains the processed data and review annotations. Dropped and held
                  cases can be downloaded separately for follow-up. The executive summary is a text
                  report of findings and decisions.
                </p>
                <div className="mt-6 border-t border-border pt-4">
                  <h3 className="font-medium">E2B(R3) XML</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Continue to E2B preparation to review organisation settings, case decisions and
                    VigiFlow preflight before downloading validated XML.
                  </p>
                  <Button asChild variant="outline" className="mt-3">
                    <Link to="/e2b">Open E2B(R3) preparation</Link>
                  </Button>
                </div>
              </Section>
            )}
          </TabsContent>
        </Tabs>
        <Sheet
          open={!!inspected}
          onOpenChange={(open) => {
            if (!open) setInspection(null);
          }}
        >
          <SheetContent
            className="linelist-inspector w-full overflow-y-auto sm:max-w-lg motion-reduce:animate-none"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              inspectButton.current?.focus();
            }}
          >
            <SheetHeader>
              <SheetTitle>
                {inspected?.row === 0
                  ? "File-level finding"
                  : `Review row ${inspected ? (describeRow(fullJob ?? activeJob!, inspected.row).fileRow ?? inspected.row) : ""}`}
              </SheetTitle>
              <SheetDescription className="break-words">{activeJob?.filename}</SheetDescription>
            </SheetHeader>
            {inspected && activeJob && (
              <div className="mt-6 space-y-6">
                <dl className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Case ID</dt>
                    <dd className="mt-1 break-words font-medium">
                      {describeRow(fullJob ?? activeJob, inspected.row).caseId ?? "Not provided"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Field</dt>
                    <dd className="mt-1 break-words font-medium">{inspected.column}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Severity</dt>
                    <dd className="mt-1">{inspected.severity.toLowerCase()}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">E2B preflight</dt>
                    <dd className="mt-1">
                      {inspected.blocksE2b ? "Blocks export" : "Review finding"}
                    </dd>
                  </div>
                </dl>
                <div className="rounded-lg border border-border p-4">
                  <h3 className="font-medium">Finding</h3>
                  <p className="mt-2 text-sm">{inspected.message}</p>
                  <p className="mt-3 text-xs text-muted-foreground">Reported value</p>
                  <p className="mt-1 break-words font-mono text-sm">
                    {inspected.value || "Not provided"}
                  </p>
                  <div className="mt-4">
                    <FixAction fixIn={inspected.fixIn} />
                  </div>
                  <FixLeftNote job={fullJob} row={inspected.row} column={inspected.column} />
                </div>
                <div>
                  <h3 className="mb-3 font-medium">Case decision</h3>
                  <LineListDecisionControl
                    key={activeJob.id + "-" + inspected.row}
                    job={activeJob}
                    row={inspected.row}
                    onChanged={() => {
                      issues.refetch();
                      jobs.refetch();
                    }}
                  />
                  <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                    Keep includes this case in review. Drop excludes it from XML and records your
                    reason. Step down holds it for later. Decisions apply to every finding for this
                    case.
                  </p>
                </div>
              </div>
            )}
          </SheetContent>
        </Sheet>
      </div>
    </div>
  );
}

/** How each of this file's columns was understood, and by what.
 *
 * The deterministic keyword matcher only knows the header spellings it has
 * been taught — measured against 33 plausible names for a reaction column
 * it matched 9 — so a model reads the headers too and wins where it is
 * confident. That makes "which column is the reaction?" an answer someone
 * should be able to see and disagree with, rather than an invisible
 * decision, so every AI-decided column is labelled as such and carries the
 * model's reason.
 */
function ColumnMappingPanel({ job, onContinue }: { job: LineListJob; onContinue: () => void }) {
  const mapping = (job as { mapping?: Record<string, string> }).mapping;
  const source = (job as { mappingSource?: Record<string, string> }).mappingSource ?? {};
  const notes = (job as { mappingNotes?: Record<string, string> }).mappingNotes ?? {};
  const columns = (job as { columns?: string[] }).columns ?? [];
  // Absent (rather than false) on jobs uploaded before the AI pass existed
  // — those are not claimed to have degraded, they simply predate it.
  const aiUsed = (job as { mappingAiUsed?: boolean }).mappingAiUsed;
  if (!mapping || columns.length === 0) return null;

  const unmapped = columns.filter((c) => !mapping[c]);

  return (
    <Section
      title="Column Mapping"
      actions={<Button onClick={onContinue}>Go to Review Issues</Button>}
      description="Which field each column of the uploaded file was read as. Columns decided by the AI pass are marked; everything else was matched by keyword."
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase text-muted-foreground">
              <th className="py-2 pr-4">Column in file</th>
              <th className="py-2 pr-4">Read as</th>
              <th className="py-2 pr-4">Decided by</th>
              <th className="py-2">Why</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((column, i) => (
              <tr key={`${i}-${column}`} className="border-t border-border/60 align-top">
                <td className="py-2 pr-4 font-medium">{column}</td>
                <td className="py-2 pr-4">
                  {mapping[column] ? (
                    <code className="mono-num">{mapping[column]}</code>
                  ) : (
                    <span className="text-muted-foreground">not mapped</span>
                  )}
                </td>
                <td className="py-2 pr-4">
                  {mapping[column] ? (source[column] === "ai" ? "AI" : "Keyword") : "Not available"}
                </td>
                <td className="py-2 text-muted-foreground">{notes[column] ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {aiUsed === false ? (
        <p className="mt-3 text-xs text-muted-foreground">
          The AI reading of these headers was unavailable for this upload, so the columns were
          matched by keyword only. Keyword matching recognises the header spellings it has been
          taught and no others, so a column may be unmapped here that would otherwise have been
          understood, re-upload the file to try again.
        </p>
      ) : null}
      {unmapped.length > 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {unmapped.length} column{unmapped.length === 1 ? "" : "s"} could not be matched to a
          field, so nothing in {unmapped.length === 1 ? "it" : "them"} is validated or exported. An
          unmapped column is reported rather than guessed at, tell us what it holds and it can be
          added.
        </p>
      ) : null}
      <div className="mt-4 flex justify-end border-t border-border pt-4">
        <Button onClick={onContinue}>Go to Review Issues</Button>
      </div>
    </Section>
  );
}

/** Why the last Fix left this cell, and what the AI proposed when a guard
 *  refused it — so a reviewer sees the reason, not just a count. */
function FixLeftNote({
  job,
  row,
  column,
}: {
  job: Pick<FullLineListJob, "lastFixUnresolved"> | undefined;
  row: number;
  column: string;
}) {
  const left = job?.lastFixUnresolved?.find((u) => u.row === row && u.column === column);
  if (!left) return null;
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      Fix left this: {left.reason}
      {left.proposed ? ` (AI suggested "${left.proposed}", not applied)` : ""}
    </p>
  );
}
