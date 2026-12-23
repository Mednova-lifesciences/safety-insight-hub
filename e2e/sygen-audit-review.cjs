const A = require("./sygen-audit-lib.cjs");
const assert = require("node:assert/strict");
if (process.argv.includes("--controls-only")) {
  const step = A.step;
  A.step = (name, fn) => (/^(coding:|QC browser:)/.test(name) ? step(name, fn) : undefined);
}
(async () => {
  const state = await A.setup();
  const browser = await A.launch();
  try {
    const page = await A.login(browser, state, "manager");
    await A.step(
      "catalog: search, edit and save the audit product through its visible controls",
      async () => {
        await A.open(page, "/drugs");
        const { count, error } = await A.admin
          .from("pv_products")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", A.ORG);
        assert.ifError(error);
        await page
          .getByRole("heading", { name: `${count} drugs in catalog`, exact: true })
          .waitFor();
        const search = page.getByPlaceholder("Search drugs…");
        await search.fill(state.run);
        const edit = page.getByRole("button", { name: `Edit ${state.drugName}`, exact: true });
        if (!(await edit.count())) {
          await search.clear();
          await A.paged(page, edit);
        }
        await edit.click();
        assert.ok((await page.locator("#drugIngredient").inputValue()).includes("Diphenhydramine"));
        await page
          .locator("#drugHolder")
          .fill("SYGEN Pharmaceuticals Limited — SYNTHETIC AUDIT PRODUCT (reviewed)");
        await A.toast(page, /updated/, () =>
          page
            .getByRole("dialog")
            .getByRole("button", { name: "Save changes", exact: true })
            .click(),
        );
      },
    );
    await A.step(
      "document approval: apply reviewed pack size and indication with source provenance",
      async () => {
        await A.open(page, "/drugs");
        await page.getByRole("heading", { name: /\d+ drugs in catalog/ }).waitFor();
        await page.getByPlaceholder("Search drugs…").fill(state.run);
        const row = page.locator("tr").filter({ hasText: state.drugName });
        await A.paged(page, row);
        await row.getByRole("button", { name: "Documents", exact: true }).click();
        for (const target of ["catalog.packSize", "draft.indications"]) {
          const { data, error } = await A.admin
            .from("pv_product_document_field_proposals")
            .select("id,proposed_value,review_status,document_version_id,source_quote")
            .eq("product_id", state.records.product)
            .eq("target_key", target)
            .order("id");
          assert.ifError(error);
          const proposal =
            data.find((p) => p.review_status === "PENDING") ||
            data.find((p) => p.review_status === "APPLIED");
          assert.ok(proposal?.source_quote && proposal.document_version_id);
          if (target === "catalog.packSize") assert.match(proposal.proposed_value, /^100\s?ml$/i);
          else assert.match(proposal.proposed_value, /relief of cough/i);
          if (proposal.review_status === "APPLIED") continue;
          const card = page
            .locator("article")
            .filter({ has: page.locator(`[id="proposal-${proposal.id}"]`) });
          await card
            .locator(
              'input[placeholder="Approval note (optional)"], input[placeholder="Reason required"]',
            )
            .fill(`${state.run}: source text checked; audit product only`);
          await A.toast(page, /Saved to/, () =>
            card.getByRole("button", { name: "Approve & apply", exact: true }).click(),
          );
        }
        const { data: product } = await A.admin
          .from("pv_products")
          .select("data")
          .eq("id", state.records.product)
          .single();
        assert.match(product.data.packSize, /^100\s?ml$/i);
        assert.ok(product.data.documentDraftInputs.indications.documentVersionId);
        await page.keyboard.press("Escape");
      },
    );
    await A.step(
      "PSUR: approved source indication reaches the draft and working Word export",
      async () => {
        assert.ok(state.records.draft);
        await A.open(page, `/psur-drafts/${state.records.draft}`);
        await A.toast(page, /approved|loaded|updated/i, () =>
          page.getByRole("button", { name: "Load approved document fields", exact: true }).click(),
        );
        await A.toast(page, /refreshed|updated|records/i, () =>
          page.getByRole("button", { name: /Refresh data from records/ }).click(),
        );
        const { data, error } = await A.admin
          .from("pv_psur_drafts")
          .select("data")
          .eq("id", state.records.draft)
          .single();
        assert.ifError(error);
        assert.match(data.data.inputs.indications, /relief of cough/i);
        assert.ok(
          data.data.documentEvidence.some(
            (e) => e.sourceField === "draft.indications" && e.documentVersionId,
          ),
        );
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          page.getByRole("button", { name: /Working draft \(Word\)/ }).click(),
        ]);
        await download.saveAs(A.path.join(A.OUT, "approved-document-psur.docx"));
      },
    );
    const coord = await A.login(browser, state, "coordinator");
    await A.step("coding: choose and accept the exact MedDRA term on an audit case", async () => {
      await A.open(coord, `/cases/${state.records.publicCase}`);
      await coord.getByRole("tab", { name: "Coding", exact: true }).click();
      const generate = coord.getByRole("button", {
        name: "Generate coding candidates",
        exact: true,
      });
      await generate
        .or(coord.getByRole("button", { name: /Choose another term for Rash/ }))
        .first()
        .waitFor();
      if (await generate.isVisible())
        await A.toast(coord, /candidate|dictionary/i, () => generate.click());
      await coord
        .getByRole("button", { name: /Choose another term for Rash/ })
        .first()
        .click();
      await coord.getByRole("button", { name: "Search", exact: true }).click();
      await A.toast(coord, /accepted|coded|chosen/i, () =>
        coord.getByRole("button", { name: "Use this term instead", exact: true }).first().click(),
      );
      const { data } = await A.admin
        .from("pv_cases")
        .select("data")
        .eq("id", state.records.publicCase)
        .single();
      assert.equal(data.data.reactions[0].codedTerm.dictionary, "MedDRA");
      assert.equal(data.data.reactions[0].codedTerm.term, "Rash");
    });
    await A.step(
      "QC browser: register an audit journal issue and export the register",
      async () => {
        await A.open(coord, "/quality-control");
        const { data: existing } = await A.admin
          .from("pv_qc_entries")
          .select("id")
          .eq("organization_id", A.ORG)
          .eq("reference", `${state.run}-UI-JOURNAL`);
        if (!existing?.length) {
          await coord
            .getByLabel("Journal, volume and issue reference")
            .fill(`${state.run}-UI-JOURNAL`);
          await coord
            .getByLabel("Issue title or source location")
            .fill("Synthetic source work for live audit — no publication claim");
          await coord.getByLabel("Original reviewer / preparer").selectOption(state.users.field.id);
          await coord.getByLabel("Original review date").fill("2026-12-23");
          await A.toast(coord, /Source registered/, () =>
            coord.getByRole("button", { name: "Register journal issue", exact: true }).click(),
          );
        }
        const [download] = await Promise.all([
          coord.waitForEvent("download"),
          coord.getByRole("button", { name: "Export register", exact: true }).click(),
        ]);
        const file = A.path.join(A.OUT, "qc-register.csv");
        await download.saveAs(file);
        assert.ok(A.fs.readFileSync(file, "utf8").includes(state.run));
      },
    );
    await A.step("reports: download a nonempty monthly Word report", async () => {
      await A.open(page, "/reports");
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: /Download monthly report \(Word\)/ }).click(),
      ]);
      const file = A.path.join(A.OUT, "monthly.docx");
      await download.saveAs(file);
      assert.ok(A.fs.statSync(file).size > 10000);
    });
    A.report(
      state,
      process.argv.includes("--controls-only") ? "source-review-qc-controls" : "source-review-qc",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
