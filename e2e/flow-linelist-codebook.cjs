/** Evaluator acceptance checks using only synthetic files in the TEST organisation. */
const path = require("node:path");
const assert = require("node:assert/strict");
const L = require("./lib.cjs");
const steps = [];
async function step(name, work) {
  console.log(name);
  const start = Date.now();
  try {
    await work();
    steps.push({ name, ok: true, ms: Date.now() - start });
  } catch (e) {
    steps.push({ name, ok: false, error: e.message });
    throw e;
  }
}
async function upload(page, file) {
  await L.expectNewToast(
    page,
    /File uploaded/,
    async () => {
      await page.locator("input[type=file]").first().setInputFiles(file);
      const duplicate = page.getByRole("button", { name: "Upload it anyway", exact: true });
      if (
        await duplicate.waitFor({ timeout: 5000 }).then(
          () => true,
          () => false,
        )
      )
        await duplicate.click();
    },
    180000,
  );
  await page.getByRole("button", { name: "Go to Review Issues", exact: true }).first().click();
}
(async () => {
  const browser = await L.launch();
  const page = await L.session(browser, "evaluator");
  try {
    await page.goto(L.BASE_URL + "/line-list");
    if (!process.env.REUPLOAD_ONLY) {
      await step("embedded codebook detected without selecting a form", async () => {
        await upload(
          page,
          path.join(__dirname, "../scripts/seed/out/DEMO-ondo-aefi-line-list-25-cases.xlsx"),
        );
        await page.locator("summary").filter({ hasText: "Codebook: add, edit or remove" }).click();
        await page.getByText(/This file carries its own code list/).waitFor();
        await page.getByRole("button", { name: /View the codes/ }).click();
        assert.ok((await page.locator("#code-list").innerText()).includes("Reaction"));
        assert.ok(
          (await page.locator("#how-to-read").innerText()).includes(
            "Generic line list (local reaction codes)",
          ),
        );
      });
      const term = "SNAPDOC TEST RECOVERED";
      const csv =
        "Case ID,Patient identifier,Age,Age unit,Sex,Reaction,Vaccine,Vaccine batch,Vaccination date,Onset date,Report date,Outcome,Seriousness,Reporter designation,Reporter country\nSNAPDOC-MISSING-1,Synthetic A,4,years,F,91,BCG,TEST-ONLY,2026-10-01,2026-10-02,2026-10-03," +
        term +
        ",Non-serious,Nurse,NG\nSNAPDOC-MISSING-2,Synthetic B,5,years,M,92,BCG,TEST-ONLY,2026-10-01,2026-10-02,2026-10-03,Recovered,Non-serious,Nurse,NG";
      await step("missing codebook is flagged and its action opens the code panel", async () => {
        await upload(page, {
          name: "SNAPDOC-synthetic-missing-codebook.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(csv),
        });
        await L.expectNewToast(
          page,
          /Validated/,
          () => page.getByRole("button", { name: /^(Re-run|Run) validation$/ }).click(),
          180000,
        );
        await page
          .getByRole("link", { name: "Correct the code or add the code list" })
          .first()
          .click();
        assert.equal(
          await page.locator("details").filter({ has: page.locator("#code-list") }).evaluate((el) => String(el.open)),
          "true",
        );
      });
      await step("review and apply a new codebook, with form reuse checkbox off", async () => {
        await page
          .locator("#code-list")
          .getByRole("button", { name: /Add.*code list/ })
          .click();
        await page
          .getByRole("textbox", { name: "Code list", exact: true })
          .fill("Reaction type: 91=Fever, 92=Rash");
        await page.getByRole("button", { name: "Read the code list", exact: true }).click();
        await page
          .getByText(/Check what was read before using it \(2 codes\)/)
          .waitFor({ timeout: 90000 });
        await page.getByRole("checkbox", { name: /Also use it for later files/ }).uncheck();
        await L.expectNewToast(
          page,
          /Code list/,
          () => page.getByRole("button", { name: "Use this code list", exact: true }).click(),
          180000,
        );
        await page.getByRole("tab", { name: "Review Issues", exact: true }).click();
        await page.getByRole("button", { name: /^(Re-run|Run) validation$/ }).waitFor();
        assert.equal(
          await page.getByRole("link", { name: "Correct the code or add the code list" }).count(),
          0,
        );
      });
      await step("Settings outcome decision saves and rechecks affected files", async () => {
        await page
          .getByRole("link", { name: /Settings.*Outcome terms/ })
          .first()
          .click();
        await page.waitForURL("**/settings#outcome-terms");
        const select = page.getByRole("combobox", { name: "Outcome for " + term });
        await select.click();
        await page.getByRole("option", { name: "Recovered / resolved", exact: true }).click();
        const row = page.locator("#outcome-terms li").filter({ has: select });
        await row.getByRole("button", { name: "Save", exact: true }).click();
        await row.getByText("Mapped", { exact: true }).waitFor({ timeout: 90000 });
      });
    }
    await step(
      "fixed CSV re-upload retains dropped decisions and excludes held cases",
      async () => {
        await page.goto(L.BASE_URL + "/line-list");
        await upload(page, path.join(L.OUT_DIR, "fixed-A.csv"));
        await page.getByRole("tab", { name: "Review Issues", exact: true }).click();
        await page.getByRole("button", { name: "Dropped", exact: true }).click();
        await page.locator("tr").filter({ hasText: "TST-A-012" }).first().waitFor();
        await page.getByRole("button", { name: /Held \(0\)/ }).click();
        assert.equal(await page.locator("tr").filter({ hasText: "TST-A-007" }).count(), 0);
      },
    );
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
    await L.shot(page, "codebook-failure");
  } finally {
    L.report({ flow: "linelist-codebook", steps });
    await browser.close();
  }
})();
