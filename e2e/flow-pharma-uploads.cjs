// Live production upload checks using documents generated from synthetic text.
const L = require("./lib.cjs");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
(async () => {
  const browser = await L.launch();
  try {
    const asset = await browser.newPage({ viewport: { width: 1100, height: 1000 } });
    await asset.setContent(
      `<html><body style="font:22px Arial;padding:40px;line-height:1.6"><h1>SYNTHETIC SAFETY REPORT</h1><p>Training example only. No actual patient.</p><p>Reporter: Synthetic Pharmacist<br>Qualification: Pharmacist<br>Country: Nigeria<br>Patient identifier: SYNTHETIC-UPLOAD-001<br>Patient age: 34 years<br>Sex: Female<br>Medicine: Paracetamol 500 mg tablets<br>Route: Oral<br>Dose: 500 mg once<br>Reaction: Rash<br>Reaction onset: 10 December 2026<br>Outcome: Recovered<br>Seriousness: Non-serious. No hospital admission.</p><p>Narrative: A fictional adult developed a rash after taking paracetamol and recovered after stopping it. This report is entirely synthetic.</p></body></html>`,
    );
    fs.mkdirSync(L.OUT_DIR, { recursive: true });
    const image = path.join(L.OUT_DIR, "synthetic-report.png"),
      pdf = path.join(L.OUT_DIR, "synthetic-report.pdf");
    await asset.screenshot({ path: image, fullPage: true });
    await asset.pdf({ path: pdf, format: "A4" });
    await asset.close();
    const page = await L.newPage(browser, "pharma-uploads");
    await page.goto(`${L.BASE_URL}/auth`, { waitUntil: "domcontentloaded" });
    await page.locator('input[type="email"]').fill("coordinator@pharma-demo.safetyinsighthub.com");
    await page
      .locator('input[type="password"]')
      .fill(process.env.PHARMA_DEMO_PASSWORD || "demo123");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**/dashboard", { timeout: 90000 });
    await L.openPage(page, "/icsr/new");
    await page
      .getByRole("button", { name: /Paracetamol \(demo comparator\)/ })
      .click();
    await page.locator('input[type="file"]').waitFor({ state: "attached" });
    await L.expectNewToast(
      page,
      /field\(s\) populated from the image/,
      () => page.locator('input[type="file"]').first().setInputFiles(image),
      120000,
    );
    assert.match(await page.locator("#reactionTerm").inputValue(), /rash/i);
    assert.ok((await page.locator("#patientId").inputValue()).length > 0);
    await L.shot(page, "icsr-image-extraction");
    await L.openPage(page, "/literature");
    await L.expectNewToast(
      page,
      /Added and screened|No safety keywords/,
      () => page.locator('input[type="file"]').setInputFiles(pdf),
      120000,
    );
    await page.locator("details").filter({ hasText: "synthetic-report" }).first().waitFor();
    await L.shot(page, "literature-pdf-extraction");
    console.log(
      "Live upload checks passed: synthetic source image extracts editable ICSR fields; synthetic PDF is extracted, analysed and screened.",
    );
    L.report({ suite: "pharma-live-uploads", passed: true });
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
