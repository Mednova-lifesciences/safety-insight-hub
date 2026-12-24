// Live Sygen audit. Private credentials/results stay in ignored e2e-out/.
// Requires an explicitly authorized audit of the real organization.
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { createClient } = require("@supabase/supabase-js");
const { chromium } = require("playwright");
if (fs.existsSync(path.join(__dirname, "../.env")))
  process.loadEnvFile(path.join(__dirname, "../.env"));
const BASE = process.env.SYGEN_AUDIT_BASE_URL || "https://pv-assist.mednovalife.com";
const ORG = "c62ea8ca-8580-4795-913a-42d220272433";
const OUT = path.resolve(__dirname, "../e2e-out/sygen-audit");
fs.mkdirSync(OUT, { recursive: true });
const stateFile = path.join(OUT, "private-state.json");
const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const results = [];
function save(state) {
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
}
async function setup(provision = false) {
  const { data: org, error } = await admin
    .from("organizations")
    .select("id,name,slug")
    .eq("id", ORG)
    .single();
  if (error || !/sygen/i.test(org?.name || ""))
    throw Error("The live Sygen organization could not be verified.");
  if (fs.existsSync(stateFile)) {
    const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    if (state.org.id !== ORG) throw Error("Audit state belongs to a different organization.");
    return state;
  }
  if (!provision) throw Error("Provision the explicitly authorized Sygen audit accounts first.");
  const state = {
    org,
    run: `SYGEN-AUDIT-${Date.now().toString(36).toUpperCase()}`,
    users: {},
    records: {},
    startedAt: new Date().toISOString(),
  };
  save(state);
  for (const [label, role] of Object.entries({
    manager: "PV_MANAGER",
    coordinator: "PV_COORDINATOR",
    field: "FIELD_ASSOCIATE",
  })) {
    const email = `${state.run.toLowerCase()}.${label}@audit.example.invalid`;
    const password = randomBytes(24).toString("base64url") + "Aa1!";
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name: `${state.run} ${label}` },
    });
    if (error) throw Error(`Could not provision audit ${label}: ${error.message}`);
    state.users[label] = { id: data.user.id, email, password, role };
    save(state);
    const { error: profileError } = await admin
      .from("profiles")
      .insert({
        id: data.user.id,
        organization_id: ORG,
        full_name: `${state.run} ${label}`,
        email,
        role,
      });
    if (profileError) throw Error(`Could not provision audit profile: ${profileError.message}`);
  }
  return state;
}
async function launch() {
  return chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  });
}
async function login(browser, state, role) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(90000);
  await page.goto(`${BASE}/auth`, { waitUntil: "domcontentloaded" });
  await page.locator('input[type="email"]').fill(state.users[role].email);
  await page.locator('input[type="password"]').fill(state.users[role].password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/dashboard", { timeout: 120000 });
  await page.getByRole("heading").first().waitFor();
  if ((page.viewportSize()?.width ?? 1440) >= 768)
    await page
      .getByRole("button", { name: /sygen-audit-/i })
      .first()
      .waitFor();
  await page.waitForFunction(() =>
    [...document.querySelectorAll("input")].every((input) =>
      Object.keys(input).some((key) => key.startsWith("__reactProps$")),
    ),
  );
  return page;
}
async function step(name, fn) {
  const start = Date.now();
  try {
    const value = await fn();
    results.push({ name, status: "PASS", ms: Date.now() - start });
    console.log("PASS", name);
    return value;
  } catch (error) {
    const message = String(error.message)
      .replace(/eyJ[\w.-]+/g, "[redacted-token]")
      .slice(0, 1800);
    results.push({ name, status: "FAIL", ms: Date.now() - start, error: message });
    console.log("FAIL", name, message.slice(0, 220));
    return undefined;
  }
}
async function open(page, route) {
  await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading").first().waitFor();
  if ((page.viewportSize()?.width ?? 1440) >= 768)
    await page
      .getByRole("button", { name: /sygen-audit-/i })
      .first()
      .waitFor();
  await page.waitForFunction(() =>
    [...document.querySelectorAll("input")].every((input) =>
      Object.keys(input).some((key) => key.startsWith("__reactProps$")),
    ),
  );
  if (/\/auth$|sign-in/.test(new URL(page.url()).pathname))
    throw Error("Unexpected sign-in redirect");
  const text = await page.locator("body").innerText();
  if (/Something went wrong|Application error|Unexpected error/i.test(text))
    throw Error(`Application error on ${route}`);
}
async function paged(page, locator) {
  await page.waitForFunction(
    () => !/Loading drug catalog|Loading PSUR|Loading calendar/.test(document.body.innerText),
  );
  for (let index = 0; index < 20; index++) {
    if (await locator.count()) return locator;
    const next = page
      .getByRole("button", { name: "Next", exact: true })
      .filter({ visible: true })
      .first();
    if (!(await next.count()) || !(await next.isEnabled())) break;
    await next.click();
  }
  await locator.waitFor({ timeout: 10000 });
  return locator;
}
async function toast(page, pattern, action, timeout = 90000) {
  await page.evaluate(() => {
    for (const t of document.querySelectorAll("[data-sonner-toast]")) t.dataset.auditSeen = "1";
  });
  await action();
  await page.waitForFunction(
    ({ source, flags }) =>
      [...document.querySelectorAll("[data-sonner-toast]:not([data-audit-seen])")].some((t) =>
        new RegExp(source, flags).test(t.textContent || ""),
      ),
    { source: pattern.source, flags: pattern.flags },
    { timeout },
  );
}
function report(state, phase, extra = {}) {
  const report = {
    phase,
    run: state.run,
    organization: state.org.name,
    baseUrl: BASE,
    finishedAt: new Date().toISOString(),
    results,
    ...extra,
  };
  fs.writeFileSync(path.join(OUT, `${phase}.json`), JSON.stringify(report, null, 2));
  console.log(
    `${phase}: ${results.filter((r) => r.status === "PASS").length} passed; ${results.filter((r) => r.status === "FAIL").length} failed`,
  );
  if (results.some((r) => r.status === "FAIL")) process.exitCode = 1;
}
module.exports = {
  fs,
  path,
  admin,
  BASE,
  ORG,
  OUT,
  setup,
  save,
  launch,
  login,
  open,
  paged,
  step,
  toast,
  report,
};
