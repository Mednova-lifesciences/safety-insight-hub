import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { detectReactionSource } from "./detect-reaction-source";
import { getSourceProfile } from "./registry";
import { discoverAndApplyCodebook } from "../export";
import { decodeReactionField } from "../mapping";
import { parseTabularFile } from "@/services/api/tabular-parse";

describe("automatic reaction source selection", () => {
  it("accepts written reactions without a codebook", () => {
    expect(detectReactionSource([{ reaction: "Fever" }, { reaction: "Rash/Urticaria" }])).toBe(
      "generic-verbatim",
    );
  });
  it.each(["19", "R19", "AE-03", "1, 2", "1/2"])(
    "keeps unresolved %s in the coded path",
    (reaction) => {
      const id = detectReactionSource([{ reaction }]);
      expect(id).toBe("generic-coded");
      expect(
        decodeReactionField(reaction, getSourceProfile(id)).every((r) => r.status !== "DECODED"),
      ).toBe(true);
    },
  );
  it("uses validated embedded meanings without borrowing a source's codes", () => {
    const { runtimeProfile } = discoverAndApplyCodebook(
      getSourceProfile("generic-coded"),
      [{ row: 30, text: "REACTIONS: 1=Fever, 2=Rash" }],
      { file: "synthetic.csv" },
    );
    expect(
      detectReactionSource(
        [{ reaction: "1" }],
        Object.keys(runtimeProfile.reactionCodebook.entries),
      ),
    ).toBe("generic-coded");
    expect(decodeReactionField("1", runtimeProfile)[0]?.sourceTerm).toBe("Fever");
    expect(decodeReactionField("99", runtimeProfile)[0]?.status).toBe("UNKNOWN_CODE");
    expect(Object.keys(getSourceProfile("generic-coded").reactionCodebook.entries)).toHaveLength(0);
  });
  it("recognises alphabetic codes only when supported by the legend", () => {
    expect(detectReactionSource([{ reaction: "FEV" }], ["FEV"])).toBe("generic-coded");
    expect(detectReactionSource([{ reaction: "Fever" }], ["1"])).toBe("generic-verbatim");
  });
  it("checks the final row, not just a mapping sample", () => {
    expect(
      detectReactionSource([
        ...Array.from({ length: 10000 }, () => ({ reaction: "Fever" })),
        { reaction: "AE-03" },
      ]),
    ).toBe("generic-coded");
  });
  it("uses an explicitly mapped reaction code column", () => {
    expect(detectReactionSource([{ reaction_code: "XYZ" }])).toBe("generic-coded");
  });
});

describe("line-list extraction retains all rows", () => {
  it.each([1, 25, 1000, 10000])("extracts %i CSV cases without truncation", async (count) => {
    const csv =
      "Case ID,Age,Sex,Reaction,Vaccine\n" +
      Array.from({ length: count }, (_, i) => `TEST-${i},4,F,Fever,BCG`).join("\n");
    const parsed = await parseTabularFile(new File([csv], "synthetic.csv", { type: "text/csv" }));
    expect(parsed.rows).toHaveLength(count);
    expect(parsed.rows.at(-1)?.[0]).toBe(`TEST-${count - 1}`);
  });
  it("extracts 1000 XLSX cases", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Case ID", "Age", "Sex", "Reaction", "Vaccine"],
        ...Array.from({ length: 1000 }, (_, i) => [`TEST-${i}`, 4, "F", "Fever", "BCG"]),
      ]),
      "Cases",
    );
    const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" });
    expect((await parseTabularFile(new File([bytes], "synthetic.xlsx"))).rows).toHaveLength(1000);
  });
});
