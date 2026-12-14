// Additive, repeatable seed restricted to its own synthetic demonstration tenant.
// Never seed or rename the organisation used by the older demo accounts.
import pg from "../../e2e/node_modules/pg/lib/index.js";
import { randomUUID } from "node:crypto";
import { demoCaseDetails } from "../../src/services/demo/dataset.ts";
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SERVICE_ROLE_KEY;
if (!url || !key || !process.env.DATABASE_URL)
  throw new Error("Database configuration is required.");
const db = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});
const slug = "pharma-demo";
const orgName = "MedNova Pharma Demo (synthetic data only)";
const staff = [
  ["field", "FIELD_ASSOCIATE", "Demo Field Associate"],
  ["coordinator", "PV_COORDINATOR", "Demo PV Coordinator"],
  ["manager", "PV_MANAGER", "Demo PV Manager"],
];
const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const stamp = new Date().toISOString();
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
async function auth(method, path, body) {
  const r = await fetch(`${url}/auth/v1${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Demo account setup failed (${r.status}).`);
  return r.json();
}
try {
  await db.connect();
  let org = (await db.query("select id,name from organizations where slug=$1", [slug])).rows[0];
  if (org && org.name !== orgName)
    throw new Error("This slug is not the synthetic presentation tenant.");
  if (!org)
    org = (
      await db.query(
        "insert into organizations(id,name,slug,invite_code) values($1,$2,$3,$4) returning id,name",
        [randomUUID(), orgName, slug, randomUUID()],
      )
    ).rows[0];
  const ids = {};
  const existing = (await auth("GET", "/admin/users?page=1&per_page=1000")).users;
  for (const [local, role, name] of staff) {
    const email = `${local}@pharma-demo.safetyinsighthub.com`;
    let user = existing.find((u) => u.email === email);
    if (user) {
      const profile = (
        await db.query("select organization_id from profiles where id=$1", [user.id])
      ).rows[0];
      if (profile && profile.organization_id !== org.id)
        throw new Error("A presentation account belongs to another tenant.");
    } else
      user = await auth("POST", "/admin/users", {
        email,
        password: process.env.PHARMA_DEMO_PASSWORD || "demo123",
        email_confirm: true,
        user_metadata: { name },
      });
    await db.query(
      "insert into profiles(id,organization_id,email,full_name,role) values($1,$2,$3,$4,$5) on conflict(id) do update set organization_id=excluded.organization_id,email=excluded.email,full_name=excluded.full_name,role=excluded.role",
      [user.id, org.id, email, name, role],
    );
    ids[local] = user.id;
  }
  await db.query("begin");
  async function insert(table, id, data) {
    // On rerun, preserve decisions people have made while rehearsing.
    if (table === "pv_follow_ups") {
      await db.query(
        "insert into public.pv_follow_ups(id,organization_id,case_id,data) values($1,$2,$3,$4) on conflict(id) do nothing",
        [id, org.id, data.caseId, data],
      );
      return;
    }
    await db.query(
      `insert into public.${table}(id,organization_id,data) values($1,$2,$3) on conflict(id) do nothing`,
      [id, org.id, data],
    );
  }
  const products = [
    ["Artesunate / Amodiaquine", "Artesunate; Amodiaquine", "100 mg / 270 mg"],
    [
      "Rifampicin / Isoniazid / Pyrazinamide / Ethambutol",
      "Rifampicin; Isoniazid; Pyrazinamide; Ethambutol",
      "150 / 75 / 400 / 275 mg",
    ],
    [
      "Dolutegravir / Lamivudine / Tenofovir",
      "Dolutegravir; Lamivudine; Tenofovir disoproxil fumarate",
      "50 / 300 / 300 mg",
    ],
    ["Paracetamol (demo comparator)", "Paracetamol", "500 mg"],
  ];
  for (const [i, [name, activeIngredient, strength]] of products.entries()) {
    await insert("pv_products", `pharma-demo-drug-${i}`, {
      name,
      activeIngredient,
      strength,
      route: "Oral",
      ownBrand: true,
      holder: "Demonstration portfolio (synthetic)",
      psur: { ibd: "2020-01-01", intervalMonths: 12, lastDlp: day(-370) },
    });
    await insert("pv_registrations", `pharma-demo-reg-${i}`, {
      productName: name,
      productId: `pharma-demo-drug-${i}`,
      registrationNumber: `DEMO-ONLY-${i + 1}`,
      holder: "Demonstration portfolio (synthetic)",
      issueDate: day(-1000),
      expiryDate: day(45 + i * 40),
      status: "ACTIVE",
      variations: [],
      commitments: [
        {
          id: `demo-commitment-${i}`,
          description: "Demonstration: review safety monitoring plan",
          dueDate: day(14),
          done: false,
        },
      ],
      notes: "Fictional registration for training. Not an actual marketing authorisation.",
    });
  }
  await insert("pv_branches", "pharma-demo-branch", {
    name: "Demo Lagos Centre",
    code: "DEMO-LAG",
    area: "Lagos (synthetic)",
    focalPerson: "Demo Safety Contact",
    active: true,
  });
  const template = Object.values(demoCaseDetails)[0];
  const steps = ["INTAKE", "TRIAGE", "CODING", "REVIEW", "QC"];
  for (let i = 0; i < 12; i++) {
    const p = i < 4 ? 0 : i < 7 ? 1 : i < 10 ? 2 : 3;
    const reaction = p === 0 ? "Nausea" : p === 1 ? "Rash" : p === 2 ? "Insomnia" : "Headache";
    const id = `PHARMA-DEMO-${String(i + 1).padStart(3, "0")}`;
    const step = steps[i % steps.length];
    const serious = i === 4;
    const data = {
      ...template,
      id,
      patientIdentifier: `SYNTHETIC-${i + 1}`,
      product: products[p][0],
      reaction,
      seriousness: serious ? "SERIOUS" : "NON_SERIOUS",
      outcome: "RECOVERING",
      workflowStep: step,
      assignedTo: "Demo PV Coordinator",
      receivedDate: day(-7 - i),
      dueDate: day((serious ? 15 : 90) - 7 - i),
      priority: serious ? "HIGH" : "MEDIUM",
      flags: [],
      source: i % 2 ? "MANUAL" : "WHATSAPP",
      intakeChannel: i % 2 ? "BRANCH" : "WHATSAPP",
      ...(i % 2 ? { branch: "Demo Lagos Centre" } : { branch: undefined }),
      reporter: {
        name: "Synthetic Reporter",
        qualification: "Pharmacist",
        country: "Nigeria",
        contact: "",
        consentToContact: false,
      },
      patient: {
        identifier: `SYNTHETIC-${i + 1}`,
        age: String(24 + i),
        sex: i % 2 ? "FEMALE" : "MALE",
        medicalHistory: "Synthetic training record",
      },
      suspectProducts: [
        {
          reportedName: products[p][0],
          activeIngredient: products[p][1],
          dose: "As recorded in synthetic source",
          route: "Oral",
          therapyStart: day(-20),
          batchNumber: `DEMO-BATCH-${p + 1}`,
        },
      ],
      reactions: [
        { reportedTerm: reaction, onsetDate: day(-7 - i), outcome: "RECOVERING", codedTerm: null },
      ],
      narrative: `SYNTHETIC TRAINING CASE — not an actual patient or a finding about any company. A fictional adult receiving ${products[p][0]} reported ${reaction.toLowerCase()}. ${serious ? "The fictional patient was admitted to hospital for observation." : "No hospital admission was reported."} Further clinical details are pending.`,
      reportedSeriousnessCriteria: serious ? ["Hospitalisation"] : [],
      followUpRequests: [],
      workflowState: Object.fromEntries(
        ["INTAKE", "TRIAGE", "CODING", "REVIEW", "QC", "REGULATORY_READY", "CLOSED"].map((s, n) => [
          s,
          n < steps.indexOf(step) ? "COMPLETED" : s === step ? "CURRENT" : "PENDING",
        ]),
      ),
    };
    await insert("pv_cases", id, data);
    // Keep the fictional reporting window useful for a rehearsal while
    // preserving coding, workflow and review decisions already made.
    await db.query(
      "update pv_cases set data=jsonb_set(data || jsonb_build_object('receivedDate',$3::text,'dueDate',$4::text),'{reactions,0,onsetDate}',to_jsonb($3::text)) where id=$1 and organization_id=$2",
      [id, org.id, data.receivedDate, data.dueDate],
    );
  }
  await insert("pv_follow_ups", "pharma-demo-followup", {
    id: "pharma-demo-followup",
    caseId: "PHARMA-DEMO-005",
    requestedInformation: "Synthetic example: confirm admission dates and recovery status.",
    requestedBy: "Demo PV Coordinator",
    requestedAt: stamp,
    dueAt: new Date(Date.now() + 3 * 86400000).toISOString(),
    status: "OPEN",
    channel: "EMAIL",
  });
  await insert("pv_signals", "pharma-demo-signal", {
    id: "pharma-demo-signal",
    reference: "DEMO-SIG-001",
    product: products[0][0],
    reaction: "Nausea",
    detectionMethod: "Synthetic training scenario — requires human assessment",
    detectionPeriod: `${day(-30)} to ${day(0)}`,
    caseCount: 4,
    statistic: [],
    supportingCaseIds: [1, 2, 3, 4].map((i) => `PHARMA-DEMO-${String(i).padStart(3, "0")}`),
    status: "POTENTIAL",
  });
  await insert("pv_intake_conversations", "pharma-demo-intake", {
    id: "pharma-demo-intake",
    channel: "WHATSAPP",
    reporterName: "Synthetic Reporter",
    reporterNumberMasked: "Demo contact only",
    lastMessage: "Synthetic example: nausea reported after a medicine dose.",
    lastMessageAt: stamp,
    consent: "GRANTED",
    criteria: { reporter: true, patient: true, product: true, event: true },
    status: "IN_REVIEW",
    messages: [
      {
        id: "demo-msg-1",
        direction: "INBOUND",
        at: stamp,
        body: "SYNTHETIC TRAINING CONVERSATION. A fictional adult reported nausea after Artesunate / Amodiaquine. No actual patient or company report.",
      },
    ],
    extracted: [
      { field: "Patient", value: "Synthetic adult" },
      { field: "Suspect product", value: products[0][0] },
      { field: "Adverse event", value: "Nausea" },
    ],
    missing: [],
  });
  await insert("pv_notifications", "pharma-demo-notice", {
    id: "pharma-demo-notice",
    type: "CODING_REQUIRED",
    title: "Demo case ready for coding",
    body: "Synthetic case PHARMA-DEMO-003 is ready for the coding demonstration.",
    at: stamp,
    read: false,
    link: "/cases/PHARMA-DEMO-003",
  });
  for (let i = 1; i <= 11; i++)
    await db.query(
      "insert into pv_qc_entries(organization_id,kind,reference,title,reviewer_id,processed_on) values($1,'REPORT',$2,$3,$4,$5) on conflict(organization_id,kind,reference) do nothing",
      [
        org.id,
        `DEMO-REPORT-${String(i).padStart(2, "0")}`,
        "Synthetic safety report reference — training only",
        ids.field,
        day(-i),
      ],
    );
  for (let i = 1; i <= 2; i++)
    await db.query(
      "insert into pv_qc_entries(organization_id,kind,reference,title,reviewer_id,processed_on,threshold) values($1,'JOURNAL',$2,$3,$4,$5,2) on conflict(organization_id,kind,reference) do nothing",
      [
        org.id,
        `DEMO-JOURNAL-${i}`,
        "Fictional journal issue for independent re-read training",
        ids.field,
        day(-i),
      ],
    );
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [ids.coordinator]);
  await db.query("select pv_qc_action('SAMPLE_REPORTS','{}')");
  await insert("pv_audit_events", "pharma-demo-seeded", {
    id: "pharma-demo-seeded",
    timestamp: stamp,
    user: "Presentation setup",
    role: "PV_MANAGER",
    action: "SYNTHETIC_WORKSPACE_PREPARED",
    entity: "Organisation",
    entityId: org.id,
    newValue: "Dedicated synthetic pharma training workspace",
    reason: "Presentation preparation; no existing organisation records changed.",
  });
  await db.query("commit");
  console.log(
    "Synthetic pharma workspace ready:",
    slug,
    "— 3 staff accounts, 4 products, 12 cases, branch, registrations, follow-up, signal, intake and QC samples.",
  );
} catch (e) {
  await db.query("rollback").catch(() => {});
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
