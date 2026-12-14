import { describe, expect, it } from "vitest";
import { journalQueues, routineCoverage, type QcEntry, type QcRegister } from "./quality-control";
const entry = (id: string, overrides: Partial<QcEntry> = {}): QcEntry => ({
  id,
  kind: "JOURNAL",
  reference: id,
  title: id,
  reviewer_id: "original",
  processed_on: "2026-09-14",
  threshold: 2,
  created_at: "2026-09-14T09:00:00Z",
  ...overrides,
});
const register = (entries: QcEntry[]): QcRegister => ({
  entries,
  tasks: [],
  reviews: [],
  staff: [],
});
describe("QC coverage", () => {
  it("rounds up the 10% target and counts completed reviews, not selections", () => {
    const data = register(Array.from({ length: 11 }, (_, i) => entry(`${i}`, { kind: "REPORT" })));
    data.tasks.push({
      id: "task",
      entry_id: "0",
      trigger_reason: "Routine",
      created_at: "2026-12-14",
    });
    expect(routineCoverage(data)).toEqual({ total: 11, target: 2, selected: 1, completed: 0 });
    expect(routineCoverage(register([])).target).toBe(0);
  });
});
describe("periodic QC", () => {
  it("triggers at the threshold and keeps reviewers separate", () => {
    const data = register([entry("1"), entry("2"), entry("3", { reviewer_id: "other" })]);
    const queues = journalQueues(data, new Date("2026-10-01"));
    expect(queues[0]).toMatchObject({ count: 2, volumeDue: true, due: true });
    expect(queues[1]).toMatchObject({ count: 1, due: false });
  });
  it("uses calendar months and triggers exactly on the boundary", () => {
    const data = register([entry("1", { threshold: 20, processed_on: "2026-08-31" })]);
    expect(journalQueues(data, new Date("2026-11-29T23:59:59Z"))[0]?.due).toBe(false);
    expect(journalQueues(data, new Date("2026-11-30T00:00:00Z"))[0]?.due).toBe(true);
  });
  it("suppresses another sample while pending and resets from completed QC", () => {
    const data = register([entry("1"), entry("2")]);
    data.tasks.push({
      id: "t",
      entry_id: "1",
      trigger_reason: "Periodic",
      created_at: "2026-11-01T00:00:00Z",
    });
    expect(journalQueues(data, new Date("2026-12-14"))[0]).toMatchObject({
      pending: true,
      due: false,
    });
    data.reviews.push({
      id: "r",
      task_id: "t",
      reviewer_id: "independent",
      outcome: "CORRECTIONS_REQUIRED",
      checks: {},
      findings: "Correct terms",
      created_at: "2026-12-01T00:00:00Z",
    });
    expect(journalQueues(data, new Date("2026-12-14"))[0]).toMatchObject({
      count: 0,
      pending: false,
      due: false,
    });
    data.entries.push(
      entry("3", { created_at: "2026-12-02T00:00:00Z", processed_on: "2026-12-02" }),
    );
    expect(journalQueues(data, new Date("2027-03-01T00:00:00Z"))[0]).toMatchObject({
      count: 1,
      timeDue: true,
      due: true,
    });
  });
});
