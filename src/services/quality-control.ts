import { addMonths } from "date-fns";

export type QcKind = "REPORT" | "JOURNAL";
export interface QcEntry {
  id: string;
  kind: QcKind;
  reference: string;
  title: string;
  reviewer_id: string;
  processed_on: string;
  threshold: number;
  created_at: string;
}
export interface QcTask {
  id: string;
  entry_id: string;
  trigger_reason: string;
  created_at: string;
}
export interface QcReview {
  id: string;
  task_id: string;
  reviewer_id: string;
  outcome: "PASS" | "CORRECTIONS_REQUIRED";
  checks: Record<string, boolean>;
  findings: string;
  created_at: string;
}
export interface QcRegister {
  entries: QcEntry[];
  tasks: QcTask[];
  reviews: QcReview[];
  staff: { id: string; full_name: string | null; role: string }[];
}
export const QC_CHECKS = {
  classification: "Classification checked",
  comments: "Comments checked",
  keywords: "Safety keywords checked",
  pv_terms: "PV terms and attributes checked",
  all_articles: "Whole journal issue re-read; all articles checked for missed safety information",
};
export function requiredChecks(kind: QcKind) {
  return kind === "REPORT"
    ? (["classification", "comments", "keywords", "pv_terms"] as const)
    : (["all_articles", "classification", "keywords", "pv_terms"] as const);
}
export function routineCoverage(data: QcRegister) {
  const reports = new Set(data.entries.filter((e) => e.kind === "REPORT").map((e) => e.id));
  const tasks = data.tasks.filter((t) => reports.has(t.entry_id));
  const completed = tasks.filter((t) => data.reviews.some((r) => r.task_id === t.id)).length;
  return {
    total: reports.size,
    selected: tasks.length,
    completed,
    target: Math.ceil(reports.size / 10),
  };
}
export function journalQueues(data: QcRegister, now = new Date()) {
  const journals = data.entries.filter((e) => e.kind === "JOURNAL");
  return [...new Set(journals.map((e) => e.reviewer_id))].map((reviewerId) => {
    const entries = journals
      .filter((e) => e.reviewer_id === reviewerId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
    const ids = new Set(entries.map((e) => e.id));
    const tasks = data.tasks.filter((t) => ids.has(t.entry_id));
    const taskIds = new Set(tasks.map((t) => t.id));
    const lastReview = data.reviews
      .filter((r) => taskIds.has(r.task_id))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const outstanding = entries.filter((e) => !lastReview || e.created_at > lastReview.created_at);
    const firstDate = outstanding.map((e) => e.processed_on).sort()[0];
    const baseline = lastReview?.created_at ?? (firstDate ? `${firstDate}T00:00:00Z` : null);
    const dueOn = baseline ? addMonths(new Date(baseline), 3) : null;
    const threshold = entries[0]?.threshold ?? 10;
    const pending = tasks.some((t) => !data.reviews.some((r) => r.task_id === t.id));
    const volumeDue = outstanding.length >= threshold;
    const timeDue = !!dueOn && now >= dueOn;
    return {
      reviewerId,
      count: outstanding.length,
      threshold,
      dueOn,
      pending,
      volumeDue,
      timeDue,
      due: outstanding.length > 0 && !pending && (volumeDue || timeDue),
    };
  });
}
