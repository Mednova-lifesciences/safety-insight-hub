/**
 * Repeatable LOCAL-ONLY Elbe Pharma demonstration seed.
 *
 * This script is deliberately guarded. It accepts only:
 *   ELBE_DEMO_TARGET=local
 * or the explicit authorised deployment mode:
 *   ELBE_DEMO_TARGET=deployed
 *   ELBE_DEMO_DEPLOYED_CONFIRMATION=ELBE-DEMO-AUTHORISED
 *
 * It also requires ELBE_DEMO_ALLOW_WRITE=1.
 *
 * Example for a local Supabase instance:
 *   ELBE_DEMO_TARGET=local ELBE_DEMO_ALLOW_WRITE=1 \
 *   SUPABASE_URL=http://127.0.0.1:54321 \
 *   SUPABASE_SERVICE_ROLE_KEY=<local-service-role-key> \
 *   ELBE_DEMO_PASSWORD=<local-demo-password> \
 *   node scripts/seed/seed-elbe-demo.mjs
 */
import {
  ELBE_BRANCHES,
  ELBE_CASES,
  ELBE_ORGANIZATION,
  ELBE_PRODUCTS,
  ELBE_REGISTRATIONS,
  ELBE_SIGNALS,
} from "./elbe-demo-data.mjs";

if (process.argv.includes("--dry-run")) {
  console.log(`Organization: ${ELBE_ORGANIZATION.name}`);
  console.log(`Slug: ${ELBE_ORGANIZATION.slug}`);
  console.log(`Products: ${ELBE_PRODUCTS.length}`);
  console.log(`Registrations: ${ELBE_REGISTRATIONS.length}`);
  console.log(`Branches: ${ELBE_BRANCHES.length}`);
  console.log(`Synthetic cases: ${ELBE_CASES.length}`);
  console.log(`Synthetic signals: ${ELBE_SIGNALS.length}`);
  process.exit(0);
}

const target = (process.env.ELBE_DEMO_TARGET || "").toLowerCase();
const allowWrite = process.env.ELBE_DEMO_ALLOW_WRITE === "1";
const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const password = process.env.ELBE_DEMO_PASSWORD || "demo123";
const deployedConfirmation = process.env.ELBE_DEMO_DEPLOYED_CONFIRMATION;

if (!["local", "deployed"].includes(target) || !allowWrite) {
  throw new Error("Refusing to run: set ELBE_DEMO_TARGET=local or deployed and ELBE_DEMO_ALLOW_WRITE=1.");
}
if (target === "deployed") {
  if (deployedConfirmation !== "ELBE-DEMO-AUTHORISED") {
    throw new Error("Refusing deployed write: explicit ELBE_DEMO_DEPLOYED_CONFIRMATION is required.");
  }
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(?:\/|$)/i.test(url)) {
    throw new Error("Refusing deployed write: SUPABASE_URL resolves to a local target.");
  }
}
if (!url || !key) {
  throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for the target.");
}
if (target === "local" && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(?:\/|$)/i.test(url)) {
  throw new Error("Refusing to run: SUPABASE_URL is not an explicit local URL.");
}
if (!password) {
  throw new Error("Set ELBE_DEMO_PASSWORD for local demonstration accounts.");
}

const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  "Content-Type": "application/json",
};

async function request(path, options = {}) {
  const response = await fetch(`${url}${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) },
  });
  if (!response.ok) {
    throw new Error(`${options.method || "GET"} ${path}: ${response.status} ${await response.text()}`);
  }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function getOrganization() {
  const rows = await request(
    `/rest/v1/organizations?slug=eq.${encodeURIComponent(ELBE_ORGANIZATION.slug)}&select=id,name,slug`,
  );
  if (rows.length > 1) throw new Error("Elbe slug is not unique.");
  if (rows.length === 1) {
    if (rows[0].name !== ELBE_ORGANIZATION.name) {
      throw new Error("Elbe slug belongs to a differently named organization.");
    }
    return rows[0];
  }
  const created = await request("/rest/v1/organizations", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      name: ELBE_ORGANIZATION.name,
      slug: ELBE_ORGANIZATION.slug,
      invite_code: ELBE_ORGANIZATION.inviteCode,
    }),
  });
  return created[0];
}

async function upsert(table, rows, conflict = "id") {
  if (rows.length === 0) return;
  await request(`/rest/v1/${table}?on_conflict=${encodeURIComponent(conflict)}`, {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(rows),
  });
}

const organization = await getOrganization();

async function provisionDemoAccounts() {
  const accountRows = await request("/auth/v1/admin/users?page=1&per_page=1000");
  const existingUsers = new Map(
    (accountRows.users || [])
      .filter((user) => user.email)
      .map((user) => [user.email.toLowerCase(), user]),
  );
  const accounts = [
    { email: "manager@elbe-demo.local", name: "Elbe Demo PV Manager", role: "PV_MANAGER" },
    { email: "coordinator@elbe-demo.local", name: "Elbe Demo PV Coordinator", role: "PV_COORDINATOR" },
    { email: "field@elbe-demo.local", name: "Elbe Demo Field Associate", role: "FIELD_ASSOCIATE" },
  ];

  for (const account of accounts) {
    let existing = existingUsers.get(account.email);
    if (existing) {
      await request(`/auth/v1/admin/users/${existing.id}`, {
        method: "PUT",
        body: JSON.stringify({
          password,
          email_confirm: true,
          user_metadata: { name: account.name, elbe_demo: true },
        }),
      });
    } else {
      existing = await request("/auth/v1/admin/users", {
        method: "POST",
        body: JSON.stringify({
          email: account.email,
          password,
          email_confirm: true,
          user_metadata: { name: account.name, elbe_demo: true },
        }),
      });
      existingUsers.set(account.email, existing);
    }

    await request("/rest/v1/profiles", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        id: existing.id,
        organization_id: organization.id,
        full_name: account.name,
        email: account.email,
        role: account.role,
      }),
    });
  }
}

await provisionDemoAccounts();

await upsert(
  "pv_products",
  ELBE_PRODUCTS.map((product) => ({
    id: product.id,
    organization_id: organization.id,
    data: {
      name: product.name,
      activeIngredient: product.activeIngredient,
      strength: product.strength,
      doseUnit: product.doseUnit,
      route: product.route,
      holder: product.holder,
      manufacturer: product.manufacturer,
      ownBrand: product.ownBrand,
      verificationStatus: product.verificationStatus,
      indication: product.indication,
      dosageForm: product.dosageForm,
      sourceUrl: product.sourceUrl,
      psur: {
        ibdUnavailableReason: "SYNTHETIC DEMONSTRATION — no verified IBD supplied",
        intervalMonths: 12,
        manualPeriod: {
          startDate: "2025-01-01",
          dlp: "2025-12-31",
          rationale: "Synthetic demonstration schedule; no verified regulatory IBD or DLP.",
        },
      },
    },
  })),
);

await upsert(
  "pv_product_search_profiles",
  ELBE_PRODUCTS.map((product) => ({
    id: `elbe-demo-profile-${product.id}`,
    organization_id: organization.id,
    product_id: product.id,
    product_type: "PHARMACEUTICAL",
    profile: {
      productId: product.id,
      productType: "PHARMACEUTICAL",
      brandNames: [product.name],
      registeredName: product.name,
      genericName: product.activeIngredient,
      inn: "",
      activeIngredients: product.activeIngredient.split(",").map((value) => value.trim()),
      combinationIngredients: product.activeIngredient.includes(",")
        ? product.activeIngredient.split(",").map((value) => value.trim())
        : [],
      saltForms: [],
      synonyms: product.synonyms,
      previousNames: [],
      manufacturer: product.manufacturer,
      legalManufacturer: "",
      marketingAuthorizationHolder: product.holder,
      distributors: [],
      dosageForm: product.dosageForm,
      strength: product.strength,
      route: product.route,
      formulation: "",
      regulatoryJurisdiction: "Nigeria",
      registrationNumbers: [],
      missingInformation: ["Verified manufacturer", "NAFDAC registration number", "Verified IBD"],
    },
    version: 1,
    status: "ACTIVE",
    missing_required_information: ["Verified manufacturer", "NAFDAC registration number", "Verified IBD"],
  })),
);

await upsert(
  "pv_product_identifiers",
  ELBE_PRODUCTS.map((product) => ({
    id: `elbe-demo-id-${product.id}`,
    organization_id: organization.id,
    product_id: product.id,
    identifier_type: "OFFICIAL_PRODUCT_PAGE",
    value: product.sourceUrl,
    jurisdiction: "Nigeria",
    source: "Elbe Pharma official website",
    verification_status: "VERIFIED",
    active: true,
  })),
);

await upsert(
  "pv_registrations",
  ELBE_REGISTRATIONS.map((registration) => ({
    id: registration.id,
    organization_id: organization.id,
    data: registration,
  })),
);

await upsert(
  "pv_branches",
  ELBE_BRANCHES.map((branch) => ({
    id: branch.id,
    organization_id: organization.id,
    data: branch,
  })),
);

const steps = ["INTAKE", "TRIAGE", "CODING", "REVIEW", "QC", "REGULATORY_READY", "CLOSED"];
function workflowState(step) {
  return Object.fromEntries(
    steps.map((stage, index) => [
      stage,
      index < steps.indexOf(step)
        ? "COMPLETED"
        : index === steps.indexOf(step)
          ? "CURRENT"
          : "PENDING",
    ]),
  );
}

await upsert(
  "pv_cases",
  ELBE_CASES.map((c, index) => ({
    id: c.id,
    organization_id: organization.id,
    data: {
      id: c.id,
      patientIdentifier: c.patient[2],
      product: c.product,
      productId: c.productId,
      reaction: c.reaction,
      seriousness: c.seriousness,
      outcome: c.outcome,
      workflowStep: c.step,
      assignedTo: "Elbe Demo Coordinator",
      receivedDate: `2026-12-${String(1 + index).padStart(2, "0")}`,
      dueDate: `2027-01-${String(5 + index).padStart(2, "0")}`,
      priority: c.seriousness === "SERIOUS" ? "HIGH" : "MEDIUM",
      flags: c.seriousness === "SERIOUS" ? ["EXPEDITED"] : [],
      source: "MANUAL",
      intakeChannel: "BRANCH",
      branch: c.branch,
      patient: { identifier: c.patient[2], age: c.patient[1], sex: c.patient[0] === "F" ? "FEMALE" : "MALE", weightKg: "", medicalHistory: "" },
      reporter: { name: "Synthetic Demo Reporter", qualification: "Not stated", country: "Nigeria", contact: "", consentToContact: true },
      narrative: c.narrative,
      suspectProducts: [{ reportedName: c.product, dose: "", route: "", indication: "", therapyStart: "", action: "", batchNumber: c.batch, expiryDate: "" }],
      reactions: [{ reportedTerm: c.reaction, onsetDate: `2026-11-${String(20 + index).padStart(2, "0")}`, outcome: c.outcome, codedTerm: null }],
      reportedSeriousnessCriteria: c.seriousness === "SERIOUS" ? ["Demonstration: seriousness criterion requiring human review"] : [],
      followUpRequests: [],
      concomitantMedicines: [],
      workflowState: workflowState(c.step),
      syntheticDemo: true,
    },
  })),
);

await upsert(
  "pv_signals",
  ELBE_SIGNALS.map((signal) => ({
    id: signal.id,
    organization_id: organization.id,
    data: {
      ...signal,
      statistic: [],
      reviewer: null,
      decidedAt: null,
      syntheticDemo: true,
    },
  })),
);

await upsert(
  "pv_follow_ups",
  [
    {
      id: "elbe-demo-followup-004",
      organization_id: organization.id,
      case_id: "ELBE-DEMO-004",
      data: {
        id: "elbe-demo-followup-004",
        caseId: "ELBE-DEMO-004",
        status: "OPEN",
        channel: "PHONE",
        requestedAt: "2026-12-05T09:00:00Z",
        dueAt: "2026-12-12T09:00:00Z",
        requestedBy: "Elbe Demo Coordinator",
        requestedInformation: "SYNTHETIC DEMO: confirm onset date and whether tinnitus has resolved.",
      },
    },
  ],
);

await upsert(
  "pv_notifications",
  [
    {
      id: "elbe-demo-notification-cases",
      organization_id: organization.id,
      data: {
        id: "elbe-demo-notification-cases",
        type: "CASE_ASSIGNED",
        title: "SYNTHETIC DEMO: 10 Elbe demonstration cases are ready",
        body: "Review the Elbe organisation's synthetic ICSR demonstration dataset.",
        at: "2026-12-17T09:00:00Z",
        read: false,
        link: "/cases",
      },
    },
  ],
);

await upsert(
  "pv_audit_events",
  [
    {
      id: "elbe-demo-audit-seed",
      organization_id: organization.id,
      occurred_at: "2026-12-17T09:00:00Z",
      data: {
        id: "elbe-demo-audit-seed",
        timestamp: "2026-12-17T09:00:00Z",
        user: "Elbe Demo Provisioning",
        role: "PV_MANAGER",
        action: "DEMO_DATA_PROVISIONED",
        entity: "Organization",
        entityId: organization.id,
        previousValue: null,
        newValue: "Synthetic Elbe presentation dataset created",
        reason: "Local-only repeatable demonstration seed",
      },
    },
  ],
);

console.log(`Elbe local demo organization: ${organization.name}`);
console.log(`Elbe local demo organisation ID: ${organization.id}`);
