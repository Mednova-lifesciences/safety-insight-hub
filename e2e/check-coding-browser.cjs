const { Client } = require("pg");
const L = require("./lib.cjs");
const assert = require("node:assert/strict");
(async () => {
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await db.connect();
  const browser = await L.launch();
  try {
    const user = (
      await db.query(
        "select id,organization_id from profiles where email='test.coordinator@test.mednovalife.com'",
      )
    ).rows[0];
    await db.query("begin");
    await db.query("select set_config('request.jwt.claim.sub',$1,true)", [user.id]);
    await db.query("set local role authenticated");
    const source = (
      await db.query(
        "select data from pv_cases where organization_id=$1 and data->>'patientIdentifier' like 'E2E-STAFF-%' order by created_at desc limit 1",
        [user.organization_id],
      )
    ).rows[0].data;
    source.reactions = [
      { reportedTerm: "Rash", outcome: "RECOVERED" },
      { reportedTerm: "Nausea", outcome: "RECOVERED" },
    ];
    source.reaction = "Rash";
    source.patientIdentifier = "SYNTHETIC-MULTI-REACTION-" + Date.now();
    const id = (await db.query("select pv_create_case($1) id", [source])).rows[0].id;
    await db.query("insert into pv_coding_suggestions(id,case_id,data) values($1,$2,$3)", [
      id + ":second",
      id,
      {
        id: "second",
        sourceText: "Nausea",
        kind: "REACTION",
        term: "Nausea",
        code: "10028813",
        dictionary: "MedDRA",
        dictionaryVersion: "29.1",
        matchType: "EXACT",
        confidence: 1,
        evidence: "Synthetic release regression test",
        status: "PENDING",
      },
    ]);
    await db.query("commit");
    const page = await L.session(browser, "coordinator");
    await L.openPage(page, "/cases/" + id);
    await page.getByRole("tab", { name: "Coding", exact: true }).click();
    const row = page.locator("li").filter({ hasText: "Synthetic release regression test" });
    await row.getByRole("button", { name: "Accept", exact: true }).click();
    await row.getByText("accepted", { exact: true }).waitFor();
    await page.reload();
    const saved = (await db.query("select data from pv_cases where id=$1", [id])).rows[0].data;
    assert.equal(saved.reactions[0].codedTerm, undefined);
    assert.equal(saved.reactions[1].codedTerm.code, "10028813");
    assert.equal(
      (await db.query("select data from pv_coding_history where case_id=$1", [id])).rowCount,
      1,
    );
    console.log("Browser accepted the second reaction and persisted the correct target:", id);
    for (const route of ["/audit", "/oversight"]) {
      const manager = await L.session(browser, "manager");
      await manager.goto(L.BASE_URL + route);
      await manager.getByRole("heading").first().waitFor();
      assert.ok(!/Something went wrong/.test(await manager.locator("body").innerText()));
      await manager.close();
    }
  } finally {
    await browser.close();
    await db.end();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
