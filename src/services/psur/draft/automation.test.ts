import { describe, expect, it } from "vitest";
import { calculateExposure, coverage, evidenceTasks, monitoringWindows } from "./automation";
import { buildDraftFacts, type CaseRecord } from "./facts";
import type { PsurDraft } from "./drafts";
const draft = { id:"d",productId:"p",productName:"Independent tablet",periodStart:"2023-12-31",dlp:"2024-01-31",intervalMonths:1,status:"DRAFT",inputs:{},sections:{},createdAt:"",updatedAt:"",createdBy:"x" } as PsurDraft;
const req={ rows:"2024-01-01,2024-01-31,100,20",source:"Synthetic verified sales and course record",unit:"tablets",minUse:10,maxUse:20,confirmed:true,firstMarketingDate:"2024-01-01"};
describe("product-independent PSUR preparation",()=>{
 it("calculates exact tablet and liquid exposure using verified inputs",()=>{
  const t=calculateExposure(draft,req);
  expect(t.exposureNigeriaInterval).toContain("100–200");
  expect(t.exposureNigeriaCumulative).toContain("100–200");
  const liquid=calculateExposure({...draft,periodStart:"2023-12-31"},{...req,unit:"mL",rows:"2024-01-01,2024-01-31,100,100",minUse:50,maxUse:100});
  expect(liquid.exposureNigeriaInterval).toContain("100–200");
  expect(liquid.annualExposureRows).toContain("10000 mL");
 });
 it("rejects missing January dates, overlaps, unverified assumptions and unsupported cumulative coverage",()=>{
  expect(()=>calculateExposure(draft,{...req,rows:"2024-01-01,2024-01-30,100,20"})).toThrow(/exactly cover/);
  expect(()=>calculateExposure(draft,{...req,rows:req.rows+"\n"+req.rows})).toThrow(/overlap/);
  expect(()=>calculateExposure(draft,{...req,confirmed:false})).toThrow();
  expect(calculateExposure(draft,{...req,firstMarketingDate:"2023-01-01"}).exposureNigeriaCumulative).toContain("AUTHOR ACTION");
 });
 it("separates interval and late-breaking windows and refuses to equate failed search with no findings",()=>{
  const windows=monitoringWindows(draft,"2026-12-19");
  expect(windows).toEqual([{from:"2024-01-01",to:"2024-01-31"},{from:"2024-02-01",to:"2026-12-19"}]);
  const d={...draft,literatureSearchHistory:[{runId:"r",query:"x",completedAt:"2026-12-19",fromDate:"2024-01-01",toDate:"2024-01-31",sources:["PubMed: OPERATIONAL (0 retrieved)","NAFDAC: ERROR (0 retrieved)"],retrieved:0}]};
  expect(coverage(d,windows[0]!).missing).not.toContain("pubmed");
  expect(coverage(d,windows[0]!).missing).toContain("nafdac");
  expect(coverage(d,windows[1]!).runs).toHaveLength(0);
  expect(evidenceTasks(d,"2026-12-19").find(t=>t.section==="S18")?.detail).toContain("no automatic favourable conclusion");
 });
 it("counts each unique MedDRA reaction once per case and excludes same-name unrelated ID",()=>{
  const case1={id:"c",productId:"p",product:"Independent tablet",receivedDate:"2024-01-05",workflowStep:"CLOSED",seriousness:"SERIOUS",outcome:"RECOVERED",reaction:"Rash",reactions:[{reportedTerm:"rash",outcome:"RECOVERED",codedTerm:{term:"Rash",code:"1",dictionary:"MedDRA",dictionaryVersion:"27"}},{reportedTerm:"rash again",outcome:"RECOVERED",codedTerm:{term:"Rash",code:"1",dictionary:"MedDRA",dictionaryVersion:"27"}},{reportedTerm:"nausea",outcome:"RECOVERED"}]} as CaseRecord;
  const facts=buildDraftFacts({drug:{id:"p",name:draft.productName,ownBrand:true},periodStart:draft.periodStart,dlp:draft.dlp,cases:[{...case1,patientIdentifier:"P",reporter:{name:"Synthetic reporter",qualification:"Pharmacist",country:"Nigeria"}},{...case1,id:"other",productId:"unrelated"}],signals:[],registrations:[],organisation:"Test"});
  expect(facts.interval.total).toBe(1);
  expect(facts.reactions.map(r=>[r.term,r.interval])).toEqual([["nausea",1],["Rash",1]]);
  expect(facts.uncodedInInterval).toBe(1);
 });
});
