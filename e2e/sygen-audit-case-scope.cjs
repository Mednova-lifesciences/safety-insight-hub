// Verify the candidate frontend against the same live Sygen organization.
const A = require("./sygen-audit-lib.cjs");
const assert = require("node:assert/strict");
(async () => {
  const state = await A.setup();
  const browser = await A.launch();
  const snapshot = async () => {
    const { data, error } = await A.admin
      .from("pv_psur_drafts")
      .select("data")
      .eq("id", state.records.draft)
      .single();
    assert.ifError(error);
    return data.data;
  };
  try {
    const page = await A.login(browser, state, "manager");
    await A.step(
      "PSUR scope: valid closed and open reports both enter the refreshed snapshot",
      async () => {
        await A.open(page, `/psur-drafts/${state.records.draft}`);
        await page
          .getByText("Valid suspected reports contribute before closure.", { exact: false })
          .first()
          .waitFor();
        await A.toast(page, /refreshed|updated|records/i, () =>
          page.getByRole("button", { name: /Refresh data from records/ }).click(),
        );
        const saved = await snapshot();
        assert.equal(saved.facts.caseScopePolicy, "VALID_SUSPECTED_REPORTS_V1");
        assert.equal(saved.facts.interval.total, 2);
        assert.deepEqual(
          new Set(saved.facts.lineListing.map((c) => c.caseId)),
          new Set([state.records.case, state.records.publicCase]),
        );
        assert.match(saved.inputs.indications, /relief of cough/i);
        assert.equal(
          saved.facts.signals.length,
          0,
          "An incoming case must not establish a signal automatically",
        );
      },
    );
    await A.step(
      "PSUR scope: reviewer exclusions require a reason and survive refresh",
      async () => {
        const checkbox = page.getByRole("checkbox", {
          name: `Exclude ${state.records.publicCase} from this draft`,
          exact: true,
        });
        await checkbox.check();
        const save = page.getByRole("button", { name: "Save case selection", exact: true });
        assert.equal(await save.isEnabled(), false, "A reason is required");
        await page
          .getByLabel("Reason for excluding these reports")
          .fill(
            `${state.run}: synthetic audit record; retained in intake and excluded from this working draft for this test.`,
          );
        await A.toast(page, /Case inclusion saved/, () => save.click());
        await A.toast(page, /refreshed|updated|records/i, () =>
          page.getByRole("button", { name: /Refresh data from records/ }).click(),
        );
        const saved = await snapshot();
        assert.equal(saved.facts.interval.total, 1);
        assert.ok(
          saved.facts.excludedCases.some(
            (c) => c.caseId === state.records.publicCase && c.reviewed,
          ),
        );
        assert.ok(saved.evidenceSnapshot.immutableHash);
      },
    );
    await A.step(
      "PSUR scope: restore both valid reports and export the preserved report format",
      async () => {
        await page
          .getByRole("checkbox", {
            name: `Exclude ${state.records.publicCase} from this draft`,
            exact: true,
          })
          .uncheck();
        await A.toast(page, /Case inclusion saved/, () =>
          page.getByRole("button", { name: "Save case selection", exact: true }).click(),
        );
        await A.toast(page, /refreshed|updated|records/i, () =>
          page.getByRole("button", { name: /Refresh data from records/ }).click(),
        );
        assert.equal((await snapshot()).facts.interval.total, 2);
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          page.getByRole("button", { name: /Working draft \(Word\)/ }).click(),
        ]);
        await download.saveAs(A.path.join(A.OUT, "candidate-psur.docx"));
      },
    );
    A.report(state, "candidate-case-scope");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
