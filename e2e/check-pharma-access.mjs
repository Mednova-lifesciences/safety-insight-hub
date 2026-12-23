import assert from "node:assert/strict";
const base = process.env.SUPABASE_URL;
const key =
  process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.ANON_KEY;
if (!base || !key) throw new Error("Public Supabase configuration is required.");
async function signin(email, password) {
  const r = await fetch(`${base}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(r.status, 200, `sign-in for synthetic account ${email}`);
  return r.json();
}
async function rest(session, path, body) {
  const r = await fetch(`${base}/rest/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      apikey: key,
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
  });
  return { status: r.status, data: await r.json() };
}
const sessions = {};
for (const role of ["coordinator", "manager", "field"])
  sessions[role] = await signin(
    `${role}@pharma-demo.safetyinsighthub.com`,
    process.env.PHARMA_DEMO_PASSWORD || "demo123",
  );
const other = await signin("test.field@test.mednovalife.com", process.env.TEST_PASSWORD);
const entries = await rest(
  sessions.coordinator,
  "pv_qc_entries?select=id,organization_id,reviewer_id,kind",
);
assert.equal(entries.status, 200);
assert.ok(entries.data.length >= 13);
const org = entries.data[0].organization_id;
const deniedRead = await rest(other, `pv_qc_entries?organization_id=eq.${org}&select=id`);
assert.equal(deniedRead.status, 200);
assert.deepEqual(deniedRead.data, []);
assert.ok([401, 403].includes((await rest(null, "pv_qc_entries?select=id")).status));
const forbidden = await rest(sessions.field, "rpc/pv_qc_action", {
  p_action: "SAMPLE_REPORTS",
  p_input: {},
});
assert.ok(forbidden.status >= 400);
assert.match(forbidden.data.message, /Coordinator access required/);
const foreignRegister = await rest(sessions.field, "rpc/pv_qc_action", {
  p_action: "REGISTER",
  p_input: {
    kind: "JOURNAL",
    reviewer_id: sessions.manager.user.id,
    reference: "DENIED-ONLY",
    title: "Must not save",
    processed_on: new Date().toISOString().slice(0, 10),
  },
});
assert.ok(foreignRegister.status >= 400);
assert.match(foreignRegister.data.message, /own journal/);
const tasks = await rest(sessions.manager, "pv_qc_tasks?select=id");
assert.equal(tasks.status, 200);
assert.ok(tasks.data.length >= 2);
const invalidReview = await rest(sessions.manager, "rpc/pv_qc_action", {
  p_action: "REVIEW",
  p_input: { task_id: tasks.data[0].id, checks: {}, outcome: "PASS", findings: "Must not save" },
});
assert.ok(invalidReview.status >= 400);
assert.match(invalidReview.data.message, /every required QC check/);
const deniedDirectWrite = await rest(sessions.manager, "pv_qc_entries", {
  organization_id: org,
  kind: "REPORT",
  reference: "DENIED-DIRECT",
  title: "Must not save",
  reviewer_id: sessions.field.user.id,
  processed_on: new Date().toISOString().slice(0, 10),
});
assert.ok([401, 403].includes(deniedDirectWrite.status));
console.log(
  "Live pharma access checks passed: all three staff logins, real QC REST reads, tenant isolation, anonymous denial, field-role restrictions, checklist validation and direct-write denial.",
);
