// Exercises deployed Sygen RPCs and RLS inside one rollback-only transaction.
const A = require("./sygen-audit-lib.cjs");
const { Client } = require("pg");
const assert = require("node:assert/strict");
(async () => {
  const state = await A.setup();
  const caResponse = await fetch(
    "https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt",
  );
  assert.ok(caResponse.ok, "Supabase database CA is available over HTTPS");
  const ca = await caResponse.text();
  assert.ok(ca.includes("BEGIN CERTIFICATE"));
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true, ca },
    connectionTimeoutMillis: 15000,
  });
  await db.connect();
  const actor = async (role) => {
    await db.query("reset role");
    const user = state.users[role];
    await db.query(
      "select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",
      [user.id, JSON.stringify({ sub: user.id, role: "authenticated", email: user.email })],
    );
    await db.query("set local role authenticated");
  };
  const act = async (action, input = {}) =>
    (
      await db.query("select public.pv_qc_action($1,$2::jsonb) result", [
        action,
        JSON.stringify(input),
      ])
    ).rows[0].result;
  const denied = async (fn, message) => {
    await db.query("savepoint expected_denial");
    let error;
    try {
      await fn();
    } catch (e) {
      error = e;
    }
    await db.query("rollback to savepoint expected_denial");
    assert.ok(error, "Action must be refused by the deployed database");
    if (message) assert.match(error.message, message);
  };
  try {
    await db.query("begin");
    await db.query("set local lock_timeout='5s'");
    await db.query("set local statement_timeout='30s'");
    if (process.argv.includes("--rehearse-scope-migration")) {
      await db.query(
        A.fs.readFileSync(
          A.path.resolve(
            __dirname,
            "../supabase/migrations/20261223225556_psur_case_scope_guard.sql",
          ),
          "utf8",
        ),
      );
    }
    if (
      (await db.query("select to_regprocedure('public.guard_psur_case_scope()') fn")).rows[0].fn
    ) {
      await A.step(
        "PSUR scope: database enforces manager review, reasons, tenant/product references and fresh evidence",
        async () => {
          await db.query("savepoint case_scope_rehearsal");
          const update = (ids, reason) =>
            db.query(
              "update public.pv_psur_drafts set data=data || jsonb_build_object('excludedCaseIds',$2::jsonb,'caseExclusionReason',$3::text) where id=$1 returning data",
              [state.records.draft, JSON.stringify(ids), reason],
            );
          await actor("coordinator");
          await denied(
            () => update([state.records.publicCase], "Synthetic audit disposition"),
            /Only a PV Manager/,
          );
          await actor("manager");
          await denied(() => update([state.records.publicCase], ""), /at least 10/);
          await denied(
            () => update(["foreign-or-absent-case"], "Synthetic audit disposition"),
            /product and organization/,
          );
          const updated = (await update([state.records.publicCase], "Synthetic audit disposition"))
            .rows[0].data;
          assert.deepEqual(updated.excludedCaseIds, [state.records.publicCase]);
          assert.equal(updated.facts, undefined);
          assert.equal(updated.evidenceSnapshot, undefined);
          await db.query("rollback to savepoint case_scope_rehearsal");
        },
      );
    }
    await A.step("database: actual field role cannot write the drug catalog", async () => {
      await actor("field");
      await denied(async () => {
        const result = await db.query(
          "update public.pv_products set data=jsonb_set(data,'{holder}','\"MUST NOT SAVE\"') where id=$1 returning id",
          [state.records.product],
        );
        if (!result.rowCount) throw Error("Write rejected by row-level security");
      });
    });
    await A.step(
      "QC: field associates cannot sample reports or register another person's work",
      async () => {
        await actor("field");
        await denied(() => act("SAMPLE_REPORTS"), /Coordinator access/);
        await denied(
          () =>
            act("REGISTER", {
              kind: "JOURNAL",
              reviewer_id: state.users.manager.id,
              reference: `${state.run}-DENIED`,
              title: "must not save",
              processed_on: "2026-12-23",
            }),
          /own journal/,
        );
      },
    );
    await A.step(
      "QC: routine sample meets 10% and requires an independent complete review",
      async () => {
        await actor("coordinator");
        for (let index = 0; index < 11; index++)
          await act("REGISTER", {
            kind: "REPORT",
            reviewer_id: state.users.coordinator.id,
            reference: `${state.run}-REPORT-${index}`,
            title: "Rollback-only synthetic report",
            processed_on: "2026-12-23",
          });
        const sample = await act("SAMPLE_REPORTS");
        assert.ok(sample.selected >= 2);
        const task = (
          await db.query(
            "select t.id from public.pv_qc_tasks t join public.pv_qc_entries e on e.id=t.entry_id where e.reference like $1 limit 1",
            [`${state.run}-REPORT-%`],
          )
        ).rows[0];
        assert.ok(task);
        const review = {
          task_id: task.id,
          outcome: "PASS",
          checks: { classification: true, comments: true, keywords: true, pv_terms: true },
          findings: "Rollback-only synthetic QC review",
        };
        await denied(() => act("REVIEW", review), /different reviewer/);
        await actor("manager");
        await denied(() => act("REVIEW", { ...review, checks: {} }), /every required QC check/);
        const saved = await act("REVIEW", review);
        assert.ok(saved.id);
        assert.equal((await act("SAMPLE_REPORTS")).selected, 0, "Sampling retry is idempotent");
      },
    );
    await A.step(
      "QC: periodic journal sampling selects a due issue and requires a full reread",
      async () => {
        await actor("coordinator");
        for (let index = 0; index < 2; index++)
          await act("REGISTER", {
            kind: "JOURNAL",
            reviewer_id: state.users.field.id,
            reference: `${state.run}-JOURNAL-${index}`,
            title: "Rollback-only whole journal issue",
            processed_on: "2026-08-01",
            threshold: 2,
          });
        const task = await act("SAMPLE_JOURNAL", { reviewer_id: state.users.field.id });
        assert.ok(task.id);
        await denied(
          () =>
            act("REVIEW", {
              task_id: task.id,
              outcome: "PASS",
              checks: { classification: true, keywords: true, pv_terms: true },
              findings: "Incomplete reread must fail",
            }),
          /every required QC check/,
        );
        assert.ok(
          (
            await act("REVIEW", {
              task_id: task.id,
              outcome: "PASS",
              checks: { all_articles: true, classification: true, keywords: true, pv_terms: true },
              findings: "Rollback-only full issue reread",
            })
          ).id,
        );
      },
    );
    await A.step(
      "documents: coordinator cannot apply fields; manager approval is source-linked and idempotent",
      async () => {
        await db.query("reset role");
        const proposal = (
          await db.query(
            "select id,proposed_value,source_quote,document_version_id from public.pv_product_document_field_proposals where product_id=$1 and target_key='catalog.packSize' and review_status='PENDING' order by id limit 1",
            [state.records.product],
          )
        ).rows[0];
        assert.ok(proposal?.source_quote && proposal.document_version_id);
        const before = (
          await db.query("select data->'packSize' value from public.pv_products where id=$1", [
            state.records.product,
          ])
        ).rows[0].value;
        const apply = () =>
          db.query(
            "select public.apply_product_document_proposal($1,'APPROVED',$2::jsonb,null,$3,null,null) result",
            [
              proposal.id,
              JSON.stringify(before ?? null),
              `${state.run}: rollback-only source accuracy audit`,
            ],
          );
        await actor("coordinator");
        await denied(apply, /Only a PV Manager/);
        await actor("manager");
        assert.equal((await apply()).rows[0].result.status, "APPLIED");
        assert.deepEqual(
          (
            await db.query("select data->'packSize' value from public.pv_products where id=$1", [
              state.records.product,
            ])
          ).rows[0].value,
          proposal.proposed_value,
        );
        assert.equal((await apply()).rows[0].result.status, "ALREADY_APPLIED");
      },
    );
    await A.step(
      "tenant isolation: another organization's profile cannot read Sygen test records",
      async () => {
        await db.query("reset role");
        const other = (
          await db.query(
            "select id from public.profiles where organization_id<>$1 and role='FIELD_ASSOCIATE' limit 1",
            [A.ORG],
          )
        ).rows[0];
        assert.ok(other);
        await db.query(
          "select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",
          [other.id, JSON.stringify({ sub: other.id, role: "authenticated" })],
        );
        await db.query("set local role authenticated");
        assert.equal(
          (await db.query("select id from public.pv_cases where organization_id=$1", [A.ORG]))
            .rowCount,
          0,
        );
        assert.equal(
          (
            await db.query("select id from public.pv_product_documents where organization_id=$1", [
              A.ORG,
            ])
          ).rowCount,
          0,
        );
      },
    );
    await db.query("rollback");
    A.report(state, "deployed-database", { committedTestWrites: false });
  } finally {
    await db.query("rollback").catch(() => {});
    await db.end();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
