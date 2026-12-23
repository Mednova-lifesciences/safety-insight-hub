import { expect, it } from "vitest";
import { stableEvidence } from "./stable-evidence";
it("recognizes JSONB key reordering without treating actual source changes as identical",()=>{
  expect(stableEvidence({a:1,b:[{z:3,x:2}],optional:undefined})).toBe(stableEvidence({b:[{x:2,z:3}],a:1}));
  expect(stableEvidence({a:1,b:[{z:3,x:2}]})).not.toBe(stableEvidence({b:[{x:2,z:4}],a:1}));
});
