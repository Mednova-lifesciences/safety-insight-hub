import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const db = new PGlite();
await db.exec(`
create schema auth; create role authenticated;
create function auth.uid() returns uuid language sql as 'select ''00000000-0000-0000-0000-000000000001''::uuid';
create function current_org_id() returns int language sql as 'select 1';
create table profiles(id uuid,role text); insert into profiles values(auth.uid(),'TEST');
create table pv_cases(id text primary key, data jsonb, organization_id int default 1, updated_at timestamptz);
create table pv_coding_suggestions(id text primary key,case_id text,data jsonb);
create table pv_coding_history(id text primary key,case_id text,data jsonb);
create table pv_audit_events(id text primary key,occurred_at timestamptz,data jsonb);
insert into pv_cases(id,data) values('case','{"reactions":[{"reportedTerm":"Rash"},{"reportedTerm":"Nausea"}]}');
`);
await db.exec(
  readFileSync(
    new URL("../supabase/migrations/20261202000100_coding_decision.sql", import.meta.url),
    "utf8",
  ),
);
await db.exec(
  readFileSync(
    new URL("../supabase/migrations/20261203000100_coding_audit_text.sql", import.meta.url),
    "utf8",
  ),
);
const candidate = {
  kind: "REACTION",
  sourceText: "Nausea",
  term: "Nausea",
  code: "100",
  dictionary: "MedDRA",
  dictionaryVersion: "28",
  status: "PENDING",
};
async function seed(id, fields = {}) {
  await db.query("insert into pv_coding_suggestions values($1,'case',$2)", [
    "case:" + id,
    JSON.stringify({ ...candidate, ...fields }),
  ]);
}
const accept = (id) => db.query("select pv_decide_coding('case',$1,'ACCEPTED','review')", [id]);
const read = async (sql) => (await db.query(sql)).rows[0];
await seed("1");
await db.exec("alter table pv_coding_history add constraint injected_failure check(false)");
await assert.rejects(accept("1"));
assert.equal((await read("select data from pv_cases")).data.reactions[1].codedTerm, undefined);
assert.equal((await read("select data from pv_coding_suggestions")).data.status, "PENDING");
await db.exec("alter table pv_coding_history drop constraint injected_failure");
await accept("1");
await accept("1");
const { data } = await read("select data from pv_cases");
assert.equal(data.reactions[0].codedTerm, undefined);
assert.equal(data.reactions[1].codedTerm.code, "100");
assert.equal((await read("select count(*)::int as n from pv_audit_events")).n, 1);
assert.equal(typeof (await read("select data from pv_audit_events")).data.newValue, "string");
await seed("2", { code: "AI-SUGGESTED" });
await assert.rejects(accept("2"));
await seed("3", { sourceText: "missing" });
await assert.rejects(accept("3"));
await seed("4", { dictionaryVersion: "DEMO-WHODrug-sample" });
await assert.rejects(accept("4"));
await db.exec("update pv_cases set data=jsonb_set(data,'{reactions,0,reportedTerm}','\"Nausea\"')");
await seed("5");
await assert.rejects(accept("5"));
await db.exec("update pv_cases set organization_id=2");
await assert.rejects(accept("5"), /no rows/);
await db.exec("update pv_cases set organization_id=1");
await db.exec(
  "create table pv_dictionary_terms(id text, term text, kind text, synonyms text[]); insert into pv_dictionary_terms select n::text,'Other '||n,'DRUG','{}' from generate_series(1,1500)n; insert into pv_dictionary_terms values('1501','Paracetamol','DRUG',array['Panadol'])",
);
await db.exec(
  readFileSync(
    new URL("../supabase/migrations/20261202000200_drug_lookup.sql", import.meta.url),
    "utf8",
  ),
);
assert.equal((await read("select * from pv_find_drug_terms('PANADOL 500 mg')")).id, "1501");
assert.equal((await read("select * from pv_find_drug_terms('paracetamol')")).id, "1501");
await db.exec(
  readFileSync(
    new URL("../supabase/migrations/20261202000300_case_id.sql", import.meta.url),
    "utf8",
  ),
);
const ids = await Promise.all(
  Array.from({ length: 25 }, () => read("select pv_create_case('{}') as id")),
);
assert.equal(new Set(ids.map((row) => row.id)).size, 25);
assert.equal((await read("select count(*)::int n from pv_cases where data->>'id'=id")).n, 25);
// Exercise invoker permissions with RLS enabled, rather than only the owner.
await db.exec(`
  create role anon;
  grant usage on schema public, auth to authenticated, anon;
  grant select on profiles to authenticated;
  grant select,insert,update on pv_cases,pv_coding_suggestions,pv_coding_history,pv_audit_events to authenticated;
  alter table pv_cases enable row level security;
  create policy case_org on pv_cases to authenticated using(organization_id=current_org_id()) with check(organization_id=current_org_id());
  insert into pv_cases(id,data,organization_id) values('foreign','{}',2);
  set role authenticated;
`);
assert.equal((await read("select count(*)::int n from pv_cases where id='foreign'")).n, 0);
await assert.rejects(db.query("select pv_decide_coding('foreign','x','ACCEPTED','test')"));
const allocated = await read("select pv_create_case('{}') as id");
assert.ok(allocated.id.startsWith("MN-"));
await db.exec("reset role; set role anon");
await assert.rejects(db.query("select pv_create_case('{}')"), /permission denied/);
await assert.rejects(
  db.query("select pv_decide_coding('case','1','ACCEPTED','test')"),
  /permission denied/,
);
await db.exec("reset role");
await db.close();
console.log("Passed SQL target, rollback, retry, missing source and unverified code checks.");
