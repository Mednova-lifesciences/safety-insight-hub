import test from "node:test";
import assert from "node:assert/strict";
import {
  ELBE_BRANCHES,
  ELBE_CASES,
  ELBE_ORGANIZATION,
  ELBE_PRODUCTS,
  ELBE_REGISTRATIONS,
  ELBE_SIGNALS,
} from "./elbe-demo-data.mjs";

test("Elbe organisation and slug are coherent", () => {
  assert.equal(ELBE_ORGANIZATION.name, "Elbe Pharma Nigeria Limited");
  assert.equal(ELBE_ORGANIZATION.slug, "elbe-pharma-nigeria-demo");
  assert.notEqual(ELBE_ORGANIZATION.name.toLowerCase(), "oxus pharma ltd");
});

test("Every product has stable unique ID and official source or synthetic label", () => {
  assert.equal(new Set(ELBE_PRODUCTS.map((p) => p.id)).size, ELBE_PRODUCTS.length);
  for (const product of ELBE_PRODUCTS) {
    assert.ok(product.id.startsWith("elbe-demo-"));
    assert.ok(product.name);
    assert.ok(product.activeIngredient);
    assert.ok(product.sourceUrl?.startsWith("https://elbepharma.com/"));
  }
});

test("No registration record uses a real-looking number", () => {
  for (const registration of ELBE_REGISTRATIONS) {
    assert.match(registration.registrationNumber, /^DEMO-ELBE-/);
    assert.match(registration.notes, /SYNTHETIC DEMONSTRATION DATA/);
  }
});

test("Every case references an Elbe product and synthetic identity", () => {
  assert.equal(ELBE_CASES.length, 10);
  const productIds = new Set(ELBE_PRODUCTS.map((p) => p.id));
  for (const c of ELBE_CASES) {
    assert.ok(productIds.has(c.productId));
    assert.match(c.id, /^ELBE-DEMO-/);
    assert.match(c.narrative, /Demonstration case/);
  }
});

test("Branches are distinct from Oxus and clearly marked demo", () => {
  assert.equal(new Set(ELBE_BRANCHES.map((b) => b.id)).size, ELBE_BRANCHES.length);
  for (const branch of ELBE_BRANCHES) {
    assert.match(branch.name, /^ELBE DEMO/);
  }
});

test("Signals are synthetic and linked to Elbe cases", () => {
  const caseIds = new Set(ELBE_CASES.map((c) => c.id));
  for (const signal of ELBE_SIGNALS) {
    assert.match(signal.detectionMethod, /SYNTHETIC DEMONSTRATION/);
    assert.match(signal.rationale, /Not a real Elbe safety signal/i);
    for (const id of signal.supportingCaseIds) assert.ok(caseIds.has(id));
  }
});
