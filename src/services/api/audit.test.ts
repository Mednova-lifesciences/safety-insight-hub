import { expect, it } from "vitest";
import { auditValue } from "./audit";
import { vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("./db", () => ({ recordAudit: vi.fn() }));
it("renders legacy structured audit values without losing their fields", () => {
  const entry = { code: "123", term: "Nausea", dictionary: "MedDRA" };
  expect(JSON.parse(auditValue(entry)!)).toEqual(entry);
  expect(auditValue("MedDRA 123")).toBe("MedDRA 123");
  expect(auditValue(null)).toBeNull();
});
