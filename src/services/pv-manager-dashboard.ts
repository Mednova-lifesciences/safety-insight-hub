import type { CaseSummary, WorkflowStep } from "@/types/pv";
import type { CatalogDrug } from "@/services/api/products";
import { allAlerts, type Registration } from "@/services/api/registrations";
import { addDaysIso, daysBetween, reportingClock } from "@/services/api/regulatory-clock";
import { buildCalendar, DUE_SOON_DAYS } from "@/services/psur/own-brand-calendar";
import type { QcRegister } from "@/services/quality-control";

export const MANAGER_STAGES: { label: string; steps: WorkflowStep[] }[] = [
  { label: "Intake and coding", steps: ["INTAKE", "TRIAGE", "CODING"] },
  { label: "In review", steps: ["REVIEW"] },
  { label: "QC and regulatory", steps: ["QC", "REGULATORY_READY"] },
];

type CaseItem = {
  kind: "case";
  id: string;
  action: string;
  context: string;
  stage: WorkflowStep;
  date?: string;
  priority: CaseSummary["priority"];
  serious: boolean;
};
type QcItem = { kind: "qc"; id: string; reference: string; action: string; context: string };
export type QueueItem = CaseItem | QcItem;

export type ManagerDeadline = {
  id: string;
  date: string;
  label: string;
  title: string;
} & (
  | { kind: "case"; caseId: string }
  | { kind: "psur" }
  | { kind: "registration" }
);

const actions: Record<WorkflowStep, string> = {
  INTAKE: "Triage report",
  TRIAGE: "Review triage",
  CODING: "Check case coding",
  REVIEW: "Review case",
  QC: "Review case QC",
  REGULATORY_READY: "Review regulatory-ready case",
  CLOSED: "Closed",
};

export function managerWeek(selectedDay: string): string[] {
  const day = new Date(selectedDay + "T00:00:00Z").getUTCDay();
  const monday = addDaysIso(selectedDay, -((day + 6) % 7));
  return monday ? Array.from({ length: 7 }, (_, index) => addDaysIso(monday, index)!) : [];
}

const rank: Record<CaseSummary["priority"], number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

export function buildManagerDashboard(
  cases: CaseSummary[],
  catalog: CatalogDrug[],
  qc: QcRegister | undefined,
  registrations: Registration[],
  today: string,
) {
  const open = cases.filter(row => row.workflowStep !== "CLOSED");
  const reviewedTasks = new Set(qc?.reviews.map(review => review.task_id));
  const entries = new Map(qc?.entries.map(entry => [entry.id, entry]));
  const pending: QcItem[] = (qc?.tasks ?? []).filter(task => !reviewedTasks.has(task.id))
    .sort((a,b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .map(task => {
      const entry = entries.get(task.entry_id);
      return {
        kind: "qc",
        id: task.id,
        reference: entry?.reference ?? task.id,
        action: entry?.kind === "JOURNAL" ? "Review journal sample" : entry ? "Review report sample" : "Open QC task",
        context: entry?.title ?? "Quality control",
      };
    });
  const openItems = open.map<CaseItem>(row => {
    const clock = reportingClock(row, today);
    return {
      kind: "case",
      id: row.id,
      action: actions[row.workflowStep],
      context: row.branch || row.assignedTo || "Unassigned",
      stage: row.workflowStep,
      ...(clock.deadline && clock.status !== "STOPPED" ? {date: clock.deadline} : {}),
      priority: row.priority,
      serious: row.seriousness === "SERIOUS",
    };
  }).sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999")
    || Number(b.serious) - Number(a.serious)
    || (rank[a.priority] ?? 3) - (rank[b.priority] ?? 3)
    || a.id.localeCompare(b.id));
  const intervals = buildCalendar(catalog, today);
  const psurDeadlines: ManagerDeadline[] = intervals.flatMap(row => row.deadline ? [{
    kind: "psur",
    id: row.drug.id,
    title: row.drug.name,
    label: "PSUR submission deadline",
    date: row.deadline,
  }] : []);
  const deadlines: ManagerDeadline[] = [
    ...psurDeadlines,
    ...allAlerts(registrations, today).map<ManagerDeadline>(row => ({
      kind: "registration", id: row.key, title: row.productName, label: row.title, date: row.date,
    })),
    ...openItems.flatMap<ManagerDeadline>(row => row.date ? [{
      kind: "case", id: row.id, caseId: row.id, title: row.id, label: "Case reporting deadline", date: row.date,
    }] : []),
  ].sort((a,b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const needsReview = openItems.filter(row => row.stage === "REVIEW");
  // Show due cases first, then independent QC and the remaining case work.
  const isUrgent = (row: CaseItem) => !!row.date && (daysBetween(today, row.date) ?? Infinity) <= 3;
  return {
    openCount: open.length,
    branchCount: new Set(open.map(row => row.branch?.trim()).filter(Boolean)).size,
    reviewCount: needsReview.length,
    reviewDue: needsReview.filter(row => row.date && row.date <= today).length,
    psurDue: intervals.filter(row => row.daysToDeadline !== undefined &&
      row.daysToDeadline >= 0 && row.daysToDeadline <= DUE_SOON_DAYS).length,
    psurOverdue: intervals.filter(row => row.status === "OVERDUE").length,
    psurUnscheduled: intervals.filter(row => row.status === "NOT_SET_UP").length,
    qcPending: pending.length,
    priorityQueue: [...openItems.filter(isUrgent), ...pending, ...openItems.filter(row => !isUrgent(row))] as QueueItem[],
    stages: MANAGER_STAGES.map(stage => ({
      label: stage.label,
      items: openItems.filter(item => stage.steps.includes(item.stage)),
    })),
    deadlines,
    upcoming: deadlines.filter(row => row.date >= today),
  };
}
