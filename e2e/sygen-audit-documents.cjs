const A = require("./sygen-audit-lib.cjs");
const assert = require("node:assert/strict");
const { createClient } = require("@supabase/supabase-js");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
(async () => {
  const state = await A.setup();
  assert.ok(state.records.product, "Create the audit catalog product first");
  const browser = await A.launch();
  const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: signed, error } = await client.auth.signInWithPassword(state.users.manager);
  assert.ifError(error);
  const api = async (route, body, timeout = 180000) => {
    const response = await fetch(`${process.env.VITE_PV_API_BASE_URL}${route}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${signed.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const data = await response.json();
    assert.ok(
      response.ok,
      `${route}: HTTP ${response.status}: ${JSON.stringify(data).slice(0, 400)}`,
    );
    return data;
  };
  try {
    const page = await A.login(browser, state, "manager");
    await A.step("source image: extract editable ICSR fields without creating a case", async () => {
      const asset = await browser.newPage();
      await asset.setContent(
        `<main style="font:22px Arial;padding:40px;line-height:1.8"><h1>SYNTHETIC SAFETY REPORT — ${state.run}</h1><p>Audit fixture only; no actual patient.</p><p>Reporter: Synthetic Pharmacist<br>Qualification: Pharmacist<br>Country: Nigeria<br>Patient identifier: ${state.run}-IMAGE<br>Patient age: 34 years<br>Sex: Female<br>Medicine: NGC Expectorant cough syrup<br>Dose: 5 mL orally<br>Reaction: Rash<br>Reaction onset: 21 December 2026<br>Outcome: Recovered<br>Seriousness: Non-serious; no hospital admission.</p></main>`,
      );
      const image = A.path.join(A.OUT, "synthetic-icsr.png");
      await asset.screenshot({ path: image, fullPage: true });
      await asset.close();
      await A.open(page, "/icsr/new");
      await page.getByPlaceholder("Search drugs…").fill(state.run);
      await page
        .getByRole("button", { name: new RegExp(state.run) })
        .first()
        .click();
      await A.toast(
        page,
        /field\(s\) populated from the image/,
        () => page.locator('input[type="file"]').first().setInputFiles(image),
        180000,
      );
      assert.match(await page.locator("#reactionTerm").inputValue(), /rash/i);
      assert.match(await page.locator("#patientAge").inputValue(), /^34(?: years)?$/i);
      await page.locator("#patientAge").fill("35");
      assert.equal(await page.locator("#patientAge").inputValue(), "35");
    });
    await A.step(
      "documents: upload Sygen certificate, SmPC and PSUR under the audit product",
      async () => {
        const { data: existing } = await A.admin
          .from("pv_product_documents")
          .select("id,current_version_id")
          .eq("organization_id", A.ORG)
          .eq("product_id", state.records.product);
        if (existing?.length >= 3) {
          state.records.documents = existing;
          A.save(state);
          return;
        }
        await A.open(page, "/drugs");
        await page.getByPlaceholder("Search drugs…").fill(state.run);
        await page
          .locator("tr")
          .filter({ hasText: state.drugName })
          .getByRole("button", { name: "Documents", exact: true })
          .click();
        const dialog = page.getByRole("dialog");
        const sources = [
          "Cert_NGC Expectorant syrup.pdf",
          "SMPC- NGC Expectorant.docx",
          "NGC EXPECTORANT  PSUR_1.docx",
        ];
        await dialog
          .locator('input[type="file"]')
          .first()
          .setInputFiles(
            sources.map((file) => A.path.resolve(__dirname, "../docs/Sygen drug documents", file)),
          );
        for (const [index, category] of [
          "NAFDAC Registration Certificate",
          "SmPC",
          "Previous PSUR",
        ].entries()) {
          await dialog.getByRole("combobox").nth(index).click();
          await page.getByRole("option", { name: category, exact: true }).click();
        }
        await dialog.getByRole("button", { name: "Upload", exact: true }).click();
        await dialog
          .getByRole("button", { name: "Download", exact: true })
          .nth(2)
          .waitFor({ timeout: 180000 });
        const { data, error } = await A.admin
          .from("pv_product_documents")
          .select("id,current_version_id")
          .eq("organization_id", A.ORG)
          .eq("product_id", state.records.product);
        assert.ifError(error);
        assert.equal(data.length, 3);
        state.records.documents = data;
        A.save(state);
        await page.keyboard.press("Escape");
      },
    );
    if (state.records.documents?.length) {
      await A.step(
        "document processing: actual uploaded versions produce saved extraction and proposals",
        async () => {
          for (const document of state.records.documents)
            await api("/api/ai/product-documents/process-version", {
              document_version_id: document.current_version_id,
            });
          let extractions = [];
          for (let attempt = 0; attempt < 60; attempt++) {
            const { data, error } = await A.admin
              .from("pv_product_document_extractions")
              .select("id,document_id,document_version_id,extraction_status,extracted_fields")
              .eq("organization_id", A.ORG)
              .eq("product_id", state.records.product);
            assert.ifError(error);
            extractions = data;
            if (
              data.length >= 3 &&
              data.every((row) => ["COMPLETED", "PARTIAL"].includes(row.extraction_status))
            )
              break;
            await pause(4000);
          }
          A.fs.writeFileSync(
            A.path.join(A.OUT, "extractions.json"),
            JSON.stringify(extractions, null, 2),
          );
          assert.equal(
            extractions.length,
            3,
            "All three uploaded source documents have extraction records",
          );
          assert.ok(
            extractions.every((row) => ["COMPLETED", "PARTIAL"].includes(row.extraction_status)),
            "All extraction jobs finish",
          );
          for (const document of state.records.documents)
            await api("/api/ai/product-documents/enrich-version", {
              document_version_id: document.current_version_id,
            });
        },
      );
    }
    await A.step(
      "literature: live NGC ingredient searches return traceable, relevant sources",
      async () => {
        // A read/retrieval run for the real NGC product, with no evidence decision or signal promotion.
        const result = await api("/api/monitoring/sync", {
          product_id: "drug-sygen-17",
          product: "NGC EXPECTORANT COUGH SYRUP",
          sources: ["pubmed", "europepmc", "mhra", "ema"],
          from_date: "2019-01-31",
          to_date: "2024-01-30",
        });
        A.fs.writeFileSync(
          A.path.join(A.OUT, "literature-live.json"),
          JSON.stringify(result, null, 2),
        );
        console.log(
          "Literature source status",
          JSON.stringify(
            result.source_status.map((s) => ({
              source: s.source,
              status: s.status,
              count: s.records_retrieved,
            })),
          ),
        );
        assert.ok(
          result.evidence.length > 0,
          "A search must return real sources, not merely a success status",
        );
        for (const record of result.evidence) {
          assert.equal(record.is_demo, false);
          assert.ok(/^https:\/\//.test(record.original_url));
          assert.ok(record.title.trim().length > 10);
        }
        const scientific = result.evidence.filter(
          (record) => record.source_type === "SCIENTIFIC_LITERATURE",
        );
        const relevant = scientific.filter((record) =>
          /diphenhydramine|ammonium chloride|sodium citrate/i.test(
            `${record.title} ${record.abstract || ""}`,
          ),
        );
        assert.ok(
          relevant.length > 0,
          "Scientific sources must discuss the real active ingredients",
        );
        assert.ok(
          relevant.length / Math.max(scientific.length, 1) >= 0.8,
          "At least 80% of retrieved scientific records mention the active ingredients",
        );
        console.log("Literature relevance", relevant.length, "/", scientific.length);
      },
    );
    A.report(state, "documents-literature");
  } finally {
    await client.auth.signOut();
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
