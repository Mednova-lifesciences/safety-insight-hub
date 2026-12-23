import type { PsurDraft } from "./drafts";
import type { DraftSectionId, InputKey } from "./template";
import { addDaysIso } from "@/services/api/regulatory-clock";

export const MONITOR_SOURCES = ["pubmed", "europepmc", "openfda_drug", "clinicaltrials", "fda_recalls", "nafdac", "ema", "mhra", "tga", "health_canada"];

export interface DateWindow { from: string; to: string }
export function validDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s;
}
export function monitoringWindows(d: PsurDraft, today: string): DateWindow[] {
  const from = addDaysIso(d.periodStart, 1)!;
  const next = addDaysIso(d.dlp, 1)!;
  return [{ from, to: d.dlp }, ...(next <= today ? [{ from: next, to: today }] : [])];
}
/** Full-range, all requested sources successful; missing/failed sources are not
 * evidence of no findings. A broad historical run can cover a narrower window. */
export function coverage(d: PsurDraft, window: DateWindow) {
  const runs = (d.literatureSearchHistory ?? []).filter(r => r.fromDate && r.toDate && r.fromDate <= window.from && r.toDate >= window.to);
  const successful = new Set(runs.flatMap(r => r.sources.filter(s => /:\s*OPERATIONAL\b/.test(s)).map(s => s.split(":")[0]!.trim().toLowerCase().replace(/[^a-z0-9]/g, ""))));
  const aliases: Record<string,string[]> = { openfda_drug: ["openfdadrug","openfda","openfdadrugadverseevents","fdafaers"], fda_recalls: ["fdarecalls","openfdarecalls","fdadrugrecalls"], health_canada: ["healthcanada"], clinicaltrials: ["clinicaltrials","clinicaltrialsgov"], europepmc: ["europepmc"] };
  const missing = MONITOR_SOURCES.filter(s => !(aliases[s] ?? [s.replace(/[^a-z0-9]/g,"")]).some(n => successful.has(n)));
  return { runs, missing, complete: missing.length === 0 };
}

type SalesRow = { from: string; to: string; packs: number; amount: number };
export interface ExposureRequest {
  rows: string; source: string; unit: string; minUse: number; maxUse: number;
  firstMarketingDate?: string; confirmed: boolean;
}
function checkWindow(rows: SalesRow[], from: string, to: string) {
  const selected = rows.filter(r => r.to >= from && r.from <= to);
  let next = from;
  for (const r of selected) {
    if (r.from !== next || r.to > to) return null;
    next = addDaysIso(r.to, 1)!;
  }
  return next === addDaysIso(to, 1) ? selected : null;
}
export function calculateExposure(d: Pick<PsurDraft,"periodStart"|"dlp">, request: ExposureRequest): Partial<Record<InputKey,string>> {
  const { source, unit, minUse, maxUse, confirmed } = request;
  const from = addDaysIso(d.periodStart, 1)!;
  if (!confirmed || !source.trim() || !unit.trim()) throw new Error("Confirm the source and provide its reference and consumption unit.");
  if (!Number.isFinite(minUse) || !Number.isFinite(maxUse) || minUse <= 0 || maxUse < minUse) throw new Error("Provide a positive, documented minimum and maximum amount per treatment course.");
  if (/[|\r\n]/.test(unit)) throw new Error("Use a simple consumption unit.");
  const rows: SalesRow[] = request.rows.trim().split(/\r?\n/).filter(Boolean).map((line,i) => {
    const [start,end,packs,amount,...extra] = line.split(",").map(v => v.trim());
    if (extra.length || !start || !end || !validDate(start) || !validDate(end) || start > end || !packs || !amount || !/^\d+$/.test(packs) || !Number.isSafeInteger(Number(packs)) || !Number.isFinite(Number(amount)) || Number(amount) <= 0)
      throw new Error("Invalid sales row " + (i+1) + ". Use YYYY-MM-DD,YYYY-MM-DD,packs,amount per pack.");
    if (start.slice(0,4) !== end.slice(0,4) || end > d.dlp) throw new Error("Sales rows must fall within one calendar year and end on or before the DLP.");
    return { from:start,to:end,packs:Number(packs),amount:Number(amount) };
  }).sort((a,b) => a.from.localeCompare(b.from));
  if (rows.some((r,i) => i > 0 && rows[i-1]!.to >= r.from)) throw new Error("Sales periods overlap; remove duplicates before calculation.");
  const interval = checkWindow(rows, from, d.dlp);
  if (!interval) throw new Error("Sales do not exactly cover the reporting period. Supply missing periods (including confirmed zero sales); do not prorate a partial year.");
  const first = request.firstMarketingDate?.trim();
  if (first && (!validDate(first) || first > from)) throw new Error("First marketed date must be a valid date on or before the reporting start.");
  const cum = first ? checkWindow(rows, first, d.dlp) : null;
  const sum = (rs: SalesRow[]) => rs.reduce((n,r)=>n+r.packs*r.amount,0);
  const packSum = (rs: SalesRow[]) => rs.reduce((n,r)=>n+r.packs,0);
  const range = (rs: SalesRow[]) => {
    const n = sum(rs);
    if (!Number.isFinite(n) || !Number.isSafeInteger(Math.ceil(n/minUse))) throw new Error("Sales calculation exceeds the supported numeric range.");
    return Math.floor(n/maxUse).toLocaleString("en-US") + "–" + Math.ceil(n/minUse).toLocaleString("en-US") + " estimated treatment courses";
  };
  const yearRows = [...new Set(interval.map(r=>r.from.slice(0,4)))].map(year => {
    const rs = interval.filter(r=>r.from.startsWith(year));
    return year + " ("+rs[0]!.from+" to "+rs[rs.length-1]!.to+") | "+packSum(rs)+" packs; "+sum(rs)+" "+unit+" | "+range(rs);
  });
  return {
    annualExposureRows: [...yearRows, "Interval total | "+packSum(interval)+" packs; "+sum(interval)+" "+unit+" | "+range(interval)].join("\n"),
    exposureNigeriaInterval: range(interval) + " (sales-based estimate, not unique patients).",
    exposureNigeriaCumulative: cum ? range(cum) + " from confirmed first marketing date "+first+" (not unique patients)." : "[AUTHOR ACTION — provide complete validated sales from first marketing date through the DLP to calculate cumulative exposure.]",
    exposureMethod: "Source: "+source.trim()+". Packs sold × documented amount per pack ("+unit+"); total divided by "+maxUse+" to "+minUse+" "+unit+" per treatment course, rounded outward. Estimates assume all sold units are used; not validated unique patient counts. MAH to verify assumptions, returns, wastage, adherence and repeat use.",
  };
}

export interface EvidenceTask { section: DraftSectionId; title: string; detail: string }
export function evidenceTasks(d: PsurDraft, today: string): EvidenceTask[] {
  const f = d.facts;
  const ev = d.approvedExternalEvidence ?? [];
  const runs = monitoringWindows(d,today).map(w=>({w,c:coverage(d,w)}));
  const pending = f?.signals.filter(s => s.status === "POTENTIAL" || s.status === "UNDER_REVIEW") ?? [];
  const sourced = (keys: InputKey[]) => keys.filter(k=>d.documentEvidence?.some(e=>e.inputKey === k && e.value === d.inputs[k])).length;
  const evidenceList = (id: DraftSectionId) => ev.filter(e=>e.psurSections.includes(id)).map(e=>e.title+" ("+e.publicationDate+", "+e.sourceName+", "+e.internalId+")").join("; ");
  return [
    {section:"S2",title:"Authorisation evidence",detail:f?.registration ? "Local registration "+f.registration.registrationNumber+" is recorded. Verify worldwide marketing/renewal status with Regulatory Affairs." : "Obtain the product-specific registration certificate and confirm marketing/renewal status."},
    {section:"S3",title:"Safety actions",detail:(evidenceList("S3") || "No reviewer-selected safety-action evidence in this snapshot.")+" Confirm MAH actions and regulator correspondence; absence of selected articles is not proof of no actions."},
    {section:"S4",title:"Reference safety information",detail:sourced(["rsiTypeVersion","rsiSummaryRows","rsiReactionRows","rsiFullText"])+" of 4 RSI fields trace to approved document proposals. Compare the approved RSI at interval start and DLP; obtain version history and effective dates. Do not infer no changes from one SmPC."},
    {section:"S5",title:"Exposure",detail:"Use approved sales and pack sizes plus documented consumption assumptions. Confirm complete interval and cumulative coverage; the calculator estimates courses, not unique patients."},
    {section:"S6",title:"Safety database reconciliation",detail:f ? "Saved database: "+f.interval.total+" interval ("+f.interval.serious+" serious, "+f.interval.nonSerious+" non-serious, "+f.interval.unassessed+" unassessed); "+f.cumulative.total+" cumulative cases. Reconcile against MAH and NAFDAC/VigiFlow, including historical and excluded/open cases." : "Refresh the safety database and reconcile against MAH and NAFDAC/VigiFlow."},
    {section:"S7",title:"Clinical studies",detail:(evidenceList("S7") || "No selected clinical-trial evidence in this snapshot.")+" Confirm sponsor trial inventory, completed/ongoing studies and results with Clinical Affairs; a public search cannot establish absence of sponsor studies."},
    {section:"S8",title:"Non-interventional studies",detail:"Confirm MAH study register, post-authorisation studies and any interim/final results; document justified absence if applicable."},
    {section:"S11",title:"Literature and regulatory monitoring",detail:runs.map(({w,c})=>w.from+" to "+w.to+": "+c.runs.length+" covering runs; "+(c.complete?"all required sources operational":"unverified sources: "+c.missing.join(", "))).join(". ")+". "+ev.filter(e=>e.psurSections.includes("S11")).length+" selected literature records. Review relevance and scientific interpretation in Literature Monitoring."},
    {section:"S14",title:"Post-DLP review",detail:(f ? f.lateBreaking.length+" saved post-DLP cases; "+f.signals.filter(s=>s.timing==="AFTER_DLP").length+" post-DLP signal records. " : "")+"Assess material information through the actual report date ("+today+"), including regulator and literature results. MAH must document any submission delay; do not change the DLP automatically."},
    {section:"S15",title:"Signals and candidates",detail:pending.length+" open candidate/under-review records in the saved snapshot (not confirmed signals). "+(pending.map(s=>(s.reference||s.id||"Unreferenced")+" — "+s.reaction+" ("+s.timing+")").join("; ")||"No pending records found.")+" Validate and classify through Signal Review."},
    {section:"S16",title:"Signal and risk assessment",detail:"Assess each relevant signal against applicable RSI, case evidence, approved literature and uncertainty; distinguish post-DLP findings. Evidence: "+(evidenceList("S16")||"no selected external assessments.")},
    {section:"S17",title:"Benefit evidence",detail:"Use approved indications and study evidence; assess effectiveness and limitations separately from safety. "+(evidenceList("S17")||"No selected benefit evidence in this snapshot.")},
    {section:"S18",title:"Integrated benefit-risk",detail:"Integrate approved benefit evidence, characterised risks, exposure, case reconciliation, signal decisions and limitations for each approved indication. QPPV assessment required; no automatic favourable conclusion."},
    {section:"S19",title:"Conclusions and actions",detail:"Assign unresolved findings to MAH/PV owners and due dates. Confirm risk minimisation and regulatory action decisions with the QPPV."},
    {section:"TITLE_PAGE",title:"Final sign-off",detail:"Confirm authorised QPPV identity and obtain their actual dated signature after review; the system must not sign on their behalf."},
  ];
}
