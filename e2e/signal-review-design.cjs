// Isolated UI verification. Start the fixture preview with:
// node node_modules/vite/bin/vite.js --config e2e/signal-review-preview/vite.config.mjs
// Every data request is intercepted; no production data is read or changed.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const BASE = "http://127.0.0.1:5173";
const OUT = path.resolve(__dirname, "../artifacts/signal-review");
const records = Array.from({ length: 10 }, (_, i) => ({
  id: `ui-signal-${i}`,
  reference: `SIG-${String(i + 1).padStart(3, "0")}`,
  product: ["Amoxicillin", "Metformin", "Ibuprofen"][i % 3],
  productId: `product-${i % 3}`,
  reaction: ["Rash", "Nausea", "GI bleeding"][i % 3],
  status: ["POTENTIAL", "UNDER_REVIEW", "CONFIRMED", "MONITOR", "REFUTED"][i % 5],
  caseCount: i + 3,
  detectionMethod: "Disproportionality",
  detectionPeriod: "Nov-Dec 2026",
  statistic: [
    { name: "PRR", value: 2.6, ci: "1.4-4.2" },
    { name: "Chi-square", value: 6.1 },
  ],
  supportingCaseIds: ["CASE-001", "CASE-002"],
  source: i === 6 ? "LINE_LIST" : "CASES",
  ...(i === 0
    ? {
        literature: {
          publication: "Example medical journal",
          publicationDate: "2026-12-01",
          author: "Example author",
          headline: "Assessment of reported rash",
          contextSnippet: "Illustrative source excerpt for interface verification.",
          keywords: ["rash"],
          sourceUrl: "",
        },
      }
    : {}),
  ...(i === 2
    ? {
        rationale: "Assessment supports a confirmed signal.",
        reviewer: "UI Reviewer",
        decidedAt: "2026-12-20",
      }
    : {}),
  ...(i === 7
    ? {
        closedAt: "2026-12-23",
        closureRationale: "Assessment and necessary actions completed.",
        closedBy: "UI Reviewer",
      }
    : {}),
}));
const candidates = [
  {
    id: "candidate-1",
    product_id: "product-0",
    document_id: "doc-1",
    document_version_id: "v1",
    finding: "Document finding requires review",
    source_excerpt: "Illustrative document excerpt.",
    page_number: 4,
    section_reference: "Safety",
    candidate_status: "CANDIDATE",
    reviewer_note: null,
    priority: null,
  },
];
const cases = [1, 2].map((i) => ({
  id: `CASE-00${i}`,
  product: "Amoxicillin",
  reaction: "Rash",
  branch: "Example branch",
  seriousness: "SERIOUS",
  receivedDate: `2026-12-0${i}`,
  suspectProducts: [{ reportedName: "Amoxicillin", batchNumber: "BATCH-001" }],
  reactions: [{ reportedTerm: "Rash", onsetDate: `2026-12-0${i}` }],
}));
const audits = [];
async function capture(page, name) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForFunction(() => window.scrollY === 0);
  await page.screenshot({
    path: path.join(OUT, name),
    fullPage: true,
    animations: "disabled",
    style: "[data-sonner-toaster] { visibility: hidden; }",
  });
}
async function session(browser, role = "PV_MANAGER") {
  const context = await browser.newContext({ viewport: { width: 1512, height: 1050 } });
  await context.addInitScript(
    ({ role }) => {
      localStorage.setItem(
        "mednova.pv.session",
        JSON.stringify({
          id: "ui-reviewer",
          name: "UI Reviewer",
          initials: "UR",
          email: "ui@example.invalid",
          role,
          organisation: "Design preview",
          organizationId: "ui-org",
        }),
      );
    },
    { role },
  );
  await context.route("https://signal-ui.invalid/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const table = url.pathname.split("/").pop();
    const id = url.searchParams.get("id")?.replace(/^eq\./, "");
    const singular = request.headers().accept?.includes("pgrst.object");
    let data = [];
    if (table === "pv_signals") {
      if (request.method() === "PATCH") {
        const patch = request.postDataJSON();
        const index = records.findIndex((record) => record.id === id);
        records[index] = patch.data;
        data = { id };
      } else
        data = id
          ? { data: records.find((record) => record.id === id) }
          : records.map((data) => ({ data }));
    } else if (table === "pv_safety_candidates") data = candidates;
    else if (table === "pv_audit_events") {
      if (request.method() === "POST") audits.push(request.postDataJSON());
    } else if (table === "pv_cases") {
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 500);
      data = cases.slice(offset, offset + limit).map((data) => ({ data }));
    }
    if (singular && Array.isArray(data)) data = data[0] ?? null;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(data),
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.setDefaultNavigationTimeout(120000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return { context, page, errors };
}
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  });
  try {
    const { page, context, errors } = await session(browser);
    await page.goto(`${BASE}/signals`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Signal review", exact: true }).waitFor();
    const assessment = page.getByRole("region", { name: "Signal assessment", exact: true });
    await assessment.getByRole("heading", { name: /Amoxicillin/ }).waitFor();
    await capture(page, "review-desk-desktop.png");
    await assessment.getByRole("button", { name: "Confirm signal", exact: true }).click();
    const rationale = assessment.getByRole("textbox", { name: /Rationale \(required/ });
    await rationale.fill("short");
    assert(
      await assessment.getByRole("button", { name: "Record confirmed decision" }).isDisabled(),
    );
    await rationale.fill("Clinical review supports this assessment.");
    const queue = page.getByRole("region", { name: "Signal queue", exact: true });
    await queue.getByRole("button", { name: /SIG-002/ }).click();
    await queue.getByRole("button", { name: /SIG-001/ }).click();
    assert.equal(await rationale.inputValue(), "Clinical review supports this assessment.");
    await page.getByRole("tab", { name: "Document candidates", exact: true }).click();
    await page.getByText("Document finding requires review", { exact: true }).waitFor();
    await capture(page, "review-desk-documents.png");
    await page.getByPlaceholder("Assessment note").fill("Document reviewed by a human reviewer.");
    assert(await page.getByRole("button", { name: "Promote to potential signal" }).isEnabled());
    await page.getByRole("tab", { name: "Batch & branch clusters", exact: true }).click();
    await page.getByRole("checkbox", { name: "Include non-serious cases" }).check();
    const clustersPanel = page.getByRole("tabpanel", {
      name: "Batch & branch clusters",
      exact: true,
    });
    await clustersPanel.getByRole("link", { name: "CASE-001", exact: true }).first().waitFor();
    await capture(page, "review-desk-clusters.png");
    await page.getByRole("tab", { name: "Signal queue", exact: true }).click();
    assert.equal(await rationale.inputValue(), "Clinical review supports this assessment.");
    await assessment.getByRole("button", { name: "Cancel", exact: true }).click();
    await assessment.getByRole("button", { name: "Edit signal", exact: true }).click();
    assert(
      await assessment.getByRole("textbox", { name: "Signal product", exact: true }).isVisible(),
    );
    await assessment.getByRole("button", { name: "Cancel edit", exact: true }).click();
    assert(
      await assessment.getByRole("textbox", { name: "Original article HTTPS link" }).isVisible(),
    );
    assert(
      await assessment.getByRole("textbox", { name: "Signal monitoring rationale" }).isVisible(),
    );
    assert(await assessment.getByRole("button", { name: "Start review", exact: true }).isVisible());
    await page.getByRole("tab", { name: /^Confirmed / }).click();
    await assessment.getByRole("textbox", { name: "Closure rationale" }).waitFor();
    assert(
      await assessment
        .getByText("Assessment supports a confirmed signal.", { exact: true })
        .isVisible(),
    );
    await page.getByRole("tab", { name: /^Monitoring / }).click();
    assert(await assessment.getByRole("button", { name: "Resume review" }).isVisible());
    await page.getByRole("tab", { name: /^Closed / }).click();
    await page.getByRole("tab", { name: /^All / }).click();
    await page.getByRole("textbox", { name: "Search signals" }).fill("SIG-007");
    await assessment
      .getByText("Original decision recorded in the validated line-list Signal Screen.")
      .waitFor();
    assert.equal(
      await assessment.getByRole("button", { name: "Edit signal", exact: true }).count(),
      0,
    );
    await page.getByRole("button", { name: "Clear filter" }).click();
    await assessment
      .getByRole("textbox", { name: "Original article HTTPS link" })
      .fill("https://example.org/source");
    await assessment.getByRole("button", { name: "Save source link" }).click();
    await assessment.getByRole("link", { name: "Open original source", exact: true }).waitFor();
    assert.equal(records[0].literature.sourceUrl, "https://example.org/source");
    await assessment.getByRole("button", { name: "Start review", exact: true }).click();
    await assessment.getByRole("button", { name: "Confirm signal", exact: true }).waitFor();
    await page.waitForFunction(
      () =>
        ![...document.querySelectorAll("#signal-detail button")].some(
          (button) => button.textContent === "Start review" && button.offsetParent,
        ),
    );
    assert.equal(records[0].status, "UNDER_REVIEW");
    await assessment.getByRole("button", { name: "Confirm signal", exact: true }).click();
    await assessment
      .getByRole("textbox", { name: /Rationale \(required/ })
      .fill("Clinical assessment supports confirmation with documented evidence.");
    await assessment.getByRole("button", { name: "Record confirmed decision" }).click();
    await assessment.getByRole("textbox", { name: "Closure rationale" }).waitFor();
    assert.equal(records[0].status, "CONFIRMED");
    assert(audits.some((row) => row.data.action === "SIGNAL_DECIDED"));
    await capture(page, "review-desk-confirmed.png");
    await assessment
      .getByRole("textbox", { name: "Closure rationale" })
      .fill("Assessment and appropriate safety actions have been completed.");
    await assessment.getByRole("button", { name: "Record closure" }).click();
    await assessment.getByText("Recorded closure", { exact: true }).waitFor();
    assert(records[0].closedAt);
    await queue.getByRole("button", { name: /SIG-002/ }).click();
    await assessment
      .getByRole("textbox", { name: "Signal monitoring rationale" })
      .fill("Further evidence is needed before a signal decision can be supported.");
    await assessment.getByRole("button", { name: "Move to monitoring", exact: true }).click();
    await assessment.getByRole("button", { name: "Resume review" }).waitFor();
    assert.equal(records[1].status, "MONITOR");
    await assessment.getByRole("button", { name: "Resume review" }).click();
    await assessment.getByRole("button", { name: "Confirm signal", exact: true }).waitFor();
    await queue.getByRole("button", { name: /SIG-001/ }).click();
    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await capture(page, `review-desk-${width}.png`);
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        `Horizontal overflow at ${width}`,
      );
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await assessment
        .locator(".signal-inspector:visible")
        .evaluate((el) => getComputedStyle(el).animationName),
      "none",
    );
    await page.goto(`${BASE}/signals?reference=SIG-010`, { waitUntil: "domcontentloaded" });
    await assessment.getByRole("heading", { name: /Amoxicillin/ }).waitFor();
    assert(await assessment.getByText("SIG-010", { exact: true }).isVisible());
    assert.equal(errors.length, 0, errors.join("\n"));
    await context.close();
    records[0].status = "POTENTIAL";
    delete records[0].closedAt;
    const viewer = await session(browser, "PV_COORDINATOR");
    await viewer.page.goto(`${BASE}/signals`, { waitUntil: "domcontentloaded" });
    const viewerAssessment = viewer.page.getByRole("region", {
      name: "Signal assessment",
      exact: true,
    });
    await viewerAssessment.getByRole("heading", { name: /Amoxicillin/ }).waitFor();
    assert.equal(
      await viewer.page.getByRole("button", { name: "Rerun signal detection" }).count(),
      0,
    );
    assert.equal(
      await viewerAssessment.getByRole("button", { name: "Confirm signal", exact: true }).count(),
      0,
    );
    assert(
      await viewerAssessment.getByRole("button", { name: "Start review", exact: true }).isVisible(),
    );
    await viewer.context.close();
    console.log(
      "PASS: desktop/tablet/mobile, no overflow, search/status/deep links, draft retention, source repair, review start, confirmation with audit event, closure, monitoring/resume, candidate controls, cluster case links, reduced motion and role gating. Isolated fixtures only.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
