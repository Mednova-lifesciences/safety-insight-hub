// Local browser contract check with synthetic Supabase responses.
// Run the real SQL/permission checks separately with check-quality-control-db.mjs.
const { chromium } = require("playwright");
const fs = require("node:fs");
const assert = require("node:assert/strict");
// Start Vite with a synthetic public Supabase URL/key and no API URL.
// This test never loads real service keys or connects to a real database.
const org = "00000000-0000-0000-0000-000000000010";
const original = "00000000-0000-0000-0000-000000000001";
const reviewer = "00000000-0000-0000-0000-000000000002";
const today = new Date().toISOString().slice(0, 10);
const entries = Array.from({ length: 11 }, (_, i) => ({
  id: `report-${i}`,
  kind: "REPORT",
  reference: `SYNTHETIC report ${i}`,
  title: "Synthetic client safety report",
  reviewer_id: original,
  processed_on: today,
  threshold: 10,
  created_at: new Date().toISOString(),
}));
for (let i = 0; i < 2; i++)
  entries.push({
    id: `journal-${i}`,
    kind: "JOURNAL",
    reference: `SYNTHETIC journal issue ${i}`,
    title: "Synthetic whole journal issue",
    reviewer_id: original,
    processed_on: today,
    threshold: 2,
    created_at: new Date().toISOString(),
  });
const staff = [
  { id: original, full_name: "Original reviewer", role: "FIELD_ASSOCIATE" },
  { id: reviewer, full_name: "Independent reviewer", role: "PV_COORDINATOR" },
];
const tasks = [],
  reviews = [],
  errors = [];
(async () => {
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(
      ({ org, reviewer, supabaseUrl }) => {
        const user = {
          id: reviewer,
          name: "Independent reviewer",
          email: "synthetic@example.test",
          initials: "IR",
          role: "PV_COORDINATOR",
          organisation: "Synthetic QC test",
          organizationId: org,
          organizationSlug: "synthetic-qc",
        };
        localStorage.setItem("mednova.pv.session", JSON.stringify(user));
        localStorage.setItem("mednova.pv.sessionConfirmedAt", String(Date.now()));
        const token = `e30.${btoa(JSON.stringify({ sub: reviewer, exp: Math.floor(Date.now() / 1000) + 3600 }))}.test`;
        localStorage.setItem("auth_token", token);
        localStorage.setItem(
          `sb-${new URL(supabaseUrl).hostname.split(".")[0]}-auth-token`,
          JSON.stringify({
            access_token: token,
            refresh_token: "synthetic",
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            expires_in: 3600,
            token_type: "bearer",
            user: {
              id: reviewer,
              email: "synthetic@example.test",
              aud: "authenticated",
              role: "authenticated",
              app_metadata: {},
              user_metadata: {},
            },
          }),
        );
      },
      { org, reviewer, supabaseUrl: "https://qc-test.invalid" },
    );
    await context.route("**/rest/v1/**", async (route) => {
      const url = new URL(route.request().url());
      const table = url.pathname.split("/").pop();
      let body = [];
      if (table === "pv_qc_action") {
        const { p_action, p_input } = route.request().postDataJSON();
        if (p_action === "SAMPLE_REPORTS")
          for (let i = 0; i < 2; i++)
            tasks.push({
              id: `t-report-${i}`,
              entry_id: `report-${i}`,
              trigger_reason: "Routine: at least 10% of registered client reports",
              created_at: new Date().toISOString(),
            });
        if (p_action === "SAMPLE_JOURNAL")
          tasks.push({
            id: "t-journal",
            entry_id: "journal-0",
            trigger_reason: "Periodic: reviewer workload threshold (2)",
            created_at: new Date().toISOString(),
          });
        if (p_action === "REVIEW")
          reviews.push({
            id: `r-${reviews.length}`,
            reviewer_id: reviewer,
            created_at: new Date().toISOString(),
            ...p_input,
          });
        if (p_action === "REGISTER")
          entries.push({
            id: `new-${entries.length}`,
            created_at: new Date().toISOString(),
            ...p_input,
          });
        body = { id: "synthetic-result" };
      } else if (table === "pv_qc_entries") body = entries;
      else if (table === "pv_qc_tasks") body = tasks;
      else if (table === "pv_qc_reviews") body = reviews;
      else if (table === "profiles") body = staff;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(process.env.BASE_URL || "http://127.0.0.1:5174/quality-control", {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await page
      .getByRole("heading", { name: "Quality control", exact: true })
      .waitFor({ timeout: 60000 });
    await page.getByText("QC coverage below target", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Select random report sample" }).click();
    const reportCard = page
      .getByRole("article")
      .filter({ has: page.getByRole("heading", { name: "SYNTHETIC report 0", exact: true }) });
    await reportCard.waitFor();
    for (const checkbox of await reportCard.getByRole("checkbox").all()) await checkbox.check();
    await reportCard
      .getByLabel("Findings and required corrections")
      .fill("Synthetic review: classification and terminology checked against source.");
    await reportCard.getByRole("button", { name: "Record QC review" }).click();
    await reportCard.getByText("QC passed", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Randomly select issue for re-read" }).click();
    await page.getByText("Re-read pending", { exact: true }).waitFor();
    assert.equal(tasks.length, 3);
    assert.equal(reviews.length, 1);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export register" }).click();
    assert.equal((await download).suggestedFilename(), "mednova-quality-control.csv");
    fs.mkdirSync("artifacts/quality-control", { recursive: true });
    await page.screenshot({ path: "artifacts/quality-control/desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: "artifacts/quality-control/mobile.png", fullPage: true });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      "mobile has no horizontal overflow",
    );
    assert.deepEqual(errors, []);
    console.log(
      "QC browser contract passed: sample selection, checklist submission, persisted response display, periodic queue, CSV download and mobile layout (synthetic API responses).",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
