import pg from "../e2e/node_modules/pg/lib/index.js";
import { readFileSync } from "node:fs";
const db = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});
try {
  await db.connect();
  await db.query("begin");
  await db.query("set local lock_timeout='5s'");
  const {
    rows: [state],
  } = await db.query(
    "select to_regclass('public.pv_qc_entries') as entries,to_regclass('public.pv_qc_tasks') as tasks,to_regclass('public.pv_qc_reviews') as reviews,to_regprocedure('public.pv_qc_action(text,jsonb)') as action",
  );
  if (Object.values(state).some(Boolean)) {
    if (!Object.values(state).every(Boolean))
      throw new Error("Partial QC schema found; inspect before applying.");
    console.log("QC migration is already installed.");
  } else {
    const sql = readFileSync(
      new URL("../supabase/migrations/20261214000100_staff_quality_control.sql", import.meta.url),
      "utf8",
    );
    await db.query(sql);
    const {
      rows: [history],
    } = await db.query("select to_regclass('supabase_migrations.schema_migrations') as table_name");
    if (history.table_name)
      await db.query(
        "insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3) on conflict(version) do nothing",
        ["20261214000100", "staff_quality_control", [sql]],
      );
    await db.query("notify pgrst, 'reload schema'");
    console.log("Staff QC schema and migration history installed.");
  }
  await db.query("commit");
} catch (e) {
  await db.query("rollback").catch(() => {});
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
