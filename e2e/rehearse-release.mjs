import pg from "pg";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});
const files = [
  "20261202000100_coding_decision.sql",
  "20261202000200_drug_lookup.sql",
  "20261202000300_case_id.sql",
];
await client.connect();
try {
  const existing = await client.query(
    "select proname,pg_get_functiondef(oid) definition from pg_proc where pronamespace='public'::regnamespace and proname in ('pv_decide_coding','pv_lower_terms','pv_find_drug_terms','pv_create_case')",
  );
  const dir = join(tmpdir(), "safetycore-migration-" + Date.now());
  mkdirSync(dir);
  writeFileSync(join(dir, "existing-functions.json"), JSON.stringify(existing.rows, null, 2));
  if (existing.rowCount) throw Error("Migration objects already exist; inspect before applying");
  await client.query("begin");
  await client.query("set local lock_timeout='5s'");
  for (const name of files)
    await client.query(
      readFileSync(new URL("../supabase/migrations/" + name, import.meta.url), "utf8"),
    );
  const user = (
    await client.query(
      "select id,organization_id from profiles where email='test.coordinator@test.mednovalife.com'",
    )
  ).rows[0];
  assert.ok(user, "Synthetic coordinator required");
  await client.query("select set_config('request.jwt.claim.sub',$1,true)", [user.id]);
  await client.query("set local role authenticated");
  const data = {
    reactions: [{ reportedTerm: "Rash" }, { reportedTerm: "Nausea" }],
    suspectProducts: [],
  };
  const id = (await client.query("select pv_create_case($1) id", [data])).rows[0].id;
  const suggestion = {
    id: "release-check",
    kind: "REACTION",
    sourceText: "Nausea",
    term: "Nausea",
    code: "10028813",
    dictionary: "MedDRA",
    dictionaryVersion: "29.1",
    matchType: "EXACT",
    status: "PENDING",
  };
  await client.query("insert into pv_coding_suggestions(id,case_id,data) values($1,$2,$3)", [
    id + ":release-check",
    id,
    suggestion,
  ]);
  await client.query(
    "select pv_decide_coding($1,'release-check','ACCEPTED','Synthetic release check')",
    [id],
  );
  const saved = (await client.query("select data from pv_cases where id=$1", [id])).rows[0].data;
  assert.equal(saved.reactions[1].codedTerm.code, "10028813");
  assert.equal(saved.reactions[0].codedTerm, undefined);
  await client.query("select pv_decide_coding($1,'release-check','ACCEPTED','Retry')", [id]);
  assert.equal(
    Number(
      (await client.query("select count(*) from pv_coding_history where case_id=$1", [id])).rows[0]
        .count,
    ),
    1,
  );
  await client.query("select * from pv_find_drug_terms('paracetamol')");
  await client.query("rollback");
  console.log("Live-schema rehearsal passed and rolled back. Snapshot:", dir);
} catch (e) {
  await client.query("rollback").catch(() => {});
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
