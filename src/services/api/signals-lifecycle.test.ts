import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Signal } from "@/types/pv";
const db = vi.hoisted(() => ({ rows: new Map<string, unknown>(), audit: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({
    select: () => ({
      eq: (_: string, id: string) => ({ maybeSingle: async () => ({data: db.rows.has(id) ? {data:db.rows.get(id)} : null,error:null}) }),
      then: (resolve: (value: unknown) => void) => resolve({data:[...db.rows.values()].map(data=>({data})),error:null}),
    }),
    update: ({data}: {data:Signal}) => ({
      eq: (_: string,id: string) => ({
        eq: (_column:string, previous:string) => ({
          select: () => ({maybeSingle: async ()=> {
            if(JSON.stringify(db.rows.get(id))!==previous) return {data:null,error:null};
            db.rows.set(id,data);
            return {data:{id},error:null};
          }}),
        }),
      }),
    }),
    insert: async ({id,data}: {id:string,data:Signal}) => {db.rows.set(id,data);return {error:null};},
  }) },
}));
vi.mock("./db",()=>({currentActor:()=>({name:"Test PV Manager"}),newId:()=>"new-signal",toJson:(v:unknown)=>v,recordAudit:db.audit}));
import { signals } from "./signals";
const original: Signal = {id:"sig",reference:"SIG-1",productId:"drug",product:"Product",reaction:"Concern",detectionMethod:"Literature monitoring",detectedAt:"2023-01-01",caseCount:0,statistic:[],supportingCaseIds:[],status:"POTENTIAL"};
beforeEach(()=>{db.rows.clear();db.rows.set(original.id,structuredClone(original));db.audit.mockClear();});
describe("signal lifecycle and audit",()=>{
  it("preserves a candidate through monitoring, review, confirmation and separately justified closure",async()=>{
    expect((await signals.dismiss("sig","Continue surveillance with documented reason.")).status).toBe("MONITOR");
    expect((await signals.startReview("sig")).status).toBe("UNDER_REVIEW");
    const confirmed=await signals.decide("sig","CONFIRMED","Evidence supports the validated concern.");
    expect(confirmed.closedAt).toBeUndefined();
    const closed=await signals.close("sig","Assessment completed and actions documented.");
    expect(closed.status).toBe("CONFIRMED");
    expect(closed.closedAt).toBeTruthy();
    expect(closed.detectedAt).toBe(original.detectedAt);
    expect(closed.rationale).toBe(confirmed.rationale);
    expect(closed.closureRationale).toContain("actions documented");
    await expect(signals.close("sig","A second closure is not permitted.")).rejects.toThrow();
    await expect(signals.dismiss("sig","Cannot overwrite a confirmed record.")).rejects.toThrow();
    expect(db.audit).toHaveBeenCalledTimes(4);
  });
  it("requires an assessment and closure rationale",async()=>{
    await expect(signals.decide("sig","CONFIRMED","")).rejects.toThrow();
    await expect(signals.close("sig","Unknown")).rejects.toThrow();
    expect((await signals.get("sig")).status).toBe("POTENTIAL");
  });
  it("includes line-list records in PSUR even when basic case detection excludes them",async()=>{
    db.rows.set("line",{...original,id:"line",source:"LINE_LIST"});
    expect(await signals.list()).toHaveLength(1);
    expect(await signals.listForPsur()).toHaveLength(2);
  });
});
