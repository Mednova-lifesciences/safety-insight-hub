import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRight, BookOpen, CalendarDays, ClipboardList, FolderOpen, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill, WorkflowBadge } from "@/components/pv/primitives";
import { useAuth } from "@/lib/auth";
import { cases as casesApi } from "@/services/api/cases";
import { products as productsApi } from "@/services/api/products";
import { qualityControl } from "@/services/api/quality-control";
import { registrations, withCatalogRegistrations } from "@/services/api/registrations";
import { todayIso } from "@/services/api/regulatory-clock";
import { buildManagerDashboard, managerWeek, type ManagerDeadline, type QueueItem } from "@/services/pv-manager-dashboard";

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const dateAtUtc = (date: string) => new Date(date + "T00:00:00Z");

const dashboardQueryOptions = {
  staleTime: 15_000,
  gcTime: 30 * 60_000,
  refetchOnMount: "always",
  refetchInterval: 60_000,
} as const;

type MetricProps = { label: string; count: number | undefined; note: string; icon: ReactNode };
function Metric({ label, count, note, icon }: MetricProps) {
  return (
    <>
      <span className="manager-metric-icon" aria-hidden="true">{icon}</span>
      <span className="manager-metric-number">
        <span className="manager-muted">{label}</span>
        <strong data-metric={label}>{count ?? "—"}</strong>
      </span>
      <span className="manager-metric-note">{note}</span>
    </>
  );
}

function PanelHeader({ title, hint, children }: { title: string; hint: string; children?: ReactNode }) {
  return (
    <div className="manager-panel-head">
      <div><h2>{title}</h2><p className="manager-muted">{hint}</p></div>
      {children}
    </div>
  );
}

function QueueReference({ item }: { item: QueueItem }) {
  return item.kind === "case"
    ? <Link className="manager-reference" to="/cases/$caseId" params={{ caseId: item.id }}>{item.id}</Link>
    : <Link className="manager-reference" to="/quality-control" hash={"qc-task-" + item.id}>{item.reference}</Link>;
}

function DeadlineReference({ item }: { item: ManagerDeadline }) {
  const label = <><strong>{item.title}</strong><span className="manager-muted">{item.label}</span></>;
  if (item.kind === "case") return <Link className="manager-deadline-label" to="/cases/$caseId" params={{ caseId: item.caseId }}>{label}</Link>;
  return <Link className="manager-deadline-label" to={item.kind === "psur" ? "/psur-calendar" : "/registrations"}>{label}</Link>;
}

function DeadlineList({ items, today, date }: { items: ManagerDeadline[]; today: string; date?: string }) {
  const [limit, setLimit] = useState(4);
  if (!items.length) return <p className="manager-empty">{date ? "No deadlines on this date." : "No upcoming deadlines."}</p>;
  return (
    <>
      <ul className="manager-deadlines">
        {items.slice(0, limit).map(item => (
          <li key={item.kind + item.id}>
            <time dateTime={item.date} className="manager-date-chip">{shortDate.format(dateAtUtc(item.date))}</time>
            <DeadlineReference item={item} />
            {item.date <= today && <StatusPill tone={item.date < today ? "critical" : "warning"}>{item.date < today ? "Overdue" : "Due today"}</StatusPill>}
          </li>
        ))}
      </ul>
      {items.length > limit && <div className="manager-panel-footer"><Button size="sm" variant="outline" onClick={() => setLimit(limit + 4)}>Show more deadlines ({items.length - limit})</Button></div>}
    </>
  );
}

export function ManagerDashboard() {
  const { user } = useAuth();
  const organizationId = user?.organizationId ?? "";
  const queryOptions = { ...dashboardQueryOptions, enabled: !!organizationId && !!user?.id };
  const scope = [organizationId, "manager-dashboard", user?.id] as const;
  const cases = useQuery({ ...queryOptions, queryKey: ["cases", ...scope], queryFn: () => casesApi.list() });
  const catalog = useQuery({ ...queryOptions, queryKey: ["products", ...scope], queryFn: productsApi.list });
  const qc = useQuery({ ...queryOptions, queryKey: ["quality-control", ...scope], queryFn: () => qualityControl.list(organizationId) });
  const register = useQuery({ ...queryOptions, queryKey: ["registrations", ...scope], queryFn: registrations.list, retry: false });
  const [today, setToday] = useState(todayIso);
  useEffect(() => {
    const updateDate = () => setToday(todayIso());
    const timer = window.setInterval(updateDate, 60_000);
    window.addEventListener("focus", updateDate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", updateDate);
    };
  }, []);
  const [mode, setMode] = useState<"priority" | "stages">("priority");
  const [reviewOnly, setReviewOnly] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string>();
  const [deadlineView, setDeadlineView] = useState<"upcoming" | "overdue">("upcoming");
  const [limit, setLimit] = useState(8);
  const queueRef = useRef<HTMLElement>(null);
  const model = useMemo(() => buildManagerDashboard(cases.data ?? [], catalog.data ?? [], qc.data, withCatalogRegistrations(register.data ?? [], catalog.data ?? []), today),
    [cases.data, catalog.data, qc.data, register.data, today]);
  const sources = [
    { label: "Case register", query: cases }, { label: "Drug catalog", query: catalog },
    { label: "QC register", query: qc }, { label: "Registrations", query: register },
  ];
  const failed = sources.filter(source => source.query.isError);
  const fetching = sources.some(source => source.query.isFetching);
  const deadlinesPending = cases.isPending || catalog.isPending || register.isPending;
  const deadlinesPartial = cases.isError || catalog.isError || register.isError;
  const queuePending = cases.isPending || (!reviewOnly && mode === "priority" && qc.isPending);
  const sourceNote = (query: { isPending: boolean; isError: boolean }, loaded: string) =>
    query.isError ? "Could not refresh" : query.isPending ? "Loading…" : loaded;
  const week = managerWeek(today);
  const dates = new Map<string, ManagerDeadline[]>();
  for (const row of model.deadlines) {
    const group = dates.get(row.date) ?? [];
    group.push(row);
    dates.set(row.date, group);
  }
  const day = selectedDay && week.includes(selectedDay) ? selectedDay : today;
  const dayItems = dates.get(day) ?? [];
  const dueToday = dates.get(today)?.length ?? 0;
  const overdue = model.deadlines.filter(row => row.date < today);
  const deadlineItems = deadlineView === "overdue" ? overdue : model.upcoming;
  const items = reviewOnly ? model.priorityQueue.filter(item => item.kind === "case" && item.stage === "REVIEW") : model.priorityQueue;
  const chooseQueue = (view: typeof mode, review = false) => {
    setMode(view);
    setReviewOnly(review);
    setLimit(8);
  };
  const openQueue = (view: typeof mode, review = false) => {
    chooseQueue(view, review);
    queueRef.current?.scrollIntoView({ block: "start" });
  };

  return (
    <div className="manager-dashboard">
      <div className="manager-intro">
        <div>
          <p className="manager-eyebrow">{user?.organisation ?? "PV Assist"} · Pharmacovigilance</p>
          <h1>PV Manager dashboard</h1>
          <p className="manager-muted">Act on urgent cases and keep upcoming deadlines in view.</p>
        </div>
        <div className="manager-actions">
          <time className="manager-today" dateTime={today}><CalendarDays size={16} />{longDate.format(dateAtUtc(today))}</time>
          <Button size="icon" variant="outline" aria-label="Refresh dashboard" title="Refresh dashboard" disabled={fetching}
            onClick={() => void Promise.all(sources.map(source => source.query.refetch()))}>
            <RefreshCw className={fetching ? "motion-safe:animate-spin" : undefined} />
          </Button>
          <Button className="manager-primary" onClick={() => openQueue("priority")}>Review queue <ArrowRight /></Button>
        </div>
      </div>

      {!!failed.length && <div role="alert" className="manager-alert">
        <strong>Some dashboard data could not be refreshed.</strong>{" "}
        {failed.map(source => source.label).join(", ")}. Previously loaded figures may be out of date.
        <Button size="sm" variant="outline" onClick={() => void Promise.all(failed.map(source => source.query.refetch()))}>Retry</Button>
      </div>}

      <div className="manager-metrics" aria-label="Organisation totals">
        <button className="manager-metric" onClick={() => openQueue("priority", true)}>
          <Metric label="Needs review" count={cases.data && model.reviewCount} note={sourceNote(cases, model.reviewDue + " due today or overdue")} icon={<ClipboardList />} />
        </button>
        <button className="manager-metric" onClick={() => openQueue("stages")}>
          <Metric label="Open cases" count={cases.data && model.openCount} note={sourceNote(cases, model.branchCount ? model.branchCount + " reporting branches" : "Across the organisation")} icon={<FolderOpen />} />
        </button>
        <Link className="manager-metric" to="/psur-calendar">
          <Metric label="PSURs due soon" count={catalog.data && model.psurDue} note={sourceNote(catalog, model.psurOverdue ? model.psurOverdue + " overdue separately" : "In the next 30 days")} icon={<CalendarDays />} />
        </Link>
        <Link className="manager-metric" to="/quality-control">
          <Metric label="QC pending" count={qc.data && model.qcPending} note={sourceNote(qc, "Awaiting independent review")} icon={<ShieldCheck />} />
        </Link>
      </div>

      <div className="manager-layout">
        <section className="manager-panel manager-queue" ref={queueRef} aria-label="Manager review queue">
          <PanelHeader title="Priority queue" hint="Open cases and independent quality control">
            <Button size="sm" variant="outline" asChild><Link to="/cases">Full case queue</Link></Button>
          </PanelHeader>
          <div className="manager-queue-toolbar">
            <div role="group" aria-label="Queue view" className="manager-mode">
              <button aria-pressed={mode === "priority"} onClick={() => chooseQueue("priority")}>By priority</button>
              <button aria-pressed={mode === "stages"} onClick={() => chooseQueue("stages")}>By stage</button>
            </div>
            {reviewOnly && <Button size="sm" variant="ghost" onClick={() => chooseQueue("priority")}>Clear review filter</Button>}
          </div>
          {queuePending ? <p role="status" className="manager-empty">Loading the queue…</p> : mode === "priority" ? (
            <div className="manager-switch-view" key={reviewOnly ? "review" : "priority"}>
              {items.length === 0 ? <p className="manager-empty">{reviewOnly ? "No cases are awaiting review." : "No open case or QC tasks in the available data."}</p> : (
                <div className="manager-table-wrap">
                  <table className="manager-table">
                    <thead><tr><th scope="col">Reference</th><th scope="col">Action</th><th scope="col">Branch / team</th><th scope="col">Due</th><th scope="col">Status</th></tr></thead>
                    <tbody>{items.slice(0, limit).map(item => (
                      <tr key={item.kind + item.id}>
                        <th scope="row"><QueueReference item={item} /></th><td>{item.action}</td><td>{item.context}</td>
                        <td>{item.kind === "case" && item.date ? <time dateTime={item.date}>{shortDate.format(dateAtUtc(item.date))}</time> : "—"}</td>
                        <td>{item.kind === "case" ? (
                          item.date && item.date <= today
                            ? <StatusPill tone={item.date === today ? "warning" : "critical"}>{item.date === today ? "Due today" : "Overdue"}</StatusPill>
                            : <WorkflowBadge value={item.stage} />
                        ) : <StatusPill tone="warning">Pending QC</StatusPill>}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              {!!items.length && <div className="manager-panel-footer">
                <span>Showing {Math.min(limit, items.length)} of {items.length}{reviewOnly ? " awaiting review" : " queue items"}</span>
                {items.length > limit && <Button variant="outline" size="sm" onClick={() => setLimit(limit + 8)}>Show more</Button>}
              </div>}
            </div>
          ) : (
            <div className="manager-switch-view" key="stages">
              {!cases.data ? <p className="manager-empty">Case stages are unavailable.</p> : (
                <div className="manager-stages">
                  {model.stages.map(stage => (
                    <div className="manager-stage" key={stage.label}>
                      <h3>{stage.label} <span>{stage.items.length}</span></h3>
                      {stage.items.length ? stage.items.slice(0, limit).map(item => (
                        <div className="manager-stage-case" key={item.id}>
                          <QueueReference item={item} /><WorkflowBadge value={item.stage} />
                          <span className="manager-muted">{item.context}</span>
                        </div>
                      )) : <p className="manager-muted">No cases in this stage.</p>}
                    </div>
                  ))}
                </div>
              )}
              {model.stages.some(stage => stage.items.length > limit) && <div className="manager-panel-footer"><Button variant="outline" size="sm" onClick={() => setLimit(limit + 8)}>Show more cases</Button></div>}
            </div>
          )}
        </section>

        <div className="manager-stack">
          <section className="manager-panel" aria-label="Deadline calendar">
            <PanelHeader title="This week" hint="Case, PSUR and registration deadlines">
              <Button variant="outline" size="sm" asChild><Link to="/psur-calendar">Calendar</Link></Button>
            </PanelHeader>
            <div className="manager-week">
              <div className="manager-week-caption">
                <strong>{week[0] && shortDate.format(dateAtUtc(week[0]))} – {week[6] && longDate.format(dateAtUtc(week[6]))}</strong>
                <span>{deadlinesPending ? "Loading…" : deadlinesPartial ? "Partial data" : dueToday + " due today"}</span>
              </div>
              <div className="manager-days" role="group" aria-label="Select a day">
                {week.map(date => {
                  const count = dates.get(date)?.length ?? 0;
                  return <button key={date} aria-pressed={date === day} aria-current={date === today ? "date" : undefined}
                    aria-label={longDate.format(dateAtUtc(date)) + (deadlinesPending ? "" : ", " + count + " deadlines")}
                    onClick={() => setSelectedDay(date)}>
                    <span>{weekday.format(dateAtUtc(date))}</span>
                    <strong>{Number(date.slice(-2))}</strong>
                    <i aria-hidden="true" data-due={count > 0} />
                  </button>;
                })}
              </div>
            </div>
            {deadlinesPending && !dayItems.length ? <p className="manager-empty" role="status">Loading deadlines…</p> : (
              <DeadlineList key={day} items={dayItems} today={today} date={day} />
            )}
          </section>
          <section className="manager-panel" aria-label="Upcoming deadlines">
            <PanelHeader title="Upcoming deadlines" hint="Next reporting milestones" />
            {(overdue.length > 0 || deadlineView === "overdue") && (
              <div className="manager-queue-toolbar">
                <div className="manager-mode" role="group" aria-label="Deadline status">
                  <button aria-pressed={deadlineView === "upcoming"} onClick={() => setDeadlineView("upcoming")}>Upcoming</button>
                  <button aria-pressed={deadlineView === "overdue"} onClick={() => setDeadlineView("overdue")}>Overdue ({overdue.length})</button>
                </div>
              </div>
            )}
            {deadlinesPending && !deadlineItems.length ? <p className="manager-empty" role="status">Loading deadlines…</p> :
              deadlineView === "overdue" && !deadlineItems.length ? <p className="manager-empty">No overdue deadlines.</p> :
              <DeadlineList key={deadlineView} items={deadlineItems} today={today} />}
            {catalog.data && model.psurUnscheduled > 0 && (
              <div className="manager-panel-footer"><Link to="/psur-calendar" className="manager-reference">{model.psurUnscheduled} PSUR schedule{model.psurUnscheduled === 1 ? "" : "s"} incomplete</Link></div>
            )}
          </section>
        </div>
      </div>

      <nav className="manager-shortcuts" aria-label="Manager shortcuts">
        <Link to="/cases"><FolderOpen /><span><strong>Open case workbench</strong><small>Review reports and assignments</small></span></Link>
        <Link to="/psur-calendar"><CalendarDays /><span><strong>Open PSUR calendar</strong><small>See reporting dates and drafts</small></span></Link>
        <Link to="/literature"><BookOpen /><span><strong>Review literature</strong><small>Screen saved sources</small></span></Link>
      </nav>
    </div>
  );
}
