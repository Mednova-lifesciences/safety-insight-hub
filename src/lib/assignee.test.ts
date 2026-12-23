import { describe, expect, it } from "vitest";
import { isAssignedToUser } from "./assignee";
import { demoCases } from "@/services/demo/dataset";

describe("isAssignedToUser", () => {
  const user = { name: "Field Associate", email: "field@pharma-demo.safetyinsighthub.com" };

  it("matches the assigned name case-insensitively", () => {
    expect(isAssignedToUser("field associate", user)).toBe(true);
    expect(isAssignedToUser("FIELD ASSOCIATE", user)).toBe(true);
  });

  it("matches legacy assignments to the email username", () => {
    expect(isAssignedToUser("field", user)).toBe(true);
    expect(demoCases.filter((item) => isAssignedToUser(item.assignedTo, user))).toHaveLength(1);
  });

  it("does not match another user's assignment", () => {
    expect(isAssignedToUser("A. Okafor", user)).toBe(false);
    expect(isAssignedToUser(undefined, user)).toBe(false);
    expect(isAssignedToUser("field", null)).toBe(false);
  });
});
