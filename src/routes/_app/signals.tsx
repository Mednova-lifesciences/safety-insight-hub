import { Link, createFileRoute } from "@tanstack/react-router";
import { PermissionGate } from "@/components/pv/permission-gate";
import {
  Activity,
  BookOpen,
  ChevronRight,
  FileSearch,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { signals as signalsApi, type DocumentSafetyCandidate } from "@/services/api/signals";
import { cases as casesApi } from "@/services/api/cases";
import { demoCases, demoSignals } from "@/services/demo/dataset";
import {
  branchPatternNote,
  caseClusters,
  type CaseForClusters,
} from "@/services/api/case-clusters";
import { QUALITY_SIGN_LABELS } from "@/services/api/linelist-clusters";
import { Checkbox } from "@/components/ui/checkbox";
import { usePvQuery } from "@/lib/data-source";
import { isNotConfigured } from "@/services/api/client";
import {
  EmptyState,
  PageHeader,
  Pager,
  QueryBoundary,
  Section,
  SourceTag,
  StatusPill,
  paginate,
  type Tone,
} from "@/components/pv/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePermission } from "@/lib/auth";
import type { Signal } from "@/types/pv";
import "@/components/pv/signal-review.css";
import { normalizeLiteratureSourceUrl } from "@/services/literature/screener";

export const Route = createFileRoute("/_app/signals")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { reference?: string; product?: string; productName?: string } => ({
    ...(typeof search["reference"] === "string" ? { reference: search["reference"] } : {}),
    ...(typeof search["product"] === "string" ? { product: search["product"] } : {}),
    ...(typeof search["productName"] === "string" ? { productName: search["productName"] } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Signal review — MedNova PV Assist" },
      {
        name: "description",
        content:
          "Potential, under-review, confirmed and refuted safety signals with statistical evidence and recorded rationale.",
      },
      { property: "og:title", content: "Signal review — MedNova PV Assist" },
      {
        property: "og:description",
        content: "Administrator signal workspace with auditable confirm/refute decisions.",
      },
    ],
  }),
  component: () => (
    <PermissionGate permission="signal.view">
      <SignalsPage />
    </PermissionGate>
  ),
});

const statusTone: Record<Signal["status"], Tone> = {
  POTENTIAL: "warning",
  UNDER_REVIEW: "info",
  CONFIRMED: "critical",
  REFUTED: "neutral",
  MONITOR: "info",
};

function SignalCard({
  s,
  canDecide,
  canTriage,
  onChanged,
  initiallyExpanded = false,
  inspector = false,
  hidden = false,
}: {
  s: Signal;
  initiallyExpanded?: boolean;
  inspector?: boolean;
  hidden?: boolean;
  canDecide: boolean;
  canTriage: boolean;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<"CONFIRMED" | "REFUTED" | null>(null);
  const [rationale, setRationale] = useState("");
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const [literatureSourceUrl, setLiteratureSourceUrl] = useState("");
  const [editing, setEditing] = useState(false);
  const [editProduct, setEditProduct] = useState(s.product);
  const [editReaction, setEditReaction] = useState(s.reaction);
  const [editDetectionMethod, setEditDetectionMethod] = useState(s.detectionMethod);
  const [editDetectionPeriod, setEditDetectionPeriod] = useState(s.detectionPeriod ?? "");
  const [dismissRationale, setDismissRationale] = useState("");
  const [closureRationale, setClosureRationale] = useState("");

  async function decide() {
    if (rationale.trim().length < 10) {
      toast.error("A documented rationale is required before a signal decision can be recorded.");
      return;
    }
    setBusy(true);
    try {
      await signalsApi.decide(s.id, mode!, rationale.trim());
      toast.success(`Signal ${mode!.toLowerCase()} — decision recorded.`);
      setMode(null);
      setRationale("");
      onChanged();
    } catch (err) {
      toast.error(
        isNotConfigured(err)
          ? "Service temporarily unavailable — no signal decision was recorded."
          : "The decision could not be recorded.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <li
      className={inspector ? "signal-inspector" : "rounded-md border border-border"}
      hidden={hidden}
      data-e2e-signal={s.id}
    >
      {inspector ? (
        <div className="signal-inspector-head">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mono-num text-xs font-semibold">{s.reference}</span>
            <StatusPill tone={statusTone[s.status]}>
              {s.closedAt && s.status === "CONFIRMED"
                ? "closed | confirmed"
                : s.status === "MONITOR"
                  ? "monitoring"
                  : s.status.replaceAll("_", " ").toLowerCase()}
            </StatusPill>
            {s.source === "LINE_LIST" && (
              <StatusPill tone="neutral">Validated line list</StatusPill>
            )}
          </div>
          <h2>
            {s.product} <span>/</span> {s.reaction}
          </h2>
          <p>
            {s.caseCount} supporting case{s.caseCount === 1 ? "" : "s"} | Review evidence before
            recording a decision.
          </p>
        </div>
      ) : (
        <div
          className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2.5 hover:bg-muted/40"
          onClick={() => setExpanded((v) => !v)}
        >
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={`${expanded ? "Hide" : "Show"} details for ${s.reference}`}
            className="flex size-6 items-center justify-center rounded hover:bg-muted"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((v) => !v);
            }}
          >
            <ChevronRight
              className={"size-4 transition-transform " + (expanded ? "rotate-90" : "")}
            />
          </button>
          <span className="mono-num text-sm font-semibold">{s.reference}</span>
          <StatusPill tone={statusTone[s.status]}>
            {s.closedAt && s.status === "CONFIRMED"
              ? "closed · confirmed"
              : s.status === "MONITOR"
                ? "monitoring"
                : s.status.replaceAll("_", " ").toLowerCase()}
          </StatusPill>
          {s.source === "LINE_LIST" ? (
            <StatusPill tone="neutral">Validated line list</StatusPill>
          ) : null}
          <span className="text-sm">
            {s.product} <span className="text-muted-foreground">/</span> {s.reaction}
          </span>
          <span className="mono-num ml-auto text-xs text-muted-foreground">
            {s.caseCount} cases
          </span>
        </div>
      )}
      {inspector || expanded ? (
        <div className="signal-inspector-body border-t border-border px-4 pt-1 pb-4">
          <dl className="mt-3 grid gap-3 sm:grid-cols-4">
            <div>
              <dt className="label-caps">Detection method</dt>
              <dd className="text-sm">{s.detectionMethod}</dd>
            </div>
            <div>
              <dt className="label-caps">Detection period</dt>
              <dd className="text-sm">{s.detectionPeriod || "Not recorded"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="label-caps">Statistical evidence</dt>
              <dd className="mono-num text-sm">
                {s.statistic
                  .map((st) => `${st.name} ${st.value}${st.ci ? ` (${st.ci})` : ""}`)
                  .join(" · ")}
              </dd>
            </div>
          </dl>

          <div className="mt-3">
            <p className="label-caps">Supporting cases</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {s.supportingCaseIds.map((id) => (
                <Link
                  key={id}
                  to="/cases/$caseId"
                  params={{ caseId: id }}
                  className="mono-num text-sm text-primary hover:underline"
                >
                  {id}
                </Link>
              ))}
            </div>
          </div>

          {s.literature ? (
            <div className="mt-3 rounded-md border border-assist/30 bg-assist-soft px-3 py-2 text-sm">
              <p className="label-caps">Literature source</p>
              <p className="mono-num mt-1 text-xs">
                {s.literature.publication} · {s.literature.publicationDate} · {s.literature.author}
              </p>
              {normalizeLiteratureSourceUrl(s.literature.sourceUrl) ? (
                <a
                  href={normalizeLiteratureSourceUrl(s.literature.sourceUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-block text-xs text-primary underline underline-offset-2"
                >
                  Open original source
                </a>
              ) : (
                <div className="mt-1 space-y-2">
                  <p className="text-xs text-muted-foreground">
                    No original article link was supplied with this record.
                  </p>
                  {canDecide ? (
                    <form
                      className="flex flex-wrap gap-2"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setBusy(true);
                        try {
                          await signalsApi.setLiteratureSourceUrl(s.id, literatureSourceUrl);
                          toast.success("Original source link saved to the signal history.");
                          setLiteratureSourceUrl("");
                          onChanged();
                        } catch (err) {
                          toast.error(
                            err instanceof Error
                              ? err.message
                              : "Could not save the original source link.",
                          );
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <Input
                        type="url"
                        inputMode="url"
                        aria-label="Original article HTTPS link"
                        placeholder="https://journal.example/article"
                        value={literatureSourceUrl}
                        onChange={(e) => setLiteratureSourceUrl(e.target.value)}
                        required
                      />
                      <Button size="sm" type="submit" variant="outline" disabled={busy}>
                        Save source link
                      </Button>
                    </form>
                  ) : null}
                </div>
              )}
              <p className="mt-0.5 text-xs">{s.literature.headline}</p>
              <p className="mt-1.5 border-l-2 border-border pl-2 text-xs italic text-muted-foreground">
                {s.literature.contextSnippet}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {s.literature.keywords.map((k) => (
                  <StatusPill key={k} tone="neutral">
                    {k}
                  </StatusPill>
                ))}
              </div>
            </div>
          ) : null}

          {s.documentEvidence ? (
            <div className="mt-3 rounded-md border p-3 text-sm">
              <p className="label-caps">Supporting product document</p>
              <p>
                Document {s.documentEvidence.documentId} · Version{" "}
                {s.documentEvidence.documentVersionId}
                {s.documentEvidence.pageNumber ? ` · Page ${s.documentEvidence.pageNumber}` : ""}
              </p>
              <p>{s.documentEvidence.reviewerNote}</p>
            </div>
          ) : null}
          {s.rationale ? (
            <div className="mt-3 rounded-md border border-border bg-muted/50 px-3 py-2">
              <p className="label-caps">Recorded rationale</p>
              <p className="mt-1 text-sm">{s.rationale}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {s.reviewer ?? "Reviewer"} · {s.decidedAt?.slice(0, 10)}
              </p>
            </div>
          ) : null}

          {s.closedAt && s.closureRationale ? (
            <div className="mt-3 rounded-md border p-3">
              <p className="label-caps">Recorded closure</p>
              <p className="text-sm">{s.closureRationale}</p>
              <p className="text-xs text-muted-foreground">
                {s.closedBy} · {s.closedAt.slice(0, 10)}
              </p>
            </div>
          ) : null}
          {canDecide && s.status === "CONFIRMED" && !s.closedAt ? (
            <div className="mt-3 space-y-2 rounded-md border p-3">
              <p className="text-sm font-medium">Close confirmed signal</p>
              <p className="text-xs text-muted-foreground">
                Only close when evaluation and necessary actions are completed, or the closure is
                justified. Confirmation alone does not close a signal.
              </p>
              <Textarea
                aria-label="Closure rationale"
                value={closureRationale}
                onChange={(e) => setClosureRationale(e.target.value)}
                placeholder="Document completed assessment, action and justification for closure."
              />
              <Button
                size="sm"
                variant="outline"
                disabled={busy || closureRationale.trim().length < 10}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await signalsApi.close(s.id, closureRationale);
                    toast.success("Signal closure recorded.");
                    onChanged();
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "Could not close signal.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Record closure
              </Button>
            </div>
          ) : null}
          {s.source === "LINE_LIST" ? (
            <p className="mt-3 text-xs text-muted-foreground">
              Original decision recorded in the validated line-list Signal Screen.
            </p>
          ) : null}
          {canDecide && s.source !== "LINE_LIST" && !s.closedAt ? (
            <div className="mt-3 space-y-2 rounded-md border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="label-caps">Authorized signal edit</p>
                <Button size="sm" variant="ghost" onClick={() => setEditing((value) => !value)}>
                  {editing ? "Cancel edit" : "Edit signal"}
                </Button>
              </div>
              {editing ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    aria-label="Signal product"
                    value={editProduct}
                    onChange={(e) => setEditProduct(e.target.value)}
                  />
                  <Input
                    aria-label="Signal reaction"
                    value={editReaction}
                    onChange={(e) => setEditReaction(e.target.value)}
                  />
                  <Input
                    aria-label="Detection method"
                    value={editDetectionMethod}
                    onChange={(e) => setEditDetectionMethod(e.target.value)}
                  />
                  <Input
                    aria-label="Detection period"
                    value={editDetectionPeriod}
                    onChange={(e) => setEditDetectionPeriod(e.target.value)}
                  />
                  <div className="sm:col-span-2 flex gap-2">
                    <Button
                      size="sm"
                      disabled={busy || !editProduct.trim() || !editReaction.trim()}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await signalsApi.update(s.id, {
                            product: editProduct,
                            reaction: editReaction,
                            detectionMethod: editDetectionMethod,
                            detectionPeriod: editDetectionPeriod,
                          });
                          toast.success("Signal record updated.");
                          setEditing(false);
                          onChanged();
                        } catch (err) {
                          toast.error(
                            err instanceof Error ? err.message : "Could not edit signal.",
                          );
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Save signal edit
                    </Button>
                  </div>
                </div>
              ) : null}
              {s.status === "POTENTIAL" || s.status === "UNDER_REVIEW" ? (
                <div className="space-y-2">
                  <Textarea
                    rows={2}
                    value={dismissRationale}
                    onChange={(e) => setDismissRationale(e.target.value)}
                    aria-label="Signal monitoring rationale"
                    placeholder="Document why continued monitoring is appropriate."
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || dismissRationale.trim().length < 10}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await signalsApi.dismiss(s.id, dismissRationale);
                        toast.success("Signal moved to monitoring; the rationale is recorded.");
                        setDismissRationale("");
                        onChanged();
                      } catch (err) {
                        toast.error(
                          err instanceof Error ? err.message : "Could not dismiss signal.",
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Move to monitoring
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          {canTriage && (s.status === "POTENTIAL" || s.status === "MONITOR") ? (
            <div className="mt-3">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await signalsApi.startReview(s.id);
                    toast.success("Review started.");
                    onChanged();
                  } catch (err) {
                    toast.error(
                      isNotConfigured(err)
                        ? "Service temporarily unavailable — review not started."
                        : "Could not start review.",
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {s.status === "MONITOR" ? "Resume review" : "Start review"}
              </Button>
            </div>
          ) : null}

          {canDecide && (s.status === "POTENTIAL" || s.status === "UNDER_REVIEW") ? (
            <div className="signal-decision mt-3 space-y-2">
              <h3 className="text-sm font-semibold">Record assessment</h3>
              <p className="text-xs text-muted-foreground">
                Select a decision, document your rationale, then record the assessment.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={mode === "CONFIRMED" ? "default" : "outline"}
                  onClick={() => setMode("CONFIRMED")}
                >
                  Confirm signal
                </Button>
                <Button
                  size="sm"
                  variant={mode === "REFUTED" ? "default" : "outline"}
                  onClick={() => setMode("REFUTED")}
                >
                  Refute signal
                </Button>
              </div>
              {mode ? (
                <div className="space-y-2">
                  <label className="label-caps" htmlFor={`rationale-${s.id}`}>
                    Rationale (required, recorded in the audit trail)
                  </label>
                  <Textarea
                    id={`rationale-${s.id}`}
                    rows={3}
                    value={rationale}
                    onChange={(e) => setRationale(e.target.value)}
                    placeholder="Document the evidence and reasoning supporting this decision."
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={decide}
                      disabled={busy || rationale.trim().length < 10}
                    >
                      Record {mode.toLowerCase()} decision
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setMode(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {!canDecide && (s.status === "POTENTIAL" || s.status === "UNDER_REVIEW") ? (
            <p className="mt-3 text-xs text-muted-foreground">
              {s.status === "POTENTIAL" && canTriage
                ? "You can start the review; confirming or refuting this signal requires a PV Manager or Administrator."
                : "Confirming or refuting this signal requires a PV Manager or Administrator."}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** A short paginated queue with the selected record's original review controls. */
const SIGNALS_PER_PAGE = 7;

function PagedSignals({
  list,
  targetReference,
  canDecide,
  canTriage,
  onChanged,
}: {
  list: Signal[];
  targetReference?: string | undefined;
  canDecide: boolean;
  canTriage: boolean;
  onChanged: () => void;
}) {
  const targetIndex = list.findIndex((signal) => signal.reference === targetReference);
  const [page, setPage] = useState(
    targetIndex >= 0 ? Math.floor(targetIndex / SIGNALS_PER_PAGE) + 1 : 1,
  );
  const [selectedId, setSelectedId] = useState(list[targetIndex >= 0 ? targetIndex : 0]?.id);
  const shownPage = Math.min(page, Math.max(1, Math.ceil(list.length / SIGNALS_PER_PAGE)));
  const pageItems = paginate(list, shownPage, SIGNALS_PER_PAGE);
  const selected = pageItems.find((signal) => signal.id === selectedId) ?? pageItems[0];
  return (
    <div className="signal-review-split">
      <section className="signal-queue" aria-label="Signal queue">
        <div className="signal-queue-heading">
          <h2>Signal queue</h2>
          <span>{list.length} records</span>
        </div>
        <ul>
          {pageItems.map((signal) => (
            <li key={signal.id}>
              <button
                type="button"
                aria-pressed={selected?.id === signal.id}
                aria-controls="signal-detail"
                onClick={() => {
                  setSelectedId(signal.id);
                  if (window.matchMedia("(max-width: 1050px)").matches)
                    requestAnimationFrame(() =>
                      document.getElementById("signal-detail")?.scrollIntoView({
                        block: "start",
                        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                          ? "instant"
                          : "smooth",
                      }),
                    );
                }}
              >
                <span className="signal-queue-meta">
                  <span className="mono-num">{signal.reference}</span>
                  <StatusPill tone={statusTone[signal.status]}>
                    {signal.closedAt && signal.status === "CONFIRMED"
                      ? "closed | confirmed"
                      : signal.status === "MONITOR"
                        ? "monitoring"
                        : signal.status.replaceAll("_", " ").toLowerCase()}
                  </StatusPill>
                </span>
                <strong>{signal.product}</strong>
                <span className="signal-queue-concern">{signal.reaction}</span>
                <span className="signal-queue-foot">
                  <span>
                    {signal.caseCount} cases
                    {signal.source === "LINE_LIST"
                      ? " | Validated line list"
                      : signal.literature
                        ? " | Literature"
                        : ""}
                  </span>
                  <ChevronRight className="size-4" />
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="signal-queue-pagination">
          <Pager
            page={shownPage}
            total={list.length}
            size={SIGNALS_PER_PAGE}
            onPageChange={(next) => {
              setPage(next);
              setSelectedId(undefined);
            }}
          />
        </div>
      </section>
      <section id="signal-detail" aria-label="Signal assessment" className="signal-detail">
        <ul>
          {pageItems.map((signal) => (
            <SignalCard
              key={signal.id}
              s={signal}
              inspector
              hidden={signal.id !== selected?.id}
              canDecide={canDecide}
              canTriage={canTriage}
              onChanged={onChanged}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

function SignalsPage() {
  const canDecide = usePermission("signal.decide");
  const canTriage = usePermission("signal.view");
  const query = usePvQuery(
    ["signals"],
    () => signalsApi.listForPsur(),
    () => demoSignals,
  );
  const [detecting, setDetecting] = useState(false);
  const [workspace, setWorkspace] = useState("queue");
  const routeSearch = Route.useSearch();
  const [filter, setFilter] = useState(
    routeSearch.reference ?? routeSearch.productName ?? routeSearch.product ?? "",
  );
  const [tab, setTab] = useState<string | undefined>(undefined);

  async function runDetection() {
    setDetecting(true);
    try {
      const result = await signalsApi.runDetection();
      if (result.candidates === 0) {
        toast.success(
          `Scanned ${result.scanned} case(s) — no pair met the detection threshold (N≥3, PRR≥2, χ²≥4).`,
        );
      } else {
        toast.success(
          `Scanned ${result.scanned} case(s): ${result.candidates} candidate(s) found (${result.created} new, ${result.refreshed} refreshed).`,
        );
      }
      query.refetch();
    } catch (err) {
      toast.error(
        isNotConfigured(err)
          ? "Service temporarily unavailable — detection did not run."
          : "Detection run failed.",
      );
    } finally {
      setDetecting(false);
    }
  }

  return (
    <div className="signal-review-desk">
      <PageHeader
        title="Signal review"
        description="Assess evidence. Record decisions. Track safety signals."
        meta={query.data ? <SourceTag source={query.data.source} /> : null}
        actions={
          <>
            <Button asChild size="sm" variant="outline">
              <Link to="/literature">
                <BookOpen className="size-4" />
                Literature monitoring
              </Link>
            </Button>
            {canDecide ? (
              <Button
                className="signal-primary"
                size="sm"
                disabled={detecting}
                onClick={runDetection}
              >
                <RefreshCw className={detecting ? "size-4 animate-spin" : "size-4"} />
                {detecting ? "Scanning cases…" : "Rerun signal detection"}
              </Button>
            ) : null}
          </>
        }
      />
      <div className="signal-review-body">
        <Tabs value={workspace} onValueChange={setWorkspace} className="signal-workspaces">
          <TabsList aria-label="Review workspaces" className="signal-workspace-nav">
            <TabsTrigger value="queue">
              <Activity className="size-4" />
              Signal queue
            </TabsTrigger>
            <TabsTrigger value="documents">
              <FileSearch className="size-4" />
              Document candidates
            </TabsTrigger>
            <TabsTrigger value="clusters">
              <Layers className="size-4" />
              Batch &amp; branch clusters
            </TabsTrigger>
          </TabsList>
          <TabsContent value="queue" forceMount hidden={workspace !== "queue"}>
            <QueryBoundary query={query} loadingLabel="Loading signals">
              {(allItems) => {
                const search = filter.trim().toLowerCase();
                const items = allItems.filter((s) => {
                  if (
                    routeSearch.product &&
                    filter === (routeSearch.productName ?? routeSearch.product)
                  ) {
                    return s.productId
                      ? s.productId === routeSearch.product
                      : s.product.toLowerCase() === (routeSearch.productName ?? "").toLowerCase();
                  }
                  return (
                    !search ||
                    [s.reference, s.productId, s.product, s.reaction, s.literature?.headline].some(
                      (value) => value?.toLowerCase().includes(search),
                    )
                  );
                });
                const target = items.find((s) => s.reference === routeSearch.reference);
                const active =
                  tab ??
                  (target
                    ? target.closedAt && target.status === "CONFIRMED"
                      ? "Closed"
                      : (
                          {
                            POTENTIAL: "Potential",
                            UNDER_REVIEW: "Under review",
                            CONFIRMED: "Confirmed",
                            REFUTED: "Refuted",
                            MONITOR: "Monitoring",
                          } as const
                        )[target.status]
                    : "All");
                const buckets: [string, Signal[]][] = [
                  ["All", items],
                  ["Potential", items.filter((s) => s.status === "POTENTIAL")],
                  ["Under review", items.filter((s) => s.status === "UNDER_REVIEW")],
                  ["Confirmed", items.filter((s) => s.status === "CONFIRMED" && !s.closedAt)],
                  ["Refuted", items.filter((s) => s.status === "REFUTED")],
                  ["Monitoring", items.filter((s) => s.status === "MONITOR")],
                  [
                    "Closed",
                    items.filter(
                      (s) => s.status === "REFUTED" || (s.status === "CONFIRMED" && !!s.closedAt),
                    ),
                  ],
                ];
                return (
                  <>
                    <div className="signal-summary" aria-label="Signal overview">
                      {(
                        [
                          ["Potential", "POTENTIAL", Activity],
                          ["Under review", "UNDER_REVIEW", Search],
                          ["Confirmed", "CONFIRMED", ShieldCheck],
                          ["Monitoring", "MONITOR", Activity],
                        ] as const
                      ).map(([label, status, Icon]) => (
                        <button
                          type="button"
                          key={status}
                          aria-pressed={active === label}
                          onClick={() => setTab(active === label ? "All" : label)}
                        >
                          <span className="signal-summary-icon" data-status={status}>
                            <Icon className="size-5" />
                          </span>
                          <span>
                            <span className="signal-summary-label">{label}</span>
                            <strong>
                              {
                                items.filter(
                                  (signal) =>
                                    signal.status === status &&
                                    (status !== "CONFIRMED" || !signal.closedAt),
                                ).length
                              }
                            </strong>
                          </span>
                          <ChevronRight className="size-4 ml-auto" />
                        </button>
                      ))}
                    </div>
                    <Tabs value={active} onValueChange={setTab} className="signal-status-tabs">
                      <div className="signal-search-row">
                        <div className="signal-search">
                          <Search className="size-4" />
                          <Input
                            aria-label="Search signals"
                            placeholder="Search product, concern or signal reference"
                            value={filter}
                            onChange={(e) => setFilter(e.target.value)}
                          />
                        </div>
                        {filter ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setFilter("");
                              setTab("All");
                            }}
                          >
                            Clear filter
                          </Button>
                        ) : null}
                      </div>
                      <TabsList className="h-auto flex-wrap justify-start">
                        {buckets.map(([label, list]) => (
                          <TabsTrigger key={label} value={label}>
                            {label} <span className="mono-num ml-1 text-xs">{list.length}</span>
                          </TabsTrigger>
                        ))}
                      </TabsList>
                      {buckets.map(([label, list]) => (
                        <TabsContent key={label} value={label} className="mt-4">
                          <div aria-label={`${label} signals`}>
                            {list.length === 0 ? (
                              <EmptyState title={`No ${label.toLowerCase()} signals`} />
                            ) : (
                              <PagedSignals
                                key={`${label}:${filter}:${routeSearch.reference ?? ""}`}
                                list={list}
                                targetReference={routeSearch.reference}
                                canDecide={canDecide}
                                canTriage={canTriage}
                                onChanged={() => query.refetch()}
                              />
                            )}
                          </div>
                        </TabsContent>
                      ))}
                    </Tabs>
                  </>
                );
              }}
            </QueryBoundary>
          </TabsContent>
          <TabsContent value="documents" forceMount hidden={workspace !== "documents"}>
            <DocumentCandidateReview onSignalCreated={() => query.refetch()} />
          </TabsContent>
          <TabsContent value="clusters" forceMount hidden={workspace !== "clusters"}>
            <BatchBranchClusters />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

function DocumentCandidateReview({ onSignalCreated }: { onSignalCreated: () => void }) {
  const canDecide = usePermission("signal.decide");
  const candidatesQuery = usePvQuery(
    ["document-safety-candidates"],
    () => signalsApi.documentCandidates(),
    () => [] as DocumentSafetyCandidate[],
  );
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [priorities, setPriorities] = useState<Record<string, string>>({});
  const [promoting, setPromoting] = useState<string | null>(null);

  async function promote(candidate: DocumentSafetyCandidate) {
    setPromoting(candidate.id);
    try {
      const record = await signalsApi.promoteDocumentCandidate(
        candidate.id,
        notes[candidate.id] ?? candidate.reviewerNote ?? "",
      );
      toast.success(`Potential signal ${record.reference} created. Review it in the signal queue.`);
      candidatesQuery.refetch();
      onSignalCreated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not promote document finding.");
    } finally {
      setPromoting(null);
    }
  }

  async function review(
    candidate: DocumentSafetyCandidate,
    status: "FLAGGED" | "DISMISSED" | "UNDER_ASSESSMENT",
  ) {
    try {
      await signalsApi.reviewDocumentCandidate({
        candidateId: candidate.id,
        status,
        note: notes[candidate.id] ?? candidate.reviewerNote ?? "",
        ...(priorities[candidate.id] ? { priority: priorities[candidate.id]! } : {}),
      });
      toast.success("Document safety candidate review recorded.");
      candidatesQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Candidate review failed.");
    }
  }

  return (
    <Section
      className="mt-4"
      title="Document-derived safety candidates"
      description="AI-assisted observations remain candidates until an authorised reviewer assesses them."
    >
      <QueryBoundary query={candidatesQuery} loadingLabel="Loading document candidates">
        {(candidates) =>
          candidates.length === 0 ? (
            <EmptyState title="No document-derived candidates" />
          ) : (
            <ul className="space-y-2">
              {candidates.map((candidate) => (
                <li key={candidate.id} className="rounded-md border border-border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{candidate.finding}</p>
                      {candidate.sourceExcerpt ? (
                        <blockquote className="mt-1 border-l-2 border-border pl-2 text-xs text-muted-foreground">
                          {candidate.sourceExcerpt}
                        </blockquote>
                      ) : null}
                      <p className="mt-1 text-xs text-muted-foreground">
                        Document {candidate.documentId ?? "unknown"} · Version{" "}
                        {candidate.documentVersionId ?? "unknown"}
                        {candidate.pageNumber ? ` · Page ${candidate.pageNumber}` : ""}
                        {candidate.sectionReference ? ` · ${candidate.sectionReference}` : ""}
                      </p>
                    </div>
                    <StatusPill
                      tone={candidate.candidateStatus === "DISMISSED" ? "neutral" : "warning"}
                    >
                      {candidate.candidateStatus.replaceAll("_", " ").toLowerCase()}
                    </StatusPill>
                  </div>
                  {candidate.existingSignalId ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Linked to a potential or assessed signal. Review its lifecycle in the signal
                      queue above.
                    </p>
                  ) : null}
                  {candidate.candidateStatus !== "DISMISSED" &&
                  canDecide &&
                  candidate.productId &&
                  candidate.documentId &&
                  candidate.documentVersionId &&
                  !candidate.existingSignalId ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          !!promoting ||
                          (notes[candidate.id] ?? candidate.reviewerNote ?? "").trim().length < 10
                        }
                        onClick={() => void promote(candidate)}
                      >
                        {promoting === candidate.id ? "Creating…" : "Promote to potential signal"}
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        Requires a documented human review note. Not a confirmed signal.
                      </span>
                    </div>
                  ) : null}
                  {candidate.candidateStatus !== "DISMISSED" ? (
                    <div className="mt-3 grid gap-2 sm:grid-cols-[10rem_1fr_auto]">
                      <Input
                        value={priorities[candidate.id] ?? ""}
                        onChange={(event) =>
                          setPriorities((values) => ({
                            ...values,
                            [candidate.id]: event.target.value,
                          }))
                        }
                        placeholder="Priority"
                        disabled={!canDecide}
                      />
                      <Textarea
                        value={notes[candidate.id] ?? candidate.reviewerNote ?? ""}
                        onChange={(event) =>
                          setNotes((values) => ({
                            ...values,
                            [candidate.id]: event.target.value,
                          }))
                        }
                        placeholder="Assessment note"
                        disabled={!canDecide}
                      />
                      <div className="flex flex-wrap gap-1">
                        <Button
                          size="sm"
                          disabled={!canDecide}
                          onClick={() => void review(candidate, "FLAGGED")}
                        >
                          Flag
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!canDecide}
                          onClick={() => void review(candidate, "UNDER_ASSESSMENT")}
                        >
                          Assess
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!canDecide}
                          onClick={() => void review(candidate, "DISMISSED")}
                        >
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )
        }
      </QueryBoundary>
    </Section>
  );
}

function BatchBranchClusters() {
  const [includeNonSerious, setIncludeNonSerious] = useState(false);
  const [page, setPage] = useState(1);
  const casesQuery = usePvQuery(
    ["cases"],
    () => casesApi.list(),
    () => demoCases,
  );
  return (
    <Section
      className="mt-4"
      title="Batch and branch clusters — for review"
      description="Two or more cases sharing a batch, or the same product at the same branch, within 30 days. Counting, not a conclusion."
      actions={
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={includeNonSerious}
            onCheckedChange={(v) => setIncludeNonSerious(v === true)}
          />
          Include non-serious cases
        </label>
      }
    >
      <QueryBoundary query={casesQuery} loadingLabel="Screening cases">
        {(cases) => {
          const flags = caseClusters(cases as CaseForClusters[], includeNonSerious);
          if (flags.length === 0)
            return (
              <EmptyState
                title="No clusters"
                description={
                  includeNonSerious
                    ? "No batch or branch has two or more cases within 30 days."
                    : "No batch or branch has two or more serious cases within 30 days."
                }
              />
            );
          const shownPage = Math.min(page, Math.max(1, Math.ceil(flags.length / 10)));
          return (
            <div className="space-y-3">
              <ul className="space-y-3">
                {paginate(flags, shownPage).map((f) => (
                  <li key={f.key} className="rounded-md border border-border p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill tone={f.kind === "BATCH" ? "warning" : "info"}>
                        {f.kind === "BATCH" ? "Batch" : "Branch"}
                      </StatusPill>
                      <span className="font-medium">{f.label}</span>
                      <span className="text-sm text-muted-foreground">
                        {f.cases.length} case(s), {f.from} → {f.to}
                      </span>
                    </div>
                    <p className="mt-1 text-sm">{branchPatternNote(f)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Products: {f.products.join(", ") || "—"} · Branches:{" "}
                      {f.facilities.join(", ") || "not recorded"} · Batches:{" "}
                      {f.batches.join(", ") || "not recorded"}
                    </p>
                    {f.warningSigns.length > 0 ? (
                      <p className="mt-1 text-xs text-warning">
                        Quality warning signs:{" "}
                        {f.warningSigns
                          .map((w) => QUALITY_SIGN_LABELS[w.sign].replace(" / vaccine failure", ""))
                          .join(", ")}
                      </p>
                    ) : null}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {f.cases.map((c) =>
                        c.caseId ? (
                          <Link
                            key={c.caseId}
                            to="/cases/$caseId"
                            params={{ caseId: c.caseId }}
                            className="mono-num rounded border border-border px-1.5 py-0.5 text-xs text-primary hover:underline"
                          >
                            {c.caseId}
                          </Link>
                        ) : null,
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <Pager page={shownPage} total={flags.length} onPageChange={setPage} />
            </div>
          );
        }}
      </QueryBoundary>
    </Section>
  );
}
