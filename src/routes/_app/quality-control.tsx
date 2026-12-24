import { createFileRoute, Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { PermissionGate } from "@/components/pv/permission-gate";
import { PageHeader, StatusPill } from "@/components/pv/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { qualityControl } from "@/services/api/quality-control";
import {
  journalQueues,
  routineCoverage,
  requiredChecks,
  QC_CHECKS,
  type QcKind,
  type QcRegister,
  type QcTask,
  type QcEntry,
} from "@/services/quality-control";
import type { Json } from "@/integrations/supabase/types";

export const Route = createFileRoute("/_app/quality-control")({
  head: () => ({ meta: [{ title: "Quality control — MedNova PV Assist" }] }),
  component: () => (
    <PermissionGate permission="case.view">
      <QualityControlPage />
    </PermissionGate>
  ),
});

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
function QualityControlPage() {
  const { user } = useAuth();
  const hash = useRouterState({ select: (state) => state.location.hash });
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["quality-control", user?.organizationId],
    queryFn: () => qualityControl.list(user!.organizationId),
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<QcKind>("JOURNAL");
  const canReview = user?.role === "PV_COORDINATOR" || user?.role === "PV_MANAGER";
  async function act(action: Parameters<typeof qualityControl.act>[0], input: Json = {}) {
    setBusy(true);
    try {
      await qualityControl.act(action, input);
      await client.invalidateQueries({ queryKey: ["quality-control"] });
      await client.invalidateQueries({ queryKey: ["audit"] });
      toast.success(
        action === "REGISTER"
          ? "Source registered."
          : action === "REVIEW"
            ? "QC review recorded."
            : "Random sample selected.",
      );
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "QC action failed.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  const data = query.data;
  useEffect(() => {
    const anchor = hash.replace(/^#/, "");
    if (!data || !anchor.startsWith("qc-task-")) return;
    const task = document.getElementById(anchor);
    if (task) {
      task.scrollIntoView({ block: "center" });
      task.focus({ preventScroll: true });
    }
  }, [data, hash]);
  const coverage = data ? routineCoverage(data) : null;
  const queues = data ? journalQueues(data) : [];
  const staffName = (id: string) => data?.staff.find((s) => s.id === id)?.full_name || id;
  return (
    <>
      <PageHeader
        title="Quality control"
        description="Ongoing safety-report checks and independent journal re-reads. Register source work, select a sample, then record a human QC decision."
        actions={
          data ? (
            <Button variant="outline" size="sm" onClick={() => exportRegister(data)}>
              <Download className="size-4" /> Export register
            </Button>
          ) : undefined
        }
      />
      <div className="space-y-5 p-6">
        <div className="rounded-md border border-info/30 bg-info-soft p-4 text-sm">
          <p className="font-medium">QC workflow policy</p>
          <p className="mt-1">
            Routine: check at least 10% of safety reports sent to clients, on an ongoing basis.
            Periodic: randomly re-read a whole journal issue when a reviewer's workload threshold is
            met, or after three calendar months without QC.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Coverage includes only sources registered here. Enter a report after it has been sent to
            a client, or a journal issue after the original review. These rules follow the supplied
            MS Pharm example and need agreement in your organisation's SOP.
          </p>
        </div>
        {query.isPending ? <p role="status">Loading QC register…</p> : null}
        {query.isError ? (
          <div role="alert" className="panel space-y-2 p-4">
            <p className="font-medium">QC register unavailable</p>
            <p className="text-sm">{query.error.message}</p>
            <p className="text-xs text-muted-foreground">
              Retry, or contact your platform administrator if the register remains unavailable.
            </p>
            <Button variant="outline" onClick={() => query.refetch()}>
              Retry
            </Button>
          </div>
        ) : null}
        {data && coverage ? (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <section className="panel space-y-3 p-4">
                <h2 className="flex items-center gap-2 font-semibold">
                  <ShieldCheck className="size-4" /> Routine quality control
                </h2>
                <p className="text-sm text-muted-foreground">
                  Check classification, comments, safety keywords and PV term attributes.
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    ["Client reports", coverage.total],
                    ["QC target (10%)", coverage.target],
                    ["QC completed", coverage.completed],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded border p-3">
                      <p className="text-xs text-muted-foreground">{label}</p>
                      <p className="text-2xl font-semibold">{value}</p>
                    </div>
                  ))}
                </div>
                <p className="text-sm">
                  {coverage.selected} selected · {coverage.selected - coverage.completed} awaiting
                  QC ·{" "}
                  {coverage.total ? Math.round((coverage.completed / coverage.total) * 100) : 0}%
                  completed coverage
                </p>
                <StatusPill
                  tone={
                    coverage.total === 0
                      ? "neutral"
                      : coverage.completed >= coverage.target
                        ? "success"
                        : "warning"
                  }
                >
                  {coverage.total === 0
                    ? "No reports registered"
                    : coverage.completed >= coverage.target
                      ? "QC coverage target met"
                      : "QC coverage below target"}
                </StatusPill>
                {canReview ? (
                  <div>
                    <Button
                      disabled={busy || coverage.selected >= coverage.target}
                      onClick={() => act("SAMPLE_REPORTS")}
                    >
                      Select random report sample
                    </Button>
                  </div>
                ) : null}
              </section>
              <section className="panel space-y-3 p-4">
                <h2 className="font-semibold">Periodic journal quality control</h2>
                <p className="text-sm text-muted-foreground">
                  A different qualified reviewer checks all articles in a randomly selected issue,
                  including articles missed by keyword screening.
                </p>
                {queues.length === 0 ? (
                  <p className="text-sm">No journal work registered yet.</p>
                ) : (
                  queues.map((q) => (
                    <div key={q.reviewerId} className="space-y-2 rounded border p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-medium">{staffName(q.reviewerId)}</p>
                        <StatusPill tone={q.pending ? "info" : q.due ? "warning" : "neutral"}>
                          {q.pending ? "Re-read pending" : q.due ? "QC due" : "Within interval"}
                        </StatusPill>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {q.count} issues since last QC · threshold {q.threshold} · time trigger{" "}
                        {q.dueOn?.toLocaleDateString("en-GB", { timeZone: "UTC" }) ?? "—"}
                      </p>
                      {canReview ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy || !q.due}
                          onClick={() => act("SAMPLE_JOURNAL", { reviewer_id: q.reviewerId })}
                        >
                          Randomly select issue for re-read
                        </Button>
                      ) : null}
                    </div>
                  ))
                )}
              </section>
            </div>
            <section className="panel space-y-4 p-4">
              <h2 className="font-semibold">Register source work</h2>
              <form
                className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const fields = new FormData(form);
                  const ok = await act("REGISTER", {
                    kind,
                    reference: String(fields.get("reference")),
                    title: String(fields.get("title")),
                    reviewer_id: String(fields.get("reviewer_id")),
                    processed_on: String(fields.get("processed_on")),
                    threshold: Number(fields.get("threshold") || 10),
                  });
                  if (ok) form.reset();
                }}
              >
                <div className="space-y-1">
                  <Label htmlFor="qc-kind">Source type</Label>
                  <select
                    id="qc-kind"
                    className={selectClass}
                    value={kind}
                    onChange={(e) => setKind(e.target.value as QcKind)}
                  >
                    <option value="JOURNAL">Reviewed journal issue</option>
                    {canReview ? (
                      <option value="REPORT">Safety report sent to client</option>
                    ) : null}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="qc-reference">
                    {kind === "REPORT"
                      ? "Report reference and version"
                      : "Journal, volume and issue reference"}
                  </Label>
                  <Input
                    id="qc-reference"
                    name="reference"
                    required
                    maxLength={300}
                    placeholder={
                      kind === "REPORT" ? "Client / report ID / v1" : "Journal / Vol. 12 / Issue 3"
                    }
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="qc-title">
                    {kind === "REPORT" ? "Report title" : "Issue title or source location"}
                  </Label>
                  <Input id="qc-title" name="title" required maxLength={500} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="qc-reviewer">Original reviewer / preparer</Label>
                  <select
                    id="qc-reviewer"
                    name="reviewer_id"
                    className={selectClass}
                    required
                    defaultValue={user?.id}
                  >
                    {data.staff
                      .filter((s) => canReview || s.id === user?.id)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.full_name || s.id}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="qc-date">
                    {kind === "REPORT" ? "Date sent to client" : "Original review date"}
                  </Label>
                  <Input
                    id="qc-date"
                    name="processed_on"
                    type="date"
                    max={new Date().toISOString().slice(0, 10)}
                    required
                  />
                </div>
                {kind === "JOURNAL" && canReview ? (
                  <div className="space-y-1">
                    <Label htmlFor="qc-threshold">Reviewer risk-profile threshold</Label>
                    <select
                      id="qc-threshold"
                      name="threshold"
                      className={selectClass}
                      defaultValue="10"
                    >
                      {[2, 5, 10, 20].map((n) => (
                        <option key={n} value={n}>
                          Every {n} journal issues
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-muted-foreground">
                      Latest registered threshold applies to this reviewer's queue. Confirm against
                      your SOP.
                    </p>
                  </div>
                ) : null}
                <div className="sm:col-span-2 lg:col-span-3">
                  <Button disabled={busy} type="submit">
                    Register {kind === "REPORT" ? "client report" : "journal issue"}
                  </Button>
                </div>
              </form>
            </section>
            <section className="space-y-3">
              <h2 className="font-semibold">QC review queue and history</h2>
              <p className="text-sm text-muted-foreground">
                Open the referenced source document to perform QC. Corrections required are recorded
                as findings; they do not approve a report for release.
              </p>
              {data.tasks.length === 0 ? (
                <p className="panel p-4 text-sm">
                  Select a report sample or a due journal issue to begin.
                </p>
              ) : (
                data.tasks.map((task) => {
                  const entry = data.entries.find((e) => e.id === task.entry_id);
                  if (!entry) return null;
                  return (
                    <ReviewCard
                      key={task.id}
                      task={task}
                      entry={entry}
                      data={data}
                      canReview={canReview && user?.id !== entry.reviewer_id}
                      busy={busy}
                      act={act}
                      staffName={staffName}
                    />
                  );
                })
              )}
            </section>
            <details className="panel p-4">
              <summary className="cursor-pointer text-sm font-medium">
                Registered sources ({data.entries.length})
              </summary>
              <div className="mt-3 space-y-2">
                {data.entries.map((e) => (
                  <p key={e.id} className="text-sm">
                    {e.kind === "REPORT" ? "Report" : "Journal"} · {e.reference} · {e.title} ·{" "}
                    {staffName(e.reviewer_id)} · {e.processed_on}
                  </p>
                ))}
              </div>
            </details>
          </>
        ) : null}
        <div className="flex flex-wrap gap-4 text-sm text-primary">
          <Link to="/literature">Literature screening</Link>
          {canReview ? <Link to="/reports">Safety reports</Link> : null}
        </div>
      </div>
    </>
  );
}

function ReviewCard({
  task,
  entry,
  data,
  canReview,
  busy,
  act,
  staffName,
}: {
  task: QcTask;
  entry: QcEntry;
  data: QcRegister;
  canReview: boolean;
  busy: boolean;
  act: (action: Parameters<typeof qualityControl.act>[0], input: Json) => Promise<boolean>;
  staffName: (id: string) => string;
}) {
  const review = data.reviews.find((r) => r.task_id === task.id);
  return (
    <article id={`qc-task-${task.id}`} tabIndex={-1} className="panel space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{entry.reference}</h3>
          <p className="text-sm">{entry.title}</p>
        </div>
        <StatusPill tone={!review ? "warning" : review.outcome === "PASS" ? "success" : "critical"}>
          {!review
            ? "Awaiting independent QC"
            : review.outcome === "PASS"
              ? "QC passed"
              : "Corrections required"}
        </StatusPill>
      </div>
      <p className="text-xs text-muted-foreground">
        {task.trigger_reason} · Original reviewer: {staffName(entry.reviewer_id)}
      </p>
      {review ? (
        <div className="space-y-2 text-sm">
          <p>
            {staffName(review.reviewer_id)} · {new Date(review.created_at).toLocaleString("en-GB")}
          </p>
          <p className="whitespace-pre-wrap">{review.findings}</p>
          <ul className="list-inside list-disc text-xs text-muted-foreground">
            {requiredChecks(entry.kind).map((key) => (
              <li key={key}>{QC_CHECKS[key]}</li>
            ))}
          </ul>
        </div>
      ) : canReview ? (
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            const checks = Object.fromEntries(
              requiredChecks(entry.kind).map((key) => [key, fields.get(key) === "on"]),
            );
            await act("REVIEW", {
              task_id: task.id,
              checks,
              outcome: String(fields.get("outcome")),
              findings: String(fields.get("findings")),
            });
          }}
        >
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Complete the independent QC checks</legend>
            {requiredChecks(entry.kind).map((key) => (
              <label key={key} className="flex items-start gap-2 text-sm">
                <input type="checkbox" name={key} required className="mt-1" />
                {QC_CHECKS[key]}
              </label>
            ))}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`outcome-${task.id}`}>Outcome</Label>
              <select id={`outcome-${task.id}`} name="outcome" className={selectClass}>
                <option value="PASS">Pass</option>
                <option value="CORRECTIONS_REQUIRED">Corrections required</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`findings-${task.id}`}>Findings and required corrections</Label>
              <Textarea
                id={`findings-${task.id}`}
                name="findings"
                required
                maxLength={10000}
                placeholder="Record evidence checked, discrepancies, and any actions needed."
              />
            </div>
          </div>
          <Button type="submit" disabled={busy}>
            Record QC review
          </Button>
        </form>
      ) : (
        <p className="text-xs text-muted-foreground">
          A coordinator or manager other than the original reviewer must perform this QC.
        </p>
      )}
    </article>
  );
}

function exportRegister(data: QcRegister) {
  const rows: unknown[][] = [
    [
      "Source type",
      "Reference",
      "Title",
      "Original reviewer",
      "Processed / sent on",
      "QC trigger",
      "Selected at",
      "QC reviewer",
      "Outcome",
      "QC completed at",
      "Findings",
    ],
  ];
  const name = (id: string) => data.staff.find((s) => s.id === id)?.full_name || id;
  for (const e of data.entries) {
    const t = data.tasks.find((t) => t.entry_id === e.id);
    const r = data.reviews.find((r) => r.task_id === t?.id);
    rows.push([
      e.kind,
      e.reference,
      e.title,
      name(e.reviewer_id),
      e.processed_on,
      t?.trigger_reason,
      t?.created_at,
      r ? name(r.reviewer_id) : "",
      r?.outcome,
      r?.created_at,
      r?.findings,
    ]);
  }
  const csv = rows
    .map((row) =>
      row
        .map((value) => {
          const text = String(value ?? "");
          return `"${(/^[=+@\-\t\r]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`;
        })
        .join(","),
    )
    .join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "mednova-quality-control.csv";
  a.click();
  URL.revokeObjectURL(url);
}
