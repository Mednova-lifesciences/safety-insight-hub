// Real deployed-browser checks. Only the dedicated synthetic pharma tenant is used.
const L = require("./lib.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const steps = [];
let current;
async function step(name, fn) {
  if (process.env.STEP_FILTER && !new RegExp(process.env.STEP_FILTER, "i").test(name)) return;
  console.log(`▶ ${name}`);
  try {
    await L.timed(name, fn);
    steps.push({ name, ok: true });
  } catch (e) {
    steps.push({ name, ok: false, error: e.message.split("\n")[0] });
    console.log(`FAILED ${name}: ${e.message.split("\n")[0]}`);
    if (current) await L.shot(current, `failure-${steps.length}`).catch(() => {});
  }
}
async function open(page, path) {
  await L.openPage(page, path);
  await page.locator("main h1").first().waitFor();
  await page.locator("main .animate-spin").first().waitFor({ state: "hidden", timeout: 90000 });
  const body = await page.locator("body").innerText();
  assert.doesNotMatch(
    body,
    /Unable to load this information|Something went wrong|This page didn't load|Backend result|Backend connected|Backend not connected|Access restricted/,
  );
}
async function login(browser, role) {
  const page = await L.newPage(browser, `pharma-${role}`);
  current = page;
  await page.goto(
    `${L.BASE_URL}/auth?role=${role === "manager" ? "PV_MANAGER" : role === "field" ? "FIELD_ASSOCIATE" : "PV_COORDINATOR"}`,
    { waitUntil: "domcontentloaded" },
  );
  await page.locator('input[type="email"]').fill(`${role}@pharma-demo.safetyinsighthub.com`);
  await page.locator('input[type="password"]').fill(process.env.PHARMA_DEMO_PASSWORD || "demo123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/dashboard", { timeout: 90000 });
  await page.getByText("Demo workspace · synthetic records", { exact: true }).waitFor();
  return page;
}
(async () => {
  const browser = await L.launch();
  try {
    await step("home opens staff sign-in with coordinator prefilled", async () => {
      const p = await L.newPage(browser, "staff-entry");
      current = p;
      await p.goto(L.BASE_URL, { waitUntil: "domcontentloaded" });
      await p.waitForURL("**/auth");
      await p.locator('input[type="email"]').waitFor();
      assert.equal(
        await p.locator('input[type="email"]').inputValue(),
        "coordinator@pharma-demo.safetyinsighthub.com",
      );
      assert.doesNotMatch(
        await p.locator("body").innerText(),
        /Backend connected|pending-integration/,
      );
      await L.shot(p, "staff-sign-in");
    });
    const coordinator = await login(browser, "coordinator");
    current = coordinator;
    await step("coordinator demo guide and every visible navigation destination", async () => {
      await coordinator.getByRole("region", { name: "Presentation walkthrough" }).waitFor();
      const routes = await coordinator
        .locator("aside nav a")
        .evaluateAll((nodes) => nodes.map((a) => a.getAttribute("href")));
      assert.ok(routes.includes("/quality-control"));
      for (const path of [...new Set(routes)]) await open(coordinator, path);
    });
    await step("routine QC review saves and survives reload", async () => {
      await open(coordinator, "/quality-control");
      const card = coordinator
        .getByRole("article")
        .filter({ has: coordinator.getByRole("button", { name: "Record QC review" }) })
        .first();
      await card.waitFor();
      for (const box of await card.getByRole("checkbox").all()) await box.check();
      await card
        .getByLabel("Findings and required corrections")
        .fill(
          "Synthetic presentation rehearsal: checked source classification, comments, keywords and PV term attributes.",
        );
      await L.expectNewToast(coordinator, /QC review recorded/, () =>
        card.getByRole("button", { name: "Record QC review" }).click(),
      );
      await coordinator.reload({ waitUntil: "domcontentloaded" });
      await coordinator
        .getByText(
          "Synthetic presentation rehearsal: checked source classification, comments, keywords and PV term attributes.",
          { exact: true },
        )
        .first()
        .waitFor();
      await L.shot(coordinator, "qc-review-history");
    });
    await step("periodic QC randomly selects a whole journal issue", async () => {
      await open(coordinator, "/quality-control");
      const pending = coordinator.getByText("Re-read pending", { exact: true }).first();
      if (!(await pending.count())) {
        let sample = coordinator
          .getByRole("button", { name: "Randomly select issue for re-read" })
          .first();
        if (!(await sample.isEnabled())) {
          const processedOn = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000)
            .toISOString()
            .slice(0, 10);
          for (let issue = 1; issue <= 2; issue++) {
            await coordinator
              .getByLabel("Journal, volume and issue reference")
              .fill(`DEMO-QC-${Date.now()}-${issue}`);
            await coordinator
              .getByLabel("Issue title or source location")
              .fill(`Synthetic journal issue ${issue} for periodic QC rehearsal`);
            await coordinator
              .getByLabel("Original reviewer / preparer")
              .selectOption({ label: "Demo Field Associate" });
            await coordinator.getByLabel("Original review date").fill(processedOn);
            await coordinator.getByLabel("Reviewer risk-profile threshold").selectOption("2");
            await L.expectNewToast(coordinator, /Source registered/, () =>
              coordinator.getByRole("button", { name: "Register journal issue" }).click(),
            );
          }
          await open(coordinator, "/quality-control");
          sample = coordinator
            .getByRole("button", { name: "Randomly select issue for re-read" })
            .first();
        }
        assert.equal(await sample.isEnabled(), true, "a due synthetic journal issue is selectable");
        await sample.click();
      }
      await pending.waitFor();
      await coordinator
        .getByLabel(
          "Whole journal issue re-read; all articles checked for missed safety information",
        )
        .waitFor();
    });
    await step("QC register downloads as a nonempty CSV", async () => {
      await open(coordinator, "/quality-control");
      const file = await L.download(
        coordinator,
        () => coordinator.getByRole("button", { name: "Export register" }).click(),
        "pharma-qc.csv",
      );
      assert.match(fs.readFileSync(file, "utf8"), /DEMO-REPORT/);
    });
    await step("literature screening, AI reading and signal creation", async () => {
      await open(coordinator, "/literature");
      await coordinator.getByRole("button", { name: "Run screening now" }).click();
      const article = coordinator.locator("details").first();
      await article.locator("summary").click();
      await article.getByRole("button", { name: "Analyze with AI" }).click();
      await article
        .getByRole("button", { name: "AI analysis applied" })
        .waitFor({ timeout: 120000 });
      await L.expectNewToast(coordinator, /Signal .* created/, () =>
        article.getByRole("button", { name: "Create signal", exact: true }).click(),
      );
      await L.download(
        coordinator,
        () => coordinator.getByRole("button", { name: "Export CSV", exact: true }).click(),
        "pharma-literature.csv",
      );
      await L.shot(coordinator, "literature-analysis");
    });
    await step("MedDRA dictionary coding records an accepted reaction term", async () => {
      await open(coordinator, "/cases/PHARMA-DEMO-003");
      await coordinator.getByRole("tab", { name: "Coding", exact: true }).click();
      const generate = coordinator.getByRole("button", {
        name: "Generate coding candidates",
        exact: true,
      });
      await generate
        .or(coordinator.getByRole("button", { name: /Choose another term for Nausea/i }))
        .first()
        .waitFor();
      if (await generate.isVisible())
        await L.expectNewToast(coordinator, /candidate/i, () => generate.click());
      await coordinator
        .getByRole("button", { name: /Choose another term for Nausea/i })
        .first()
        .click();
      await coordinator.getByRole("button", { name: "Search", exact: true }).click();
      const choice = coordinator
        .getByRole("button", { name: "Use this term instead", exact: true })
        .first();
      await choice.waitFor();
      await L.expectNewToast(coordinator, /accepted|coded|chosen/i, () => choice.click());
      await coordinator.reload({ waitUntil: "domcontentloaded" });
      await coordinator.getByRole("tab", { name: "Coding", exact: true }).click();
      await coordinator
        .getByText(/Accepted|accepted/)
        .first()
        .waitFor();
      await L.shot(coordinator, "pharma-meddra-coding");
    });
    await step("inbound conversation converts into an auditable case", async () => {
      await open(coordinator, "/intake/pharma-demo-intake");
      await coordinator.getByRole("button", { name: "Create ICSR", exact: true }).click();
      await coordinator.waitForURL(/\/cases\//, { timeout: 90000 });
      await coordinator.getByText("Synthetic Reporter", { exact: false }).first().waitFor();
    });
    await step("guided WhatsApp simulation creates a saved ICSR", async () => {
      await open(coordinator, "/whatsapp-intake");
      await coordinator.getByRole("button", { name: "Request missing info", exact: true }).click();
      await coordinator
        .getByRole("button", { name: "Request consent confirmation", exact: true })
        .click();
      await coordinator.getByRole("button", { name: "Classify non-serious", exact: true }).click();
      await coordinator
        .getByRole("button", { name: "Confirm minimum information", exact: true })
        .click();
      await coordinator
        .getByRole("button", { name: "Create minimum-information ICSR", exact: true })
        .click();
      await coordinator.waitForURL(/\/cases\//, { timeout: 90000 });
      await coordinator.getByRole("heading").first().waitFor();
    });
    await step("mobile navigation exposes the QC workspace", async () => {
      await coordinator.setViewportSize({ width: 390, height: 844 });
      await coordinator.getByRole("button", { name: "Open navigation" }).click();
      await coordinator.getByRole("menuitem", { name: "Quality control", exact: true }).click();
      await coordinator.getByRole("heading", { name: "Quality control", exact: true }).waitFor();
      assert.equal(
        await coordinator.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );
      await L.shot(coordinator, "mobile-quality-control");
      await coordinator.setViewportSize({ width: 1440, height: 900 });
    });
    const manager = await login(browser, "manager");
    current = manager;
    await step("manager guide and every visible navigation destination", async () => {
      await manager.getByRole("region", { name: "Presentation walkthrough" }).waitFor();
      const routes = await manager
        .locator("aside nav a")
        .evaluateAll((nodes) => nodes.map((a) => a.getAttribute("href")));
      for (const path of [...new Set(routes)]) await open(manager, path);
    });
    await step("branch reporting QR opens with the correct public link", async () => {
      await open(manager, "/branches");
      await manager
        .getByRole("button", { name: "QR code for Demo Lagos Centre", exact: true })
        .click();
      await manager
        .getByRole("dialog")
        .getByText(/reporting QR code/)
        .waitFor();
      await manager
        .getByRole("dialog")
        .getByText(/\/r\/pharma-demo/)
        .waitFor();
      await L.shot(manager, "pharma-branch-qr");
      await manager.keyboard.press("Escape");
    });
    await step("manager signal detection executes on the synthetic cases", async () => {
      await open(manager, "/signals");
      await L.expectNewToast(manager, /Scanned \d+ case/, () =>
        manager.getByRole("button", { name: "Rerun signal detection" }).click(),
      );
    });
    await step("case line-list and monthly Word report download", async () => {
      await open(manager, "/cases");
      await L.download(
        manager,
        () => manager.getByRole("button", { name: "Download line-list CSV" }).click(),
        "pharma-cases.csv",
      );
      await open(manager, "/reports");
      await L.download(
        manager,
        () => manager.getByRole("button", { name: /Download monthly report \(Word\)/ }).click(),
        "pharma-monthly.docx",
      );
    });
    await step("product PSUR draft refresh and Word export", async () => {
      await open(manager, "/psur-calendar");
      const start = manager.getByRole("button", { name: "Start PSUR draft", exact: true }).first();
      const existing = manager.getByRole("link", { name: "Open draft", exact: true }).first();
      await start.or(existing).first().waitFor({ timeout: 90000 });
      if (await start.isVisible()) await start.click();
      else await existing.click();
      await manager.waitForURL(/\/psur-drafts\//);
      await manager.getByRole("button", { name: "Refresh data from records" }).click();
      await L.waitNoLoading(manager);
      await L.download(
        manager,
        () => manager.getByRole("button", { name: /Working draft \(Word\)/ }).click(),
        "pharma-psur-draft.docx",
      );
    });
    await step("manager settings and organisation reporting link", async () => {
      await open(manager, "/settings");
      await manager.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    });
    const field = await login(browser, "field");
    current = field;
    await step("field associate navigation and restricted QC actions", async () => {
      const routes = await field
        .locator("aside nav a")
        .evaluateAll((nodes) => nodes.map((a) => a.getAttribute("href")));
      for (const path of [...new Set(routes)]) await open(field, path);
      await open(field, "/quality-control");
      assert.equal(
        await field.getByRole("button", { name: "Record QC review", exact: true }).count(),
        0,
      );
      assert.equal(
        await field
          .getByRole("button", { name: "Select random report sample", exact: true })
          .count(),
        0,
      );
    });
  } finally {
    const failed = steps.filter((s) => !s.ok);
    L.report({ suite: "pharma-presentation-live", steps });
    console.log(`${steps.length - failed.length}/${steps.length} presentation checks passed`);
    await browser.close();
    if (failed.length) process.exitCode = 1;
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
