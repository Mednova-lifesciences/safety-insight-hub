import { Link, createFileRoute } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { LineListDashboard } from "@/components/pv/linelist-dashboard";
import {
  AlertTriangle,
  ArrowRight,
  ClipboardCheck,
  ClipboardPlus,
  FileSpreadsheet,
  FileStack,
  FileText,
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
import { PsurForecastCard } from "@/components/pv/psur-forecast-card";
import { RegulatoryDeadlinesCard } from "@/components/pv/regulatory-deadlines-card";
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
  icon,
}: {
  label: string;
  value: number | string;
  tone?: "critical" | "warning" | "default";
  to?: string;
  icon?: ReactNode;
}) {
  const body = (
    <div
      className={
        "panel px-4 py-3 transition-colors hover:border-primary/40" +
        (icon ? " optical-metric" : "")
      }
    >
      {icon ? (
        <span className="optical-metric-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <div>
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
      return (
        <AssessorDashboard>
          <ReviewOfficerDashboard />
        </AssessorDashboard>
      );
    case "EVALUATOR":
      return (
        <AssessorDashboard>
          <EvaluatorDashboard />
        </AssessorDashboard>
      );
    case "PEER_REVIEWER":
      return (
        <AssessorDashboard>
          <PeerReviewerDashboard />
        </AssessorDashboard>
      );
    default:
      return <FieldAssociateDashboard />;
  }
}

function AssessorDashboard({ children }: { children: ReactNode }) {
  const [view, setView] = useState("linelist");
  return (
    <Tabs value={view} onValueChange={setView} className="space-y-0">
      <div className="flex justify-end px-6 pt-4">
        <TabsList aria-label="Dashboard view">
          <TabsTrigger value="linelist">Line list</TabsTrigger>
          <TabsTrigger value="psur">PSUR</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="linelist">
        <LineListDashboard />
      </TabsContent>
      <TabsContent value="psur">{children}</TabsContent>
    </Tabs>
  );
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

/**
 * The Administrator's dashboard — deliberately scoped to match the
 * Administrator's trimmed sidebar (Intelligent Intake + the three
 * processing tools, nothing else): a snapshot of what's moved through
 * line-list/E2B(R3) and PSUR processing, not the full operational
 * surface PV_MANAGER sees in AdminDashboard above.
 */
/**
 * NAFDAC's three assessor dashboards.
 *
 * One report passes through three people in sequence, so each of them needs
 * to see the same pipeline from a different position in it: the officer
 * cares about what has not been triaged yet, the evaluator about what has
 * been handed to them, the peer reviewer about what is waiting to be
 * countersigned. Three components rather than one parameterised component,
 * because the counts they show are not the same measurement with a filter
 * swapped — they answer different questions.
 *
 * Every count is derived in-memory from the one documents query, the way
 * every other dashboard here already works. Counts are QUEUE-wide, not
 * per-person: queues are shared, so "peer reviewed" means "reviewed by a
 * peer reviewer", not "reviewed by you". Attributing them to individuals
 * would mean trusting the typed-in name in Section 13, which is a
 * signature rather than an identity.
 */
function AssessorMetrics({
  children,
  label,
}: {
  children: (counts: Record<PsurWorkflowStage, number>, total: number) => ReactNode;
  label: string;
}) {
  const docsQuery = usePvQuery(
    ["psur", "documents"],
    () => psurApi.documents(),
    () => demoPsurDocuments,
  );
  return (
    <QueryBoundary query={docsQuery} loadingLabel={label}>
      {(docs, source) => (
        <>
          <div className="flex items-center justify-between">
            <p className="label-caps">PSUR / PBRER pipeline</p>
            <SourceTag source={source} />
          </div>
          {children(countByStage(docs), docs.length)}
        </>
      )}
    </QueryBoundary>
  );
}

/** Shared by all three: the same recent-activity panel, same query. */
function AssessorActivity() {
  const auditQuery = usePvQuery(
    ["audit", "psur", "recent"],
    async () =>
      (await auditApi.list({ limit: 200 }))
        .filter((event) => /psur|pbrer/i.test(event.entity))
        .slice(0, 8),
    () => demoAudit.filter((event) => /psur|pbrer/i.test(event.entity)).slice(0, 8),
  );
  return (
    <Section title="Recent PSUR activity">
      <QueryBoundary query={auditQuery}>
        {(events) => <AuditTimeline events={events} dense />}
      </QueryBoundary>
    </Section>
  );
}

function ReviewOfficerDashboard() {
  const { user } = useAuth();
  return (
    <div className="optical-dashboard">
      <OpticalHeader
        role="Review Officer"
        title="Screening queue"
        description={`${user?.name ?? "Review Officer"} ? triage incoming periodic reports and decide what goes forward for scientific review.`}
        stage="SCREENING"
        pending="Awaiting screening"
        to="/screening"
        action="Open screening queue"
      />
      <div className="optical-content">
        <AssessorMetrics label="Loading screening overview">
          {(counts, total) => (
            <div className="grid gap-3 sm:grid-cols-3">
              <Metric
                label="Sent for scientific review"
                value={
                  counts.AWAITING_EVALUATION + counts.AWAITING_PEER_REVIEW + counts.PEER_REVIEWED
                }
              />
              <Metric label="Returned to MAH" value={counts.RETURNED_TO_MAH} to="/screening" />
              <Metric label="Reports received" value={total} to="/screening" />
            </div>
          )}
        </AssessorMetrics>
        <div className="optical-tools">
          <PsurForecastCard limit={6} />
          <AssessorActivity />
        </div>
      </div>
    </div>
  );
}

function OpticalHeader({
  role,
  title,
  description,
  stage,
  pending,
  to,
  action,
}: {
  role: string;
  title: string;
  description: string;
  stage: PsurWorkflowStage;
  pending: string;
  to: "/screening" | "/psur";
  action: string;
}) {
  const documents = usePvQuery(
    ["psur", "documents"],
    () => psurApi.documents(),
    () => demoPsurDocuments,
  );
  const count = documents.data ? countByStage(documents.data.data)[stage] : null;

  return (
    <header className="optical-hero">
      <div className="optical-hero-copy">
        <p className="optical-eyebrow">{role}</p>
        <h1>{title}</h1>
        <p className="optical-description">{description}</p>
        <div className="optical-hero-actions">
          <Button asChild>
            <Link to={to}>
              {action}
              <ArrowRight aria-hidden="true" className="size-4" />
            </Link>
          </Button>
          {count !== null && (
            <p className="optical-pending" aria-live="polite">
              <strong>{count}</strong> {pending}
              <SourceTag source={documents.data!.source} />
            </p>
          )}
        </div>
      </div>
    </header>
  );
}

function EvaluatorDashboard() {
  const { user } = useAuth();
  return (
    <div className="optical-dashboard">
      <OpticalHeader
        role="Evaluator"
        title="Scientific review queue"
        description={`${user?.name ?? "Evaluator"} — assess periodic reports against the NAFDAC template and hand them on for peer review.`}
        stage="AWAITING_EVALUATION"
        pending="Sent for evaluation"
        to="/psur"
        action="Open review queue"
      />
      <div className="optical-content">
        <AssessorMetrics label="Loading review overview">
          {(counts) => (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Metric
                icon={<FileText className="size-5" />}
                label="Evaluated, awaiting peer review"
                value={counts.AWAITING_PEER_REVIEW}
                to="/psur"
              />
              <Metric
                icon={<ClipboardCheck className="size-5" />}
                label="Peer reviewed"
                value={counts.PEER_REVIEWED}
                to="/psur"
              />
              <Metric
                icon={<Inbox className="size-5" />}
                label="Returned to MAH at screening"
                value={counts.RETURNED_TO_MAH}
              />
            </div>
          )}
        </AssessorMetrics>
        <AssessorActivity />
      </div>
    </div>
  );
}

function PeerReviewerDashboard() {
  const { user } = useAuth();
  return (
    <div className="optical-dashboard">
      <OpticalHeader
        role="Peer reviewer"
        title="Peer review queue"
        description={`${user?.name ?? "Peer Reviewer"} — check completed scientific reviews and countersign the final sign-off.`}
        stage="AWAITING_PEER_REVIEW"
        pending="Awaiting peer review"
        to="/psur"
        action="Open peer review queue"
      />
      <div className="optical-content">
        <AssessorMetrics label="Loading peer review overview">
          {(counts) => (
            <div className="grid gap-3 sm:grid-cols-3">
              <Metric
                icon={<ClipboardCheck className="size-5" />}
                label="Peer reviewed"
                value={counts.PEER_REVIEWED}
                to="/psur"
              />
              <Metric
                icon={<FileText className="size-5" />}
                label="In scientific review"
                value={counts.AWAITING_EVALUATION + counts.AWAITING_PEER_REVIEW}
              />
            </div>
          )}
        </AssessorMetrics>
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
