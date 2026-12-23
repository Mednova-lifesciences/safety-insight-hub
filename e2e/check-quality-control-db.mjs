import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const db = new PGlite();
const org = "00000000-0000-0000-0000-000000000010";
const otherOrg = "00000000-0000-0000-0000-000000000020";
const original = "00000000-0000-0000-0000-000000000001";
const coordinator = "00000000-0000-0000-0000-000000000002";
const field = "00000000-0000-0000-0000-000000000003";
await db.exec(`
create schema auth; create role authenticated; create role anon;
create function auth.uid() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
`);
await db.exec(`
create table organizations(id uuid primary key);
create table profiles(id uuid primary key, role text, full_name text, organization_id uuid);
insert into organizations values('${org}'),('${otherOrg}');
insert into profiles values('${original}','PV_COORDINATOR','Original','${org}'),('${coordinator}','PV_MANAGER','QC reviewer','${org}'),('${field}','FIELD_ASSOCIATE','Student','${org}');
create function public.current_org_id() returns uuid language sql as $$select organization_id from public.profiles where id=auth.uid()$$;
create table pv_audit_events(id text primary key, organization_id uuid, occurred_at timestamptz, data jsonb);
`);
await db.exec(
  readFileSync(
    new URL("../supabase/migrations/20261214000100_staff_quality_control.sql", import.meta.url),
    "utf8",
  ),
);
const actor = (id) => db.query("select set_config('test.actor',$1,false)", [id]);
const act = async (action, input = {}) =>
  (await db.query("select public.pv_qc_action($1,$2) as result", [action, JSON.stringify(input)]))
    .rows[0].result;
const read = async (sql) => (await db.query(sql)).rows;
const today = new Date().toISOString().slice(0, 10);
const source = (kind, reference, reviewer_id = original, overrides = {}) =>
  act("REGISTER", {
    kind,
    reference,
    title: reference,
    reviewer_id,
    processed_on: today,
    threshold: 2,
    ...overrides,
  });
await actor(original);
for (let i = 0; i < 11; i++) await source("REPORT", `Report ${i}`);
await act("SAMPLE_REPORTS");
assert.equal((await read("select * from pv_qc_tasks")).length, 2, "ceil(11 * 10%)");
await act("SAMPLE_REPORTS");
assert.equal((await read("select * from pv_qc_tasks")).length, 2, "repeat sampling is idempotent");
const task = (await read("select * from pv_qc_tasks"))[0];
const review = {
  task_id: task.id,
  outcome: "PASS",
  checks: { classification: true, comments: true, keywords: true, pv_terms: true },
  findings: "Reviewed source; no discrepancies.",
};
await assert.rejects(act("REVIEW", review), /different reviewer/);
await actor(coordinator);
await assert.rejects(act("REVIEW", { ...review, checks: {} }), /every required/);
await act("REVIEW", review);
await assert.rejects(act("REVIEW", review), /unique/);
await actor(field);
await assert.rejects(source("REPORT", "Forbidden", field), /own journal/);
await assert.rejects(source("JOURNAL", "Not own", original), /own journal/);
await assert.rejects(act("SAMPLE_REPORTS"), /Coordinator/);
await assert.rejects(act("REVIEW", review), /Coordinator/);
await source("JOURNAL", "Field issue", field, { threshold: 2 });
assert.equal(
  (await read(`select threshold from pv_qc_entries where reviewer_id='${field}'`))[0].threshold,
  10,
  "field cannot change risk profile",
);
await actor(coordinator);
await source("JOURNAL", "Issue 1");
await assert.rejects(act("SAMPLE_JOURNAL", { reviewer_id: original }), /No journal QC/);
await source("JOURNAL", "Issue 2");
await act("SAMPLE_JOURNAL", { reviewer_id: original });
await assert.rejects(act("SAMPLE_JOURNAL", { reviewer_id: original }), /already pending/);
const journalTask = (
  await read(
    "select t.* from pv_qc_tasks t join pv_qc_entries e on e.id=t.entry_id where e.kind='JOURNAL'",
  )
)[0];
await act("REVIEW", {
  ...review,
  task_id: journalTask.id,
  checks: { ...review.checks, all_articles: true },
  outcome: "CORRECTIONS_REQUIRED",
});
await assert.rejects(act("SAMPLE_JOURNAL", { reviewer_id: original }), /No journal QC/);
// Time trigger without reaching the workload threshold.
await source("JOURNAL", "Old issue", field, { processed_on: "2020-01-01", threshold: 20 });
await act("SAMPLE_JOURNAL", { reviewer_id: field });
assert.equal(
  (await read("select * from pv_qc_tasks where trigger_reason like '%three months%' ")).length,
  1,
);
await assert.rejects(
  source("JOURNAL", "Future issue", field, { processed_on: "2999-01-01" }),
  /check constraint/,
);
await assert.rejects(source("JOURNAL", "Issue 1"), /unique/);
await assert.rejects(
  source("JOURNAL", "Bad threshold", field, { threshold: 3 }),
  /check constraint/,
);
// Audit failures roll back the operational write too.
await db.exec("alter table pv_audit_events add constraint injected_failure check(false) not valid");
await assert.rejects(source("JOURNAL", "Must roll back"));
assert.equal(
  (await read("select * from pv_qc_entries where reference='Must roll back'")).length,
  0,
);
await db.exec("alter table pv_audit_events drop constraint injected_failure");
// Read isolation and no direct client mutation, even with authenticated role.
await db.exec(
  `grant usage on schema auth to authenticated; grant select on profiles to authenticated; set role authenticated;`,
);
assert.equal((await read("select * from pv_qc_entries")).length, 15);
await assert.rejects(db.exec("delete from pv_qc_entries"), /permission denied/);
await db.exec("reset role");
await db.exec(
  `update profiles set organization_id='${otherOrg}' where id='${coordinator}'; set role authenticated`,
);
assert.equal((await read("select * from pv_qc_entries")).length, 0);
await assert.rejects(act("REVIEW", review), /no rows/);
await db.exec("reset role");
console.log(
  "QC database checks passed: sampling, volume/time triggers, independent review, staff roles, RLS, validation and atomic audit.",
);
await db.close();
