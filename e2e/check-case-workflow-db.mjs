// Runs the case workflow guard in a throwaway in-memory PostgreSQL.
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const db = new PGlite({ extensions: { pgcrypto } });
const ORG = "00000000-0000-0000-0000-0000000000aa";
const OTHER = "00000000-0000-0000-0000-0000000000bb";
const id = (n) => `00000000-0000-0000-0000-00000000000${n}`;
await db.exec(`
create schema auth; create schema extensions; create extension pgcrypto with schema extensions;
create role anon; create role authenticated;
create table auth.users(id uuid primary key, encrypted_password text);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create table profiles(id uuid primary key,organization_id uuid,role text,full_name text);
create table pv_cases(id text primary key,data jsonb not null,organization_id uuid,updated_at timestamptz not null default now());
create table pv_audit_events(id text primary key,organization_id uuid,occurred_at timestamptz,data jsonb);
insert into profiles values('${id(1)}','${ORG}','PV_MANAGER','M'),('${id(2)}','${ORG}','PV_COORDINATOR','C'),
 ('${id(3)}','${ORG}','FIELD_ASSOCIATE','F'),('${id(4)}','${OTHER}','PV_MANAGER','X');
insert into auth.users select id,extensions.crypt('right-password',extensions.gen_salt('bf',4)) from profiles;
grant usage on schema auth to authenticated; grant select,insert,update on pv_cases to authenticated;
`);
await db.exec(
  readFileSync(
    new URL("../supabase/migrations/20261229090000_case_workflow_guard.sql", import.meta.url),
    "utf8",
  ),
);
const as = (n) => db.exec(`reset role; set test.uid='${n ? id(n) : ""}'; ${n ? "set role authenticated" : ""}`);
const coded = [{ reportedTerm: "Rash", codedTerm: { code: "10037844" } }];
const uncoded = [{ reportedTerm: "Rash", codedTerm: null }];
let seq = 0;
const suspectProducts = [{ reportedName: "Amoxil" }];
const judged = [{ product: "Amoxil", reaction: "Rash", category: "POSSIBLE" }];
async function seed(step, reactions = coded, causality = judged) {
  await as(0);
  const key = `case-${++seq}`;
  await db.query("insert into pv_cases(id,data,organization_id) values($1,$2,$3)", [
    key,
    JSON.stringify({ workflowStep: step, reactions, suspectProducts, causality }),
    ORG,
  ]);
  return key;
}
const move = (key, step) =>
  db.query("update pv_cases set data=data||jsonb_build_object('workflowStep',$2::text) where id=$1", [key, step]);
const step = async (key) =>
  (await db.query("select data->>'workflowStep' s from pv_cases where id=$1", [key])).rows[0].s;
const close = async (key, password, reason = "done") =>
  (await db.query("select pv_close_case($1,$2,$3) r", [key, reason, password])).rows[0].r.status;

const versionOf = async (key) =>
  (await db.query("select updated_at::text v from pv_cases where id=$1", [key])).rows[0].v;
const assess = async (key, { product = "Amoxil", reaction = "Rash", category = "PROBABLE", why = "Resolved after stopping", v } = {}) =>
  db.query("select pv_assess_causality($1,$2,$3,$4,$5,$6::timestamptz)", [
    key, product, reaction, category, why, v ?? (await versionOf(key)),
  ]);

// The normal path, one role at a time.
let key = await seed("INTAKE");
await as(3);
await move(key, "TRIAGE");
await move(key, "CODING");
await assert.rejects(move(key, "REVIEW"), /role cannot/);
await as(2);
await move(key, "REVIEW");
await assert.rejects(move(key, "QC"), /Assess causality/);
await assess(key);
await move(key, "QC");
await move(key, "REGULATORY_READY");
await assert.rejects(move(key, "CLOSED"), /role cannot/);
await assert.rejects(close(key, "right-password"), /Only a PV Manager/);
await as(1);
await assert.rejects(move(key, "CLOSED"), /requires the manager/);
await assert.rejects(close(key, "right-password", " "), /Record why/);
assert.equal(await close(key, "wrong"), "INCORRECT_PASSWORD");
assert.equal(await step(key), "REGULATORY_READY");
assert.equal(await close(key, "right-password"), "CLOSED");
assert.equal(await step(key), "CLOSED");
await assert.rejects(move(key, "INTAKE"), /past Review/);
await as(0);
const audit = (await db.query("select data from pv_audit_events")).rows;
assert.deepEqual(audit.map((a) => a.data.action).sort(), ["CAUSALITY_ASSESSED", "WORKFLOW_ADVANCED"]);
await as(1);
await assert.rejects(assess(key), /until the case is closed/);

// Causality: every pair, only through the function, by the right people.
key = await seed("REVIEW", [...coded, { reportedTerm: "Fever", codedTerm: { code: "10016558" } }], null);
await as(3);
await assert.rejects(assess(key), /Only a PV Coordinator/);
await as(4);
await assert.rejects(assess(key, { v: "2026-01-01" }), /Case not found/);
await as(2);
await assert.rejects(
  db.query("update pv_cases set data=data||jsonb_build_object('causality',$2::jsonb) where id=$1", [key, JSON.stringify(judged)]),
  /assessment form/,
);
await assert.rejects(assess(key, { category: "MAYBE" }), /WHO-UMC/);
await assert.rejects(assess(key, { why: "short" }), /Record the reason/);
await assert.rejects(assess(key, { product: "Other" }), /does not report/);
const before = await versionOf(key);
await assess(key);
await assert.rejects(assess(key, { reaction: "Fever", v: before }), /Someone else changed/);
await assert.rejects(move(key, "QC"), /Assess causality/);
await assess(key, { reaction: "Fever", category: "UNASSESSABLE" });
await assess(key, { category: "UNLIKELY" });
const causality = async (k) =>
  (await db.query("select data->'causality' c from pv_cases where id=$1", [k])).rows[0].c;
assert.deepEqual((await causality(key)).map((a) => [a.reaction, a.category, a.assessedBy]), [
  ["Fever", "UNASSESSABLE", "C"],
  ["Rash", "UNLIKELY", "C"],
]);
// Correcting the case clears the judgement; an older unjudged case cannot close.
await move(key, "INTAKE");
assert.equal(await causality(key), null);
key = await seed("REGULATORY_READY", coded, null);
await as(1);
await assert.rejects(close(key, "right-password"), /Assess causality/);
await assess(key);
assert.equal(await close(key, "right-password"), "CLOSED");

// Coding is required to leave Coding, and to close an older uncoded case.
for (const reactions of [uncoded, [], [...coded, ...uncoded], [{ codedTerm: { code: "AI-SUGGESTED" } }]]) {
  key = await seed("CODING", reactions);
  await as(1);
  await assert.rejects(move(key, "REVIEW"), /Code every reaction/);
}
key = await seed("REGULATORY_READY", uncoded);
await as(1);
await assert.rejects(close(key, "right-password"), /Code every reaction/);
assert.equal(await step(key), "REGULATORY_READY");

// No skipping; resubmission works only before QC; other edits are untouched.
key = await seed("INTAKE");
await as(1);
await assert.rejects(move(key, "QC"), /one workflow step/);
await db.query(`update pv_cases set data=data||'{"narrative":"x"}' where id=$1`, [key]);
key = await seed("REVIEW");
await as(3);
await move(key, "INTAKE");
await assert.rejects(
  db.query("insert into pv_cases(id,data) values('forged','{\"workflowStep\":\"CLOSED\"}')"),
  /start at Intake/,
);

// The id cannot be changed or blanked to match an unset closing or assessing flag.
key = await seed("REGULATORY_READY");
await as(2);
for (const patch of ['{"workflowStep":"CLOSED"}', '{"causality":[]}'])
  for (const newId of ["", "renamed"])
    await assert.rejects(
      db.query("update pv_cases set id=$2,data=data||$3::jsonb where id=$1", [key, newId, patch]),
      /needs an id|id cannot be changed/,
    );
await as(1);
await assert.rejects(
  db.query("update pv_cases set id='',data=data||'{\"workflowStep\":\"CLOSED\"}' where id=$1", [key]),
  /needs an id|id cannot be changed/,
);
await assert.rejects(
  db.query("insert into pv_cases(id,data) values('','{\"workflowStep\":\"INTAKE\"}')"),
  /needs an id/,
);

// Each write changes the version, so a stale save matches no row.
key = await seed("INTAKE");
await as(2);
const version = (await db.query("select updated_at::text v from pv_cases where id=$1", [key])).rows[0].v;
const save = () =>
  db.query("update pv_cases set data=data||'{\"narrative\":\"n\"}' where id=$1 and updated_at=$2::timestamptz", [key, version]);
assert.equal((await save()).affectedRows, 1);
assert.equal((await save()).affectedRows, 0);

// Another organization's manager, and repeated wrong passwords.
key = await seed("REGULATORY_READY");
await as(4);
await assert.rejects(close(key, "right-password"), /Case not found/);
await as(1);
for (let i = 0; i < 5; i++) assert.equal(await close(key, "wrong"), "INCORRECT_PASSWORD");
assert.equal(await close(key, "right-password"), "TOO_MANY_ATTEMPTS");
await assert.rejects(db.query("select * from pv_closure_password_failures"), /permission denied/);
await db.exec("reset role");
console.log("PASS case workflow rules: order, roles, coding, causality, closure password, versioning, tenant scope");
await db.close();
