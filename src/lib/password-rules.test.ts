import { describe, expect, it } from "vitest";
import { passwordProblem } from "./password-rules";

describe("new passwords", () => {
  it.each(["", "123456", "Ab1!xyz", "1234567890", "aaaaaaaaaa", "Password123", "qwertyui"])(
    "refuses %j",
    (p) => expect(passwordProblem(p)).toBeTruthy(),
  );
  it.each(["blue-kettle-42", "Tr4velling", "correct horse"])("accepts %j", (p) =>
    expect(passwordProblem(p)).toBeNull(),
  );
});
