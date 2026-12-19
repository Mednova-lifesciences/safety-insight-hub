import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { apiRequest } from "@/services/api/client";
import { psurDrafts, type PsurDraft, type AssessmentProposal } from "@/services/psur/draft/drafts";
import { calculateExposure, coverage, evidenceTasks, monitoringWindows, MONITOR_SOURCES } from "@/services/psur/draft/automation";
import { refreshDraftFacts } from "@/services/psur/draft/refresh";
import { literatureRuns } from "@/services/api/literature-runs";
import { monitoring } from "@/services/api/monitoring";
import { INPUTS, SECTIONS, SECTION_BY_ID } from "@/services/psur/draft/template";

export function PsurEvidencePreparation({draft, organisation, disabled, onSaved, onBusy}: {
  draft: PsurDraft; organisation: string; disabled: boolean; onSaved: (draft:PsurDraft)=>void; onBusy:(busy:boolean)=>void;
}) {
  const [busy,setBusy] = useState(false);
  const [rows,setRows] = useState("");
  const [source,setSource] = useState("");
  const [unit,setUnit] = useState("");
  const [min,setMin] = useState("");
  const [max,setMax] = useState("");
  const [first,setFirst] = useState("");
  const [confirmed,setConfirmed] = useState(false);
  const [replace,setReplace] = useState(false);
  const assessment = draft.assessmentProposals;
  const assessmentCurrent = !!assessment && assessment.snapshotHash === draft.evidenceSnapshot?.immutableHash;
  const today = new Date().toISOString().slice(0,10);
  const windows = monitoringWindows(draft,today);
  const tasks = evidenceTasks(draft,today);
  async function run(fn:()=>Promise<void>) {
    setBusy(true); onBusy(true);
    try { await fn(); }
    catch(e) { toast.error(e instanceof Error ? e.message : "Preparation failed."); }
    finally { setBusy(false); onBusy(false); }
  }
  const blocked = disabled || busy || draft.status !== "DRAFT";
  return <section className="panel space-y-4 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-semibold">Prepare PSUR evidence</h2>
        <p className="text-sm text-muted-foreground">Synchronize approved product documents, safety records and literature. Scientific conclusions and sign-off require review. Existing author text is preserved.</p></div>
      <Button disabled={blocked} onClick={()=>void run(async()=>{
        const loaded = await psurDrafts.loadApprovedInputs(draft.id);
        onSaved(loaded.draft);
        const updated = await refreshDraftFacts(loaded.draft,organisation,true);
        onSaved(updated);
        toast.success("Approved documents and current safety evidence synchronized.");
      })}>{busy?"Preparing…":"Prepare from existing records"}</Button>
    </div>
    <div className="rounded-md border p-3 space-y-2">
      <h3 className="font-medium text-sm">Literature & regulatory monitoring</h3>
      <p className="text-xs text-muted-foreground">Reuse the shared monitoring database. Run missing windows only; results require screening and review before inclusion. Operational sources do not guarantee exhaustive coverage.</p>
      {windows.map((w,i)=>{
        const c = coverage(draft,w);
        return <div key={w.from} className="flex flex-wrap items-center gap-2 text-sm">
          <div className="flex-1"><strong>{i===0?"Reporting interval":"Post-DLP"}</strong> · {w.from} to {w.to}<p className="text-xs text-muted-foreground">{c.runs.length} covering run(s); {c.complete?"all requested sources operational": "unverified: "+c.missing.join(", ")}</p></div>
          <Button size="sm" variant="outline" disabled={blocked || c.complete} onClick={()=>void run(async()=>{
            const response = await monitoring.sync({product_id:draft.productId,product:draft.productName,sources:c.missing.length?c.missing:MONITOR_SOURCES,from_date:w.from,to_date:w.to});
            await literatureRuns.save(draft.productId,draft.productName,response);
            const latest = await psurDrafts.get(draft.id);
            const updated = await refreshDraftFacts(latest,organisation,true);
            onSaved(updated);
            toast.success(response.evidence.length+" results saved to shared Literature Monitoring; review before inclusion.");
          })}>{c.complete?"Covered":"Run missing sources"}</Button>
        </div>;
      })}
      <Button asChild size="sm" variant="link"><Link to="/literature">Open Literature Monitoring to screen results</Link></Button>
    </div>
    <div className="rounded-md border p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium text-sm">Draft scientific assessments</h3><Button size="sm" variant="outline" disabled={blocked || !draft.evidenceSnapshot} onClick={()=>void run(async()=>{
        const snapshot_hash=draft.evidenceSnapshot!.immutableHash;
        const response=await apiRequest<{snapshot_hash:string; updated_at:string; proposals:AssessmentProposal[]}>("/api/ai/psur/draft-assessments",{method:"POST",body:{draft_id:draft.id,snapshot_hash}});
        const latest=await psurDrafts.get(draft.id);
        if (latest.updatedAt!==response.updated_at || latest.evidenceSnapshot?.immutableHash!==response.snapshot_hash) throw new Error("Draft changed while AI was preparing assessments. Refresh and regenerate.");
        const saved=await psurDrafts.update(latest,{assessmentProposals:{snapshotHash:response.snapshot_hash,generatedAt:new Date().toISOString(),proposals:response.proposals}},"Evidence-linked scientific assessment proposals generated; not approved");
        onSaved(saved); toast.success(response.proposals.length+" assessment proposals saved for review.");
      })}>Generate assessment proposals</Button></div>
      <p className="text-xs text-muted-foreground">AI drafts from approved document fields, safety aggregates, signal records and reviewed literature. Proposals never approve themselves; review citations and limitations. Current proposals print in the working draft only.</p>
      {assessment ? <details><summary className="cursor-pointer text-sm">{assessment.proposals.length} proposals · {assessmentCurrent?"current evidence snapshot":"outdated — regenerate"}</summary>
        <div className="mt-2 space-y-3">{assessment.proposals.map(p=>{
          const section=SECTIONS.find(s=>s.inputs.includes(p.key));
          const canApply=assessmentCurrent && !draft.inputs[p.key]?.trim() && !(section && draft.sectionNarratives?.[section.id]?.trim());
          return <div key={p.key} className="rounded border p-3 text-sm"><strong>{INPUTS[p.key].label}</strong><p className="mt-1 whitespace-pre-wrap">{p.narrative}</p><p className="text-xs text-muted-foreground">Sources: {p.sources.map(s=>s.id+" "+(s.title||s.field||s.type)+" ("+s.reference+")").join("; ")}</p>
          <Button size="sm" className="mt-2" variant="outline" disabled={blocked||!canApply} onClick={()=>void run(async()=>{const latest=await psurDrafts.get(draft.id);if(latest.updatedAt!==draft.updatedAt) throw new Error("Draft changed; reload first.");const saved=await psurDrafts.saveInputs(latest,{[p.key]:p.narrative+"\nSources: "+p.sources.map(s=>s.reference).join("; ")});onSaved(saved);toast.success("Proposal copied to author input; section still requires review.");})}>{canApply?"Use in empty author field":"Existing text preserved / proposal stale"}</Button></div>;
        })}</div></details> : null}
    </div>
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer font-medium text-sm">Calculate Nigerian exposure from validated sales</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-muted-foreground">Use Nigerian sales records only. One row per covered calendar-year period, including partial years and confirmed zero-sales periods. Do not extrapolate missing months. Use a consistent unit (mL, tablets, doses, etc.).</p>
        <Label>Sales rows (start date, end date, packs sold, amount per pack)</Label>
        <Textarea value={rows} onChange={e=>setRows(e.target.value)} placeholder="YYYY-MM-DD,YYYY-MM-DD,pack count,amount per pack" rows={4} disabled={blocked}/>
        <Label>Sales source and consumption assumption reference</Label><Input value={source} onChange={e=>setSource(e.target.value)} placeholder="Document / report identifier and basis of course duration" disabled={blocked}/>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><Label>Unit</Label><Input value={unit} onChange={e=>setUnit(e.target.value)} placeholder="e.g. mL" disabled={blocked}/></div>
          <div><Label>Minimum amount per course</Label><Input type="number" value={min} onChange={e=>setMin(e.target.value)} disabled={blocked}/></div>
          <div><Label>Maximum amount per course</Label><Input type="number" value={max} onChange={e=>setMax(e.target.value)} disabled={blocked}/></div>
        </div>
        <Label>Confirmed first marketed date (optional; for cumulative coverage)</Label><Input type="date" value={first} onChange={e=>setFirst(e.target.value)} disabled={blocked}/>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={blocked}/> I verified the sales, coverage, pack sizes and course assumptions against the source.</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={replace} onChange={e=>setReplace(e.target.checked)} disabled={blocked}/> Replace existing exposure inputs (including previously imported document values).</label>
        <Button size="sm" disabled={blocked||!confirmed} onClick={()=>void run(async()=>{
          const calculated = calculateExposure(draft,{rows,source,unit,minUse:Number(min),maxUse:Number(max),firstMarketingDate:first,confirmed});
          const conflicts = Object.entries(calculated).filter(([k,v])=>draft.inputs[k as keyof typeof draft.inputs]?.trim() && draft.inputs[k as keyof typeof draft.inputs]!==v);
          if (conflicts.length && !replace) throw new Error("Existing exposure text would be replaced. Review and explicitly confirm replacement.");
          if (draft.sectionNarratives?.S5?.trim()) throw new Error("Section 5 contains authoritative author prose. Review/remove the override before applying a new calculation.");
          const updated = await psurDrafts.saveInputs(draft,calculated);
          onSaved(updated);toast.success("Exposure estimates added to Section 5 for review.");
        })}>Calculate and apply for review</Button>
      </div>
    </details>
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer font-medium text-sm">Evidence assessment and outstanding actions ({tasks.length} checks)</summary>
      <div className="mt-3 divide-y">{tasks.map(t=><div key={t.section} className="py-2 text-sm"><strong>{SECTION_BY_ID[t.section].number ? "Section "+SECTION_BY_ID[t.section].number+" · " : ""}{t.title}</strong><p className="text-muted-foreground">{t.detail}</p></div>)}</div>
    </details>
  </section>;
}
