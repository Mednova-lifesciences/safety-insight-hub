import { Link, createFileRoute } from "@tanstack/react-router";
import "@/components/pv/assessor-dashboard.css";
import {
  AlertTriangle,
  ArrowRight,
  ClipboardPlus,
  FileSpreadsheet,
  FileStack,
  Inbox,
  Sparkles,
  Timer,
} from "lucide-react";
import { cases as casesApi } from "@/services/api/cases";
import { audit as auditApi } from "@/services/api/audit";
import { linelist as linelistApi } from "@/services/api/linelist";
import { psur as psurApi } from "@/services/api/psur";
import {
  demoAudit,
  demoCases,
  demoFollowUps,
  demoLineListJobs,
  demoPsurDocuments,
} from "@/services/demo/dataset";
import { usePvQuery } from "@/lib/data-source";
import {
  PageHeader,
  PriorityBadge,
  QueryBoundary,
  Section,
  SeriousnessBadge,
  SourceTag,
  StatusPill,
  WorkflowBadge,
} from "@/components/pv/primitives";
import { AuditTimeline } from "@/components/pv/audit-timeline";
import { ClusterFlagsCard } from "@/components/pv/linelist-cross-file-panels";
import { PsurForecastCard } from "@/components/pv/psur-forecast-card";
import { RegulatoryDeadlinesCard } from "@/components/pv/regulatory-deadlines-card";
import { ObservedExpectedCard } from "@/components/pv/observed-expected-card";
import { Button } from "@/components/ui/button";
import { ROLE_LABELS, useAuth } from "@/lib/auth";
import { countByStage } from "@/services/psur/workflow";
import { reportingClock } from "@/services/api/regulatory-clock";
import type { PsurWorkflowStage } from "@/types/pv";

export const Route = createFileRoute("/_app/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — MedNova PV Assist" },
      {
        name: "description",
        content: "Assigned cases, attention items, follow-ups and recent audited activity.",
      },
      { property: "og:title", content: "Dashboard — MedNova PV Assist" },
      { property: "og:description", content: "Daily pharmacovigilance operations overview." },
    ],
  }),
  component: DashboardPage,
});

function Metric({
  label,
  value,
  tone,
  to,
}: {
  label: string;
  value: number | string;
  tone?: "critical" | "warning" | "default";
  to?: string;
}) {
  const body = (
    <div className="panel px-4 py-3 transition-colors hover:border-primary/40">
      <p className="label-caps">{label}</p>
      <p
        className={
          "mono-num mt-1 text-2xl font-semibold " +
          (tone === "critical"
            ? "text-critical"
            : tone === "warning"
              ? "text-warning"
              : "text-foreground")
        }
      >
        {value}
      </p>
    </div>
  );
  return to ? (
    <Link to={to} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

function DashboardPage() {
  const { user } = useAuth();
  switch (user?.role) {
    case "FIELD_ASSOCIATE":
      return <FieldAssociateDashboard />;
    case "PV_COORDINATOR":
      return <CoordinatorDashboard />;
    case "PV_MANAGER":
      return <AdminDashboard />;
    case "REVIEW_OFFICER":
    case "EVALUATOR":
    case "PEER_REVIEWER":
      return <AssessorDashboard role={user.role} />;
    default:
      return <FieldAssociateDashboard />;
  }
}

function CoordinatorDashboard() {
  const { user } = useAuth();
  const casesQuery = usePvQuery(
    ["cases"],
    () => casesApi.list(),
    () => demoCases,
  );
  const auditQuery = usePvQuery(
    ["audit", "recent"],
    () => auditApi.list({ limit: 6 }),
    () => demoAudit.slice(0, 5),
  );
  return (
    <>
      <PageHeader
        title="Coordinator queue"
        description={`${user?.name ?? "Coordinator"} — process, code and validate the organisation's incoming cases.`}
      />
      <div className="space-y-4 p-6">
        <QueryBoundary query={casesQuery} loadingLabel="Loading coordinator queue">
          {(items, source) => {
            const coding = items.filter((item) => item.workflowStep === "CODING").length;
            const review = items.filter((item) => item.workflowStep === "REVIEW").length;
            return (
              <>
                <div className="flex items-center justify-between">
                  <p className="label-caps">Processing queue</p>
                  <SourceTag source={source} />
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Metric label="Cases in queue" value={items.length} to="/cases" />
                  <Metric label="Coding backlog" value={coding} tone="warning" to="/cases" />
                  <Metric label="Awaiting review" value={review} to="/cases" />
                </div>
              </>
            );
          }}
        </QueryBoundary>
        <div className="grid gap-4 xl:grid-cols-2">
          <Section title="Coordinator actions" description="Where the coordinator's work starts.">
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <Link to="/cases">Open the case workbench</Link>
              </Button>
              <Button asChild variant="outline">
                <Link to="/icsr/new">Report a new ICSR</Link>
              </Button>
              <Button asChild variant="outline">
                <Link to="/follow-ups">Follow-ups</Link>
              </Button>
            </div>
          </Section>
          <Section title="Recent activity">
            <QueryBoundary query={auditQuery}>
              {(events) => <AuditTimeline events={events} dense />}
            </QueryBoundary>
          </Section>
        </div>
        <RegulatoryDeadlinesCard />
      </div>
    </>
  );
}

function AdminDashboard() {
  const { user } = useAuth();
  const auditQuery = usePvQuery(
    ["audit", "recent"],
    () => auditApi.list({ limit: 8 }),
    () => demoAudit,
  );
  return (
    <>
      <PageHeader
        title="Administration dashboard"
        description={`${user?.name ?? "Administrator"} — system-wide access, audit and operational controls.`}
      />
      <div className="space-y-4 p-6">
        <Section
          title="Administrative controls"
          description="Review the complete operational surface with server-side authorization."
        >
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link to="/oversight">Operational overview</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/audit">Full audit trail</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/cases">All cases</Link>
            </Button>
          </div>
        </Section>
        <RegulatoryDeadlinesCard />
        <Section title="Recent audit activity">
          <QueryBoundary query={auditQuery}>
            {(events) => <AuditTimeline events={events} dense />}
          </QueryBoundary>
        </Section>
      </div>
    </>
  );
}

/** Shared by all three: the same recent-activity panel, same query. */
function AssessorActivity() {
  const auditQuery = usePvQuery(
    ["audit", "recent"],
    () => auditApi.list({ limit: 8 }),
    () => demoAudit,
  );
  return (
    <Section title="Recent activity">
      <QueryBoundary query={auditQuery}>
        {(events) => <AuditTimeline events={events} dense />}
      </QueryBoundary>
    </Section>
  );
}

type AssessorRole = "REVIEW_OFFICER" | "EVALUATOR" | "PEER_REVIEWER";
type Counts = Record<PsurWorkflowStage, number>;
type QueueMetric = { label: string; value: number; to?: "/psur" | "/screening" };

const assessorQueues = {
  REVIEW_OFFICER: {
    title: "Screening queue",
    description: "Triage incoming periodic reports for scientific review.",
    stage: "SCREENING",
    pending: "Awaiting screening",
    to: "/screening",
    action: "Open screening queue",
    metrics: (c: Counts, total: number): QueueMetric[] => [
      {
        label: "Sent for scientific review",
        value: c.AWAITING_EVALUATION + c.AWAITING_PEER_REVIEW + c.PEER_REVIEWED,
        to: "/psur",
      },
      { label: "Returned to MAH", value: c.RETURNED_TO_MAH, to: "/screening" },
      { label: "Reports received", value: total, to: "/screening" },
    ],
  },
  EVALUATOR: {
    title: "Scientific review queue",
    description:
      "Assess periodic reports against the NAFDAC template and hand them on for peer review.",
    stage: "AWAITING_EVALUATION",
    pending: "Sent for evaluation",
    to: "/psur",
    action: "Open review queue",
    metrics: (c: Counts): QueueMetric[] => [
      { label: "Evaluated, awaiting peer review", value: c.AWAITING_PEER_REVIEW, to: "/psur" },
      { label: "Peer reviewed", value: c.PEER_REVIEWED, to: "/psur" },
      { label: "Returned to MAH at screening", value: c.RETURNED_TO_MAH },
    ],
  },
  PEER_REVIEWER: {
    title: "Peer review queue",
    description: "Check completed scientific reviews and countersign the final sign-off.",
    stage: "AWAITING_PEER_REVIEW",
    pending: "Awaiting peer review",
    to: "/psur",
    action: "Open peer review queue",
    metrics: (c: Counts): QueueMetric[] => [
      { label: "Peer reviewed", value: c.PEER_REVIEWED, to: "/psur" },
      {
        label: "In scientific review",
        value: c.AWAITING_EVALUATION + c.AWAITING_PEER_REVIEW,
        to: "/psur",
      },
    ],
  },
} as const;

function AssessorDashboard({ role }: { role: AssessorRole }) {
  const queue = assessorQueues[role];
  const docs = usePvQuery(
    ["psur", "documents"],
    () => psurApi.documents(),
    () => demoPsurDocuments,
  );
  const counts = docs.data && !docs.error ? countByStage(docs.data.data) : undefined;

  return (
    <div className="assessor-overview">
      <header className="assessor-hero">
        <div className="assessor-glass" aria-hidden="true" />
        <div className="relative max-w-xl">
          <p className="mb-3 text-sm font-semibold text-blue-800">{ROLE_LABELS[role]}</p>
          <h1 className="text-4xl leading-tight font-semibold tracking-tight sm:text-5xl">
            {queue.title}
          </h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-600 sm:text-base">
            {queue.description}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Button asChild className="min-h-11 bg-blue-700 px-5 text-white hover:bg-blue-800">
              <Link to={queue.to}>
                {queue.action}
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            </Button>
            {counts && docs.data && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">
                  <strong className="mr-1 text-xl tabular-nums">{counts[queue.stage]}</strong>{" "}
                  {queue.pending}
                </span>
                <SourceTag source={docs.data.source} />
              </div>
            )}
          </div>
        </div>
      </header>
      <QueryBoundary query={docs} loadingLabel="Loading queue totals">
        {(items) => (
          <dl className="assessor-totals" aria-label="PSUR / PBRER pipeline">
            {queue.metrics(counts!, items.length).map(({ label, value, to }) => (
              <div key={label}>
                <dt>
                  {to ? (
                    <Link to={to} className="hover:underline">
                      {label}
                    </Link>
                  ) : (
                    label
                  )}
                </dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </QueryBoundary>
      <div className="assessor-panels">
        {role === "REVIEW_OFFICER" && <PsurForecastCard limit={6} />}
        {role === "EVALUATOR" && (
          <>
            <ClusterFlagsCard />
            <ObservedExpectedCard />
          </>
        )}
        <AssessorActivity />
      </div>
    </div>
  );
}

function FieldAssociateDashboard() {
  const { user } = useAuth();
  const casesQuery = usePvQuery(
    ["cases"],
    () => casesApi.list(),
    () => demoCases,
  );
  const followUpQuery = usePvQuery(
    ["follow-ups"],
    () => casesApi.followUps(),
    () => demoFollowUps,
  );
  const auditQuery = usePvQuery(
    ["audit", "recent"],
    () => auditApi.list({ limit: 6 }),
    () => demoAudit.slice(0, 5),
  );

  return (
    <>
      <PageHeader
        title={`Good day, ${user?.name ?? "colleague"}`}
        description={`${ROLE_LABELS[user!.role]} workspace — cases assigned to you, items needing attention, and recent audited activity.`}
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link to="/intake">
                <Inbox className="size-4" /> Inbound intake
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link to="/icsr/new">
                <ClipboardPlus className="size-4" /> New ICSR
              </Link>
            </Button>
          </>
        }
      />

      <div className="space-y-4 p-6">
        <QueryBoundary query={casesQuery} loadingLabel="Loading cases">
          {(all, source) => {
            const mine = all.filter(
              (c) => c.assignedTo === user?.name || user?.role !== "FIELD_ASSOCIATE",
            );
            const open = mine.filter((c) => c.workflowStep !== "CLOSED");
            const serious = open.filter((c) => c.seriousness === "SERIOUS");
            const attention = open.filter((c) => c.flags.length > 0);
            const overdue = open.filter((c) => reportingClock(c).status === "OVERDUE");
            return (
              <>
                <div className="flex items-center justify-between">
                  <p className="label-caps">Workload</p>
                  <SourceTag source={source} />
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  <Metric label="Assigned cases" value={mine.length} to="/cases" />
                  <Metric label="Open" value={open.length} to="/cases" />
                  <Metric label="Serious" value={serious.length} tone="critical" to="/cases" />
                  <Metric
                    label="Needs attention"
                    value={attention.length}
                    tone="warning"
                    to="/cases"
                  />
                  <Metric label="Overdue" value={overdue.length} tone="critical" to="/cases" />
                </div>

                <Section
                  title="Cases requiring attention"
                  description="Assistive flags and expedited items. No case value has been changed automatically."
                  actions={
                    <Button asChild variant="ghost" size="sm">
                      <Link to="/cases">
                        All cases <ArrowRight className="size-3.5" />
                      </Link>
                    </Button>
                  }
                >
                  <ul className="divide-y divide-border">
                    {attention.length === 0 ? (
                      <li className="py-4 text-sm text-muted-foreground">
                        Nothing needs attention.
                      </li>
                    ) : (
                      attention.map((c) => (
                        <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                          <Link
                            to="/cases/$caseId"
                            params={{ caseId: c.id }}
                            className="mono-num text-sm font-medium text-primary hover:underline"
                          >
                            {c.id}
                          </Link>
                          <span className="min-w-0 flex-1 truncate text-sm">
                            {c.product} · {c.reaction}
                          </span>
                          {c.flags.map((f) => (
                            <StatusPill
                              key={f}
                              tone={f === "OVERDUE" || f === "EXPEDITED" ? "critical" : "warning"}
                              icon={<AlertTriangle className="size-3" />}
                            >
                              {f.replaceAll("_", " ").toLowerCase()}
                            </StatusPill>
                          ))}
                          <SeriousnessBadge value={c.seriousness} />
                          <WorkflowBadge value={c.workflowStep} />
                          <PriorityBadge value={c.priority} />
                        </li>
                      ))
                    )}
                  </ul>
                </Section>
              </>
            );
          }}
        </QueryBoundary>

        <div className="grid gap-4 xl:grid-cols-2">
          <Section
            title="Follow-ups"
            description="Outstanding information requests to reporters."
            actions={
              <Button asChild variant="ghost" size="sm">
                <Link to="/follow-ups">
                  Open <ArrowRight className="size-3.5" />
                </Link>
              </Button>
            }
          >
            <QueryBoundary query={followUpQuery}>
              {(items) => (
                <ul className="divide-y divide-border">
                  {items.map((f) => (
                    <li key={f.id} className="flex flex-wrap items-center gap-2 py-2.5">
                      <Timer className="size-4 text-muted-foreground" />
                      <Link
                        to="/cases/$caseId"
                        params={{ caseId: f.caseId }}
                        className="mono-num text-sm text-primary hover:underline"
                      >
                        {f.caseId}
                      </Link>
                      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                        {f.requestedInformation}
                      </span>
                      <StatusPill
                        tone={
                          f.status === "OVERDUE"
                            ? "critical"
                            : f.status === "RESPONDED"
                              ? "success"
                              : "warning"
                        }
                      >
                        {f.status.toLowerCase()}
                      </StatusPill>
                    </li>
                  ))}
                </ul>
              )}
            </QueryBoundary>
          </Section>

          <Section
            title="Recent activity"
            description="Audit events recorded for your organisation."
            actions={
              <Button asChild variant="ghost" size="sm">
                <Link to="/audit">
                  Audit trail <ArrowRight className="size-3.5" />
                </Link>
              </Button>
            }
          >
            <QueryBoundary query={auditQuery}>
              {(events) => <AuditTimeline events={events} dense />}
            </QueryBoundary>
          </Section>
        </div>
      </div>
    </>
  );
}
