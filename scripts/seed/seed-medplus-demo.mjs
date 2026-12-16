// Adds a coherent set of Oxus Pharma demo cases to the MAIN organisation's staff
// workspace, so every staff screen has something to show (Oxus portfolio,
// Dec 2026). Additive and re-runnable: rows are upserted by fixed ids
// (MN-2026-9001xx); nothing existing is deleted. Fictitious patients,
// initials only.
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/seed/seed-medplus-demo.mjs
const url = process.env.SUPABASE_URL.replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const H = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const SLUG = process.env.ORG_SLUG || "safety-insight-hub-demo-7e394b";

const STEPS = ["INTAKE", "TRIAGE", "CODING", "REVIEW", "QC", "REGULATORY_READY", "CLOSED"];
const stateFor = (step) =>
  Object.fromEntries(STEPS.map((s, i) => [s, i < STEPS.indexOf(step) ? "COMPLETED" : s === step ? "CURRENT" : "PENDING"]));
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const MEDDRA = "29.1";
const coded = (term, code) => ({ term, code, dictionary: "MedDRA", dictionaryVersion: MEDDRA, acceptedBy: "Coordinator", acceptedAt: "2026-10-30T10:00:00Z" });

// id, product, catalog id, reaction (reported), MedDRA (if coded), seriousness, criteria, outcome,
// received, step, channel, branch, batch, patient, reporter, narrative, extras
const CASES = [
  { n: 101, product: "Artesunate 100 mg + Amodiaquine 270 mg Tablets", pid: "drug-oxus-aa-100-270", reaction: "Itchy rash on arms and chest", meddra: null,
    ser: "NON_SERIOUS", crit: [], outcome: "RECOVERING", recv: "2026-10-20", step: "CODING", channel: "BRANCH", branch: "Lekki Phase 1",
    batch: "OX-AA-2609A", pat: ["F", "34", "A.O."], rep: ["Pharm. Adaeze Okafor", "Pharmacist"],
    narrative: "A 34-year-old woman developed an itchy rash on her arms and chest two days after starting Artesunate 100 mg + Amodiaquine 270 mg tablets (batch OX-AA-2609A) bought at the Lekki Phase 1 branch. She stopped the tablets; the rash was improving at the time of report." },
  { n: 102, product: "Dolutegravir 50 mg Tablets", pid: "drug-oxus-dolutegravir-50", reaction: "Urticaria", meddra: coded("Urticaria", "10046735"),
    ser: "SERIOUS", crit: ["Caused or prolonged hospitalisation"], outcome: "RECOVERED", recv: "2026-10-24", step: "REVIEW", channel: "BRANCH", branch: "Lekki Phase 1",
    batch: "OX-DTG-2609A", pat: ["M", "52", "K.B."], rep: ["Pharm. Adaeze Okafor", "Pharmacist"],
    narrative: "A 52-year-old man had widespread urticaria within hours of taking Dolutegravir 50 mg tablets (batch OX-DTG-2609A) and was admitted overnight for antihistamines and observation. He recovered fully. No previous drug allergy." },
  { n: 103, product: "Abacavir 600 mg / Lamivudine 300 mg Tablets", pid: "drug-oxus-abacavir-lamivudine", reaction: "Swelling of the lips and face", meddra: null,
    ser: "SERIOUS", crit: ["Life-threatening"], outcome: "RECOVERING", recv: "2026-10-28", step: "TRIAGE", channel: "BRANCH", branch: "Lekki Phase 1",
    batch: "OX-ABC-LAM-2609A", pat: ["F", "27", "T.E."], rep: ["Pharm. Adaeze Okafor", "Pharmacist"], narrative: "" },
  { n: 104, product: "Artesunate 25 mg + Amodiaquine 67.5 mg Tablets", pid: "drug-oxus-aa-25-675", reaction: "Nausea", meddra: coded("Nausea", "10028813"),
    ser: "NON_SERIOUS", crit: [], outcome: "RECOVERED", recv: "2026-09-15", step: "REGULATORY_READY", channel: "ECOMMERCE", branch: "",
    batch: "OX-AA-2507", pat: ["F", "41", "N.U."], rep: ["Online customer", "Consumer"],
    narrative: "An online customer reported nausea after taking Artesunate 25 mg + Amodiaquine 67.5 mg tablets on an empty stomach. The nausea settled the same day after she took the next dose with food." },
  { n: 105, product: "Artesunate 50 mg + Amodiaquine 135 mg Tablets", pid: "drug-oxus-aa-50-135", reaction: "Stomach pain and heartburn", meddra: null,
    ser: "NON_SERIOUS", crit: [], outcome: "RECOVERING", recv: "2026-10-10", step: "CODING", channel: "CUSTOMER_SERVICE", branch: "",
    batch: "OX-AA-2604", pat: ["M", "60", "S.A."], rep: ["Customer service line", "Consumer"], narrative: "" },
  { n: 106, product: "Dolutegravir 50 mg / Lamivudine 300 mg / Tenofovir Disoproxil Fumarate 300 mg Tablets", pid: "drug-oxus-dolutegravir-lamivudine-tenofovir", reaction: "Tendonitis", meddra: coded("Tendonitis", "10043255"),
    ser: "SERIOUS", crit: ["Persistent or significant disability/incapacity"], outcome: "NOT_RECOVERED", recv: "2026-10-02", step: "REVIEW", channel: "BRANCH", branch: "Ikeja City Mall",
    batch: "OX-DLT-LAM-TDF-2603", pat: ["M", "67", "O.F."], rep: ["Pharm. Tunde Bakare", "Pharmacist"],
    narrative: "A 67-year-old man developed painful swelling of the right Achilles tendon on day 5 of Dolutegravir/Lamivudine/Tenofovir treatment. The medicine was stopped; he was still limping at follow-up." },
  { n: 107, product: "Rifampicin 150 mg + Isoniazid 75 mg + Pyrazinamide 400 mg + Ethambutol 275 mg Tablets USP", pid: "drug-oxus-rhze", reaction: "Diarrhoea", meddra: coded("Diarrhoea", "10012735"),
    ser: "NON_SERIOUS", crit: [], outcome: "RECOVERED", recv: "2026-10-30", step: "TRIAGE", channel: "REPORTING_LINK", branch: "Surulere",
    batch: "OX-RHZE-2609B", pat: ["F", "8", "B.I."], rep: ["Parent (via reporting link)", "Consumer"], narrative: "" },
  { n: 108, product: "Dolutegravir 50 mg Tablets", pid: "drug-oxus-dolutegravir-50", reaction: "Headache", meddra: null,
    ser: "NON_SERIOUS", crit: [], outcome: "RECOVERED", recv: "2026-08-05", step: "TRIAGE", channel: "WHATSAPP", branch: "",
    batch: "OX-DTG-2601", pat: ["M", "45", "C.N."], rep: ["WhatsApp reporter", "Consumer"], narrative: "" },
  { n: 109, product: "Rifampicin 150 mg + Isoniazid 75 mg + Pyrazinamide 400 mg + Ethambutol 275 mg Tablets USP", pid: "drug-oxus-rhze", reaction: "Raised liver enzymes", meddra: coded("Hepatic enzyme increased", "10060795"),
    ser: "SERIOUS", crit: ["Caused or prolonged hospitalisation"], outcome: "RECOVERING", recv: "2026-10-15", step: "CODING", channel: "BRANCH", branch: "Surulere",
    batch: "OX-RHZE-2609A", pat: ["F", "58", "R.A."], rep: ["Pharm. Ngozi Eze", "Pharmacist"],
    narrative: "A 58-year-old woman taking Rifampicin/Isoniazid/Pyrazinamide/Ethambutol tablets for tuberculosis was admitted with raised liver enzymes. The medicine was stopped and she is improving." },
];

function caseRow(c) {
  const id = `MN-2026-900${c.n}`;
  const window = c.ser === "SERIOUS" ? 15 : 90;
  const data = {
    id, flags: c.ser === "SERIOUS" ? ["EXPEDITED"] : [], source: "MANUAL",
    dueDate: addDays(c.recv, window), outcome: c.outcome,
    patient: { age: c.pat[1], sex: c.pat[0] === "F" ? "FEMALE" : "MALE", weightKg: "", identifier: c.pat[2], medicalHistory: "" },
    product: c.product, ...(c.pid ? { productId: c.pid } : {}),
    priority: c.ser === "SERIOUS" ? "HIGH" : "MEDIUM", reaction: c.reaction,
    reporter: { name: c.rep[0], contact: "", country: "Nigeria", qualification: c.rep[1], consentToContact: true },
    narrative: c.narrative,
    reactions: [{ outcome: c.outcome, codedTerm: c.meddra, onsetDate: addDays(c.recv, -2), reportedTerm: c.reaction }],
    assignedTo: "Coordinator", seriousness: c.ser, receivedDate: c.recv, workflowStep: c.step, workflowState: stateFor(c.step),
    dynamicFields: [], intakeChannel: c.channel, ...(c.branch ? { branch: c.branch } : {}),
    suspectProducts: [{ dose: "", route: "Oral", action: "", expiryDate: "", indication: "", batchNumber: c.batch, reportedName: c.product, therapyStart: addDays(c.recv, -4) }],
    followUpRequests: [], patientIdentifier: c.pat[2], concomitantMedicines: [], reportedSeriousnessCriteria: c.crit,
    ...(c.forwards ? { holderForwards: c.forwards } : {}),
    ...(c.unlisted ? { unlistedProduct: true, reportedHolder: "" } : {}),
  };
  return { id, data };
}

const post = async (table, rows, conflict = "id") => {
  const r = await fetch(`${url}/rest/v1/${table}?on_conflict=${conflict}`, {
    method: "POST",
    headers: { ...H, Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(rows),
  });
  if (!r.ok) throw new Error(`${table}: ${r.status} ${await r.text()}`);
};

const [org] = await (await fetch(`${url}/rest/v1/organizations?slug=eq.${SLUG}&select=id,name`, { headers: H })).json();
if (!org) throw new Error("organisation not found");
const rows = CASES.map(caseRow);
await post("pv_cases", rows.map((r) => ({ id: r.id, organization_id: org.id, data: r.data })));
console.log(`cases: ${rows.length} upserted into ${org.name}`);

// Coding: pending MedDRA suggestions on the uncoded cases (shown with
// Accept / Reject / Choose another term); accepted ones on the coded cases.
const SUG = [
  [101, "Itchy rash on arms and chest", "Rash pruritic", "10037884", "FUZZY", 0.75, "PENDING"],
  [103, "Swelling of the lips and face", "Swelling face", "10042682", "FUZZY", 0.75, "PENDING"],
  [105, "Stomach pain and heartburn", "Dyspepsia", "10013946", "FUZZY", 0.75, "PENDING"],
  [108, "Headache", "Headache", "10019211", "EXACT", 0.98, "PENDING"],
  [102, "Urticaria", "Urticaria", "10046735", "EXACT", 0.98, "ACCEPTED"],
  [104, "Nausea", "Nausea", "10028813", "EXACT", 0.98, "ACCEPTED"],
  [106, "Tendonitis", "Tendonitis", "10043255", "EXACT", 0.98, "ACCEPTED"],
  [107, "Diarrhoea", "Diarrhoea", "10012735", "EXACT", 0.98, "ACCEPTED"],
  [109, "Raised liver enzymes", "Hepatic enzyme increased", "10060795", "FUZZY", 0.75, "ACCEPTED"],
];
await post(
  "pv_coding_suggestions",
  SUG.map(([n, verbatim, term, code, matchType, confidence, status]) => {
    const caseId = `MN-2026-900${n}`;
    const id = `cs-demo-${n}`;
    return {
      id: `${caseId}:${id}`,
      case_id: caseId,
      organization_id: org.id,
      data: {
        id, sourceText: verbatim, kind: "REACTION", term, code, dictionary: "MedDRA", dictionaryVersion: MEDDRA, matchType, confidence, status,
        evidence: matchType === "EXACT" ? `"${verbatim}" is the MedDRA term ${term} (${code}).` : `Closest MedDRA term for "${verbatim}": ${term} (${code}). Check it, or choose another term.`,
      },
    };
  }),
);
console.log(`coding suggestions: ${SUG.length}`);

// Follow-ups: one open, one overdue, one answered.
const FU = [
  ["fu-demo-103", 103, "OPEN", "WHATSAPP", "2026-10-29T09:00:00Z", "2026-11-05T09:00:00Z", "Please confirm the batch number on the pack and whether the swelling has gone down."],
  ["fu-demo-105", 105, "OPEN", "PHONE", "2026-10-12T11:00:00Z", "2026-10-19T11:00:00Z", "Please tell us the dose taken and whether the customer also takes other painkillers."],
  ["fu-demo-106", 106, "ANSWERED", "EMAIL", "2026-10-03T10:00:00Z", "2026-10-10T10:00:00Z", "Please confirm the start date and indication for ciprofloxacin."],
];
await post(
  "pv_follow_ups",
  FU.map(([id, n, status, channel, requestedAt, dueAt, info]) => ({
    id,
    organization_id: org.id,
    case_id: `MN-2026-900${n}`,
    data: { id, caseId: `MN-2026-900${n}`, status, channel, requestedAt, dueAt, requestedBy: "Coordinator", requestedInformation: info, ...(status === "ANSWERED" ? { answeredAt: "2026-10-06T14:00:00Z", response: "Started 27 Sept for a urinary tract infection, 500 mg twice daily." } : {}) },
  })),
);
console.log(`follow-ups: ${FU.length}`);
