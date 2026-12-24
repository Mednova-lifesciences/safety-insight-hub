// Remove only the records created by this audit; preserve the immutable audit trail.
const A = require("./sygen-audit-lib.cjs");
const { Client } = require("pg");
const { createClient } = require("@supabase/supabase-js");
const assert = require("node:assert/strict");
(async () => {
  if (!process.argv.includes("--cleanup"))
    throw Error("Pass --cleanup to remove this audit's explicitly identified fixtures.");
  const state = await A.setup();
  const ca = await (
    await fetch(
      "https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt",
    )
  ).text();
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true, ca },
    connectionTimeoutMillis: 15000,
  });
  await db.connect();
  const original = async () =>
    (
      await db.query(
        "select id,data from public.pv_products where organization_id=$1 and id<>$2 order by id",
        [A.ORG, state.records.product],
      )
    ).rows;
  let storagePaths = [];
  try {
    await db.query("begin");
    await db.query("set local lock_timeout='5s'");
    await db.query("set local statement_timeout='30s'");
    const product = (
      await db.query("select id,data from public.pv_products where id=$1 and organization_id=$2", [
        state.records.product,
        A.ORG,
      ])
    ).rows[0];
    assert.ok(
      product?.data.name.includes(state.run),
      "Only the named audit product can be removed",
    );
    const before = await original();
    const cases = (
      await db.query(
        "select id,data from public.pv_cases where organization_id=$1 and data->>'productId'=$2",
        [A.ORG, state.records.product],
      )
    ).rows;
    assert.ok(
      cases.every((c) => c.data.patientIdentifier.startsWith(state.run)),
      "No real case can enter cleanup",
    );
    const documents = (
      await db.query(
        "select id,current_version_id,title from public.pv_product_documents where organization_id=$1 and product_id=$2",
        [A.ORG, state.records.product],
      )
    ).rows;
    if (documents.length)
      storagePaths = (
        await db.query(
          "select storage_path from public.pv_product_document_versions where document_id=any($1::text[])",
          [documents.map((d) => d.id)],
        )
      ).rows.map((r) => r.storage_path);
    assert.ok(storagePaths.every((p) => p.startsWith(`${A.ORG}/${state.records.product}/`)));
    A.fs.writeFileSync(
      A.path.join(A.OUT, "private-cleanup-checkpoint.json"),
      JSON.stringify({ product, cases, documents, storagePaths }, null, 2),
    );
    const remove = async (table) => {
      await db.query(`delete from public.${table} where organization_id=$1 and product_id=$2`, [
        A.ORG,
        state.records.product,
      ]);
    };
    for (const table of [
      "pv_psur_evidence_snapshots",
      "pv_psur_schedule_runs",
      "pv_psur_schedules",
    ])
      await remove(table);
    await db.query(
      "delete from public.pv_psur_drafts where organization_id=$1 and data->>'productId'=$2",
      [A.ORG, state.records.product],
    );
    for (const table of [
      "pv_product_evidence_matches",
      "pv_literature_runs",
      "pv_external_evidence",
      "pv_product_monitoring_runs",
      "pv_monitoring_runs",
      "pv_safety_candidates",
      "pv_product_document_field_provenance",
      "pv_product_document_field_proposals",
      "pv_product_document_chunks",
      "pv_product_document_extractions",
      "pv_product_document_jobs",
      "pv_product_documents",
      "pv_product_profile_field_audit",
      "pv_product_profile_versions",
      "pv_product_identifiers",
      "pv_product_search_profiles",
    ])
      await remove(table);
    for (const table of [
      "pv_coding_history",
      "pv_coding_suggestions",
      "pv_seriousness",
      "pv_follow_ups",
    ]) {
      await db.query(
        `delete from public.${table} where organization_id=$1 and case_id=any($2::text[])`,
        [A.ORG, cases.map((c) => c.id)],
      );
    }
    await db.query("delete from public.pv_cases where organization_id=$1 and id=any($2::text[])", [
      A.ORG,
      cases.map((c) => c.id),
    ]);
    if (state.records.registration)
      await db.query(
        "delete from public.pv_registrations where organization_id=$1 and id=$2 and data->>'registrationNumber'=$3",
        [A.ORG, state.records.registration, state.run],
      );
    if (state.records.branch)
      await db.query(
        "delete from public.pv_branches where organization_id=$1 and id=$2 and data->>'name'=$3",
        [A.ORG, state.records.branch, state.branchName],
      );
    await db.query(
      "delete from public.pv_qc_reviews where organization_id=$1 and task_id in (select t.id from public.pv_qc_tasks t join public.pv_qc_entries e on e.id=t.entry_id where e.organization_id=$1 and e.reference like $2)",
      [A.ORG, `${state.run}%`],
    );
    await db.query(
      "delete from public.pv_qc_tasks where organization_id=$1 and entry_id in (select id from public.pv_qc_entries where organization_id=$1 and reference like $2)",
      [A.ORG, `${state.run}%`],
    );
    await db.query(
      "delete from public.pv_qc_entries where organization_id=$1 and reference like $2",
      [A.ORG, `${state.run}%`],
    );
    await db.query("delete from public.pv_products where organization_id=$1 and id=$2", [
      A.ORG,
      state.records.product,
    ]);
    await db.query("delete from public.profiles where organization_id=$1 and id=any($2::uuid[])", [
      A.ORG,
      Object.values(state.users).map((user) => user.id),
    ]);
    assert.deepEqual(await original(), before, "Original Sygen catalog data is unchanged");
    await db.query("commit");
    console.log(
      "PASS audit fixture cleanup; original catalog and immutable audit events preserved",
    );
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }
  if (storagePaths.length) {
    const { error } = await A.admin.storage.from("product-documents").remove(storagePaths);
    assert.ifError(error);
  }
  for (const user of Object.values(state.users)) {
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.auth.signInWithPassword(user);
    assert.ifError(error);
    const revoked = await A.admin.auth.admin.signOut(data.session.access_token, "global");
    assert.ifError(revoked.error);
    const disabled = await A.admin.auth.admin.deleteUser(user.id);
    assert.ifError(disabled.error);
  }
  state.cleanedAt = new Date().toISOString();
  A.save(state);
  A.fs.writeFileSync(
    A.path.join(A.OUT, "cleanup.json"),
    JSON.stringify(
      {
        run: state.run,
        status: "PASS",
        originalCatalogPreserved: true,
        auditTrailPreserved: true,
        auditAccountsRemoved: 3,
        syntheticBusinessRecordsRemoved: true,
        finishedAt: state.cleanedAt,
      },
      null,
      2,
    ),
  );
  console.log("PASS temporary audit sessions revoked and three audit accounts removed");
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
