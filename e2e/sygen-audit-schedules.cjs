const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const assert = require("node:assert/strict");
const { Client } = require("pg");

// Replays saved Sygen extraction evidence inside a rollback-only transaction.
async function main() {
  process.loadEnvFile(resolve(__dirname, "../.env"));
  const caResponse = await fetch(
    "https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt",
  );
  assert.ok(caResponse.ok);
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true, ca: await caResponse.text() },
    connectionTimeoutMillis: 15000,
  });
  await db.connect();
  const org = "c62ea8ca-8580-4795-913a-42d220272433";
  const ngc = "drug-sygen-17";
  const daga = "drug-sygen-19";
  const query = (sql, ...params) => db.query(sql, params);
  const schedule = async (product) => (await query(
    "select * from public.pv_psur_schedules where organization_id=$1 and product_id=$2", org, product,
  )).rows[0];
  const run = async (product) => {
    await query("set local role service_role");
    const { rows } = await query(
      "select public.schedule_from_product_documents($1,$2) as status", org, product,
    );
    await query("reset role");
    return rows[0].status;
  };

  try {
    await query("begin");
    await query("set local lock_timeout='5s'");
    await query("set local statement_timeout='30s'");
    assert.equal((await query("select name from public.organizations where id=$1", org)).rows[0].name,
      "SYGEN Pharmaceuticals Limited");
    if (!process.argv.includes("--deployed")) {
      for (const [procedure, migration] of [
        ["public.schedule_from_product_documents(uuid,text)", "20261224090237_automate_document_psur_schedule.sql"],
        ["public.create_due_psur_draft(uuid)", "20261224090952_atomic_scheduled_psur_drafts.sql"],
        ["public.claim_scheduled_pv_work(uuid)", "20261224181633_scheduled_pv_processing.sql"],
      ]) {
        if (!(await query("select to_regprocedure($1) as installed", procedure)).rows[0].installed) {
          await query(readFileSync(resolve(__dirname, "../supabase/migrations", migration), "utf8"));
        }
      }
    }
    for (const role of ["anon", "authenticated"]) {
      assert.equal((await query(
        "select has_function_privilege($1,'public.schedule_from_product_documents(uuid,text)','execute') as allowed",
        role,
      )).rows[0].allowed, false);
    }
    const original = await schedule(ngc);
    assert.ok(original);
    assert.equal(await run(ngc), "EXISTING");
    assert.deepEqual(await schedule(ngc), original);
    assert.equal(await run(daga), "NEEDS_EVIDENCE");
    assert.equal(await schedule(daga), undefined);

    await query("savepoint replay_initial");
    await query("delete from public.pv_psur_schedules where organization_id=$1 and product_id=$2", org, ngc);
    await query("update public.pv_products set data=data - 'psur' where organization_id=$1 and id=$2", org, ngc);
    await query(
      "update public.pv_product_document_field_proposals set review_status='PENDING' where organization_id=$1 and product_id=$2 and target_key like 'psur.%' and document_id in (select id from pv_product_documents where category='PREVIOUS_PSUR')",
      org, ngc,
    );
    const job = (await query(
      "select j.id from public.pv_product_document_jobs j join public.pv_product_documents d on d.id=j.document_id and d.current_version_id=j.document_version_id where j.organization_id=$1 and j.product_id=$2 and d.category='PREVIOUS_PSUR' and j.job_type='EXTRACT_CHUNK_EMBED' limit 1",
      org, ngc,
    )).rows[0];
    assert.ok(job);
    const completeJob = async () => {
      await query("set local role service_role");
      await query("update public.pv_product_document_jobs set status='RUNNING' where id=$1", job.id);
      const { rows } = await query(
        "update public.pv_product_document_jobs set status='COMPLETED' where id=$1 returning data", job.id,
      );
      await query("reset role");
      return rows[0].data.psur_schedule_status;
    };
    assert.equal(await completeJob(), "CREATED");
    const initial = await schedule(ngc);
    assert.equal(initial.reporting_interval_months, 60);
    assert.equal(initial.configuration_snapshot.manualPeriod.startDate, "2019-01-31");
    assert.equal(initial.configuration_snapshot.manualPeriod.dlp, "2024-01-30");
    assert.equal(initial.configuration_snapshot.lastDlp, undefined);
    assert.equal(await completeJob(), "EXISTING");
    assert.deepEqual(await schedule(ngc), initial);
    const dueDraft = async () => (await query(
      "select public.create_due_psur_draft($1) result", org,
    )).rows[0].result;
    // Simulate an older run that stopped after recording its job.
    await query(
      "insert into public.pv_psur_schedule_runs(id,organization_id,schedule_id,product_id,reporting_period_start,data_lock_point,submission_deadline) select 'psur-audit-queued',organization_id,id,product_id,reporting_period_start,data_lock_point,submission_deadline from public.pv_psur_schedules where id=$1 on conflict (organization_id,schedule_id,reporting_period_start,data_lock_point) do update set status='QUEUED'",
      initial.id,
    );
    assert.equal((await dueDraft()).status, "SKIPPED", "Reuse the existing Sygen draft");
    assert.equal((await dueDraft()).status, "NO_DUE_SCHEDULE");
    await query("update public.pv_psur_schedules set reporting_period_start='2023-01-30' where id=$1", initial.id);
    const created = await dueDraft();
    assert.equal(created.status, "DRAFT_CREATED");
    const draft = (await query("select data from public.pv_psur_drafts where id=$1", created.draft_id)).rows[0].data;
    assert.equal(draft.productId, ngc);
    assert.equal(draft.periodStart, "2023-01-30");
    assert.equal(draft.evidenceSnapshot, undefined);
    assert.equal((await dueDraft()).status, "NO_DUE_SCHEDULE");

    await query("rollback to replay_initial");
    await query("delete from public.pv_psur_schedules where organization_id=$1 and product_id=$2", org, ngc);
    await query("update public.pv_products set data=data - 'psur' where organization_id=$1 and id=$2", org, ngc);
    const source = (await query(
      "select e.* from public.pv_product_document_extractions e join public.pv_product_documents d on d.current_version_id=e.document_version_id where e.organization_id=$1 and e.product_id=$2 and d.category='PREVIOUS_PSUR'",
      org, ngc,
    )).rows[0];
    await query("delete from public.pv_product_document_field_proposals where extraction_id=$1 and target_key like 'psur.%'", source.id);
    const interval = "PSURs must be submitted every 12 months.";
    const anchor = "The submitted PSUR had a data lock point of 2026-01-31.";
    const ibd = "International Birth Date: NIL.";
    await query("update public.pv_product_document_extractions set extracted_text=extracted_text || $2 where id=$1", source.id, "\n" + interval + "\n" + anchor + "\n" + ibd);
    const addProposal = (key, value, quote) => query(
      "insert into public.pv_product_document_field_proposals(id,organization_id,product_id,extraction_id,document_id,document_version_id,target_key,source_field,proposed_value,source_quote) values(gen_random_uuid()::text,$1,$2,$3,$4,$5,$6,$6,$7::jsonb,$8)",
      org, ngc, source.id, source.document_id, source.document_version_id, key, JSON.stringify(value), quote,
    );
    await addProposal("psur.intervalMonths", 12, interval);
    await addProposal("psur.lastDlp", "2026-01-30", anchor + "\n2026-01-31");
    await addProposal("psur.ibdUnavailableReason", ibd, ibd);
    assert.equal(await run(ngc), "NEEDS_EVIDENCE");
    await query("update public.pv_product_document_field_proposals set proposed_value='\"2026-01-31\"' where extraction_id=$1 and target_key='psur.lastDlp'", source.id);
    await query("update public.pv_product_document_extractions set conflicts='[{}]' where id=$1", source.id);
    assert.equal(await run(ngc), "NEEDS_EVIDENCE");
    await query("update public.pv_product_document_extractions set conflicts='[]' where id=$1", source.id);
    assert.equal(await completeJob(), "CREATED");
    const recurring = await schedule(ngc);
    assert.equal(recurring.reporting_interval_months, 12);
    assert.equal(recurring.configuration_snapshot.lastDlp, "2026-01-31");
    assert.equal(recurring.configuration_snapshot.ibdUnavailableReason, ibd);
    assert.equal((await query(
      "select data_lock_point::text dlp, submission_deadline::text deadline from public.pv_psur_schedules where organization_id=$1 and product_id=$2", org, ngc,
    )).rows[0].dlp, "2027-01-31");
    await query(
      "update public.pv_products set data=jsonb_set(data,'{psur}', (data->'psur') || jsonb_build_object('lastDlp','2027-01-31','lastSubmittedOn','2027-02-01')) where organization_id=$1 and id=$2",
      org, ngc,
    );
    assert.equal((await schedule(ngc)).configuration_snapshot.lastDlp, "2027-01-31");
    assert.equal((await query(
      "select data_lock_point::text dlp from public.pv_psur_schedules where organization_id=$1 and product_id=$2", org, ngc,
    )).rows[0].dlp, "2028-01-31");

    await query("update public.pv_product_document_jobs set status='RUNNING', attempt_count=1, started_at=now()-interval '31 minutes' where id=$1", job.id);
    const ticket = async (kind) => (await query(
      "insert into pv_worker.tickets(organization_id,kind) values ($1,$2) returning id", org, kind,
    )).rows[0].id;
    const claim = async (id) => (await query(
      "select public.claim_scheduled_pv_work($1) as work", id,
    )).rows[0].work;
    const documentTicket = await ticket("DOCUMENT");
    const document = await claim(documentTicket);
    assert.equal(document.job.id, job.id);
    assert.equal(document.job.attempt_count, 2);
    assert.equal(await claim(documentTicket), null, "A ticket can authorize one job only");

    const week = "(date_trunc('week',now() at time zone 'Africa/Lagos')::date)";
    await query("update pv_worker.literature_runs set available_at='infinity' where organization_id=$1 and product_id<>$2", org, ngc);
    await query(`insert into pv_worker.literature_runs(organization_id,product_id,week_start)
      values ($1,$2,${week}) on conflict (organization_id,product_id,week_start)
      do update set attempts=0,status='QUEUED',available_at=now(),lease_id=null`, org, ngc);
    const literature = await claim(await ticket("LITERATURE"));
    assert.equal(literature.job.product_id, ngc);
    const completed = await query(
      "select public.finish_scheduled_literature($1,$2,true) as saved",
      literature.job.lease_id, JSON.stringify({
        productName: "Sygen rehearsal", response: { evidence: [] }, scheduled: true,
      }),
    );
    assert.equal(completed.rows[0].saved, true);
    const state = await query(
      `select status from pv_worker.literature_runs where organization_id=$1 and product_id=$2 and week_start=${week}`, org, ngc,
    );
    assert.equal(state.rows[0].status, "COMPLETED");
    const allowed = await query(
      "select has_function_privilege('authenticated','public.claim_scheduled_pv_work(uuid)','execute') as allowed",
    );
    assert.equal(allowed.rows[0].allowed, false);
    console.log("Sygen schedule checks passed. Initial and recurring schedules, expiry-only source, conflicts, source dates, reruns, worker permissions, due draft recovery and submission rollover.");
  } finally {
    await query("rollback");
    await db.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
