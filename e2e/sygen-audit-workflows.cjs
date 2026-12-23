const A = require("./sygen-audit-lib.cjs");
const assert = require("node:assert/strict");
const select = async (page, id, label) => {
  await page.locator(`#${id}`).click();
  await page.getByRole("option", { name: label, exact: true }).click();
};
async function find(state, table, field, value) {
  const { data, error } = await A.admin
    .from(table)
    .select("id,data")
    .eq("organization_id", A.ORG)
    .eq(`data->>${field}`, value)
    .single();
  if (error) throw Error(error.message);
  return data;
}
async function submitCase(page, state, patient, publicIntake = false) {
  if (!publicIntake) {
    await select(page, "intakeChannel", "Branch / store");
    await page.locator("#branch").fill(state.branchName);
  }
  await page.locator("#reporterName").fill(`${state.run} Synthetic Reporter`);
  await select(page, "reporterQual", "Pharmacist");
  await page.locator("#reporterCountry").fill("Nigeria");
  await page.locator("#patientId").fill(patient);
  await page.locator("#patientAge").fill("34");
  await select(page, "patientSex", "Female");
  await page.locator("#productDose").fill("5 mL");
  await page.locator("#productIndication").fill("Synthetic audit only");
  await page.locator("#therapyStart").fill("2026-12-20");
  await page.locator("#reactionTerm").fill("Rash");
  await page.locator("#onsetDate").fill("2026-12-21");
  await select(page, "outcome", "Recovered/resolved");
  await A.toast(page, /Case .* created|report has been sent|Thank you/i, () =>
    page.getByRole("button", { name: /Submit ICSR/ }).click(),
  );
  return find(state, "pv_cases", "patientIdentifier", patient);
}
(async () => {
  const state = await A.setup();
  state.drugName ||= `NGC EXPECTORANT ${state.run}`;
  state.branchName ||= `${state.run} Branch`;
  A.save(state);
  const browser = await A.launch();
  try {
    const manager = await A.login(browser, state, "manager");
    await A.step("manager: add a drug and persist its product search profile", async () => {
      if (state.records.product) return;
      await A.open(manager, "/drugs");
      await manager.getByRole("button", { name: "Add drug", exact: true }).click();
      await manager.locator("#drugName").fill(state.drugName);
      await manager
        .locator("#drugIngredient")
        .fill("Diphenhydramine hydrochloride / Ammonium chloride / Sodium citrate");
      await manager.locator("#drugStrength").fill("12.5 mg / 125 mg / 50 mg per 5 mL");
      await manager.locator("#drugRoute").fill("Oral");
      await manager
        .locator("#drugHolder")
        .fill("SYGEN Pharmaceuticals Limited — SYNTHETIC AUDIT PRODUCT");
      await manager.locator("#drugOwnBrand").check();
      await A.toast(manager, /added to the catalog/, () =>
        manager.getByRole("dialog").getByRole("button", { name: "Add drug", exact: true }).click(),
      );
      const product = await find(state, "pv_products", "name", state.drugName);
      state.records.product = product.id;
      A.save(state);
      const { data, error } = await A.admin
        .from("pv_product_search_profiles")
        .select("product_id")
        .eq("product_id", product.id);
      assert.ifError(error);
      assert.ok(data.length);
    });
    if (!state.records.product) throw Error("Drug creation failed; dependent write tests stopped.");
    await A.step("manager: edit the audit drug without losing saved data", async () => {
      await A.open(manager, "/drugs");
      const search = manager.getByPlaceholder("Search drugs…");
      if (await search.count()) await search.fill(state.run);
      await (
        await A.paged(
          manager,
          manager.getByRole("button", { name: `Edit ${state.drugName}`, exact: true }),
        )
      ).click();
      assert.equal(
        await manager.locator("#drugIngredient").inputValue(),
        "Diphenhydramine hydrochloride / Ammonium chloride / Sodium citrate",
      );
      await manager
        .locator("#drugHolder")
        .fill("SYGEN Pharmaceuticals Limited — SYNTHETIC AUDIT PRODUCT (reviewed)");
      await A.toast(manager, /updated/, () =>
        manager.getByRole("dialog").getByRole("button", { name: /Save/ }).click(),
      );
      assert.match(
        (await find(state, "pv_products", "name", state.drugName)).data.holder,
        /reviewed/,
      );
    });
    await A.step("manager: add a catalog-linked NAFDAC registration", async () => {
      if (state.records.registration) return;
      await A.open(manager, "/registrations");
      await manager.getByRole("button", { name: "Add registration", exact: true }).click();
      await manager.locator("#regProduct").fill(state.drugName);
      await manager.locator("#regNumber").fill(state.run);
      await manager.locator("#regHolder").fill("SYGEN — audit fixture only");
      await manager.locator("#regIssue").fill("2021-12-31");
      await manager.locator("#regExpiry").fill("2027-01-31");
      await A.toast(manager, /saved/, () =>
        manager
          .getByRole("dialog")
          .getByRole("button", { name: /Save|Add/ })
          .last()
          .click(),
      );
      const registration = await find(state, "pv_registrations", "registrationNumber", state.run);
      assert.equal(registration.data.productId, state.records.product);
      state.records.registration = registration.id;
      A.save(state);
    });
    await A.step(
      "manager: create a branch and open its organization-specific QR code",
      async () => {
        if (state.records.branch) return;
        await A.open(manager, "/branches");
        await manager
          .getByRole("button", { name: /Add branch/ })
          .first()
          .click();
        await manager.locator("#brName").fill(state.branchName);
        await manager.locator("#brArea").fill("Lagos — synthetic audit");
        await manager.locator("#brFocal").fill(`${state.run} focal person`);
        await A.toast(manager, /added/, () =>
          manager
            .getByRole("dialog")
            .getByRole("button", { name: /Add branch/ })
            .click(),
        );
        state.records.branch = (await find(state, "pv_branches", "name", state.branchName)).id;
        A.save(state);
        await manager
          .getByRole("button", { name: `QR code for ${state.branchName}`, exact: true })
          .click();
        const text = await manager.getByRole("dialog").innerText();
        assert.ok(text.includes(state.org.slug));
        await manager.keyboard.press("Escape");
      },
    );
    await A.step("manager: save a PSUR schedule for the audit product", async () => {
      await A.open(manager, "/psur-calendar");
      await (
        await A.paged(
          manager,
          manager.getByRole("button", { name: `Schedule for ${state.drugName}`, exact: true }),
        )
      ).click();
      await manager.locator("#schedIbd").fill("2020-12-31");
      await select(manager, "schedInterval", "1 year");
      await manager.locator("#schedLastDlp").fill("2025-12-31");
      await A.toast(manager, /Schedule saved/, () =>
        manager
          .getByRole("dialog")
          .getByRole("button", { name: /Save schedule/ })
          .click(),
      );
      assert.equal(
        (await find(state, "pv_products", "name", state.drugName)).data.psur.intervalMonths,
        12,
      );
    });
    const field = await A.login(browser, state, "field");
    await A.step("field associate: submit a catalog-linked branch ICSR", async () => {
      if (state.records.case) return;
      await A.open(field, "/icsr/new");
      await field.getByPlaceholder("Search drugs…").fill(state.run);
      await field
        .getByRole("button", { name: new RegExp(state.run) })
        .first()
        .click();
      const record = await submitCase(field, state, `${state.run}-FIELD`);
      assert.equal(record.data.productId, state.records.product);
      assert.equal(record.data.branch, state.branchName);
      assert.equal(record.data.workflowStep, "INTAKE");
      state.records.case = record.id;
      A.save(state);
    });
    await A.step(
      "public reporting link: submit without sign-in and retain the branch",
      async () => {
        if (state.records.publicCase) return;
        const existing = await find(
          state,
          "pv_cases",
          "patientIdentifier",
          `${state.run}-PUBLIC`,
        ).catch(() => null);
        if (existing) {
          state.records.publicCase = existing.id;
          A.save(state);
          assert.equal(existing.data.branch, state.branchName);
          return;
        }
        const page = await browser.newPage();
        page.setDefaultTimeout(30000);
        await page.goto(
          `${A.BASE}/r/${state.org.slug}?branch=${encodeURIComponent(state.branchName)}`,
          { waitUntil: "domcontentloaded" },
        );
        const search = page.getByPlaceholder("Search drugs…");
        await search.fill(state.run);
        await page
          .getByRole("button", { name: new RegExp(state.run) })
          .first()
          .click();
        const record = await submitCase(page, state, `${state.run}-PUBLIC`, true);
        assert.equal(record.data.branch, state.branchName);
        assert.equal(record.data.intakeChannel, "BRANCH");
        state.records.publicCase = record.id;
        A.save(state);
        await page.close();
      },
    );
    const coordinator = await A.login(browser, state, "coordinator");
    if (state.records.case) {
      await A.step(
        "coordinator: receive the field report, with branch and regulatory clock",
        async () => {
          await A.open(coordinator, `/cases/${state.records.case}`);
          await coordinator.getByText(state.branchName, { exact: false }).first().waitFor();
          assert.match(await coordinator.locator("body").innerText(), /NAFDAC/);
        },
      );
      for (const to of ["Triage", "Coding", "Review", "QC", "Regulatory ready"]) {
        await A.step(`coordinator: advance audit case to ${to}`, async () => {
          const order = [
            "INTAKE",
            "TRIAGE",
            "CODING",
            "REVIEW",
            "QC",
            "REGULATORY_READY",
            "CLOSED",
          ];
          const target = {
            Triage: "TRIAGE",
            Coding: "CODING",
            Review: "REVIEW",
            QC: "QC",
            "Regulatory ready": "REGULATORY_READY",
          }[to];
          const { data } = await A.admin
            .from("pv_cases")
            .select("data")
            .eq("id", state.records.case)
            .single();
          if (order.indexOf(data.data.workflowStep) >= order.indexOf(target)) return;
          const reason = coordinator.getByPlaceholder(
            new RegExp(`Why is this case moving to ${to}`, "i"),
          );
          await reason.fill(`${state.run}: synthetic workflow audit only`);
          await A.toast(coordinator, new RegExp(`Case moved to ${to}`), () =>
            coordinator.getByRole("button", { name: `Advance to ${to}`, exact: true }).click(),
          );
        });
      }
      await A.step(
        "manager: review and close the audit case with password confirmation",
        async () => {
          const { data: current } = await A.admin
            .from("pv_cases")
            .select("data")
            .eq("id", state.records.case)
            .single();
          if (current.data.workflowStep === "CLOSED") return;
          await A.open(manager, `/cases/${state.records.case}`);
          const buttons = await manager.getByRole("button").allInnerTexts();
          A.fs.writeFileSync(A.path.join(A.OUT, "closure-buttons.json"), JSON.stringify(buttons));
          await manager
            .getByPlaceholder(/Why is this case moving to Closed/i)
            .fill(`${state.run}: synthetic audit completed`);
          await manager.locator("#closure-password").fill(state.users.manager.password);
          await A.toast(manager, /Case moved to Closed/i, () =>
            manager.getByRole("button", { name: "Advance to Closed", exact: true }).click(),
          );
          const { data, error } = await A.admin
            .from("pv_cases")
            .select("data")
            .eq("id", state.records.case)
            .single();
          assert.ifError(error);
          assert.equal(data.data.workflowStep, "CLOSED");
        },
      );
    }
    await A.step(
      "manager: start PSUR draft, refresh records, and download existing Word format",
      async () => {
        if (state.records.draft) await A.open(manager, `/psur-drafts/${state.records.draft}`);
        else {
          await A.open(manager, "/psur-calendar");
          const row = manager.locator("tr").filter({ hasText: state.drugName });
          await A.paged(manager, row);
          await row.getByRole("button", { name: /Start PSUR draft|Open draft/ }).click();
          await manager.waitForURL(/\/psur-drafts\/./);
        }
        state.records.draft = new URL(manager.url()).pathname.split("/").pop();
        A.save(state);
        await A.toast(manager, /refreshed|updated|records/i, () =>
          manager.getByRole("button", { name: /Refresh data from records/ }).click(),
        );
        const [download] = await Promise.all([
          manager.waitForEvent("download"),
          manager.getByRole("button", { name: /Working draft \(Word\)/ }).click(),
        ]);
        const file = A.path.join(A.OUT, "audit-psur-working.docx");
        await download.saveAs(file);
        assert.ok(A.fs.statSync(file).size > 10000);
      },
    );
    await A.step(
      "mobile: coordinator navigation and quality-control page fit the viewport",
      async () => {
        await coordinator.setViewportSize({ width: 390, height: 844 });
        await A.open(coordinator, "/dashboard");
        await coordinator.getByRole("button", { name: "Open navigation", exact: true }).click();
        await coordinator.getByRole("menuitem", { name: "Quality control", exact: true }).click();
        await coordinator.getByRole("heading", { name: "Quality control", exact: true }).waitFor();
        assert.equal(
          await coordinator.evaluate(() => document.documentElement.scrollWidth > innerWidth),
          false,
        );
      },
    );
    A.report(state, "workflows");
  } finally {
    A.save(state);
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
