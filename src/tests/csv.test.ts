import { describe, expect, it } from "vitest";
import { csvText } from "@/lib/csv";

describe("csvText", () => {
  it.each(["=HYPERLINK(\"http://evil\",\"x\")", "+1+1", "-2+3", "@SUM(A1)", "\t=1", "\r=1"])("defuses a formula: %j", (v) => {
    expect(csvText(v).startsWith(`"'`)).toBe(true);
  });
  it("leaves normal text alone and escapes quotes", () => {
    expect(csvText("Fixed the bug")).toBe('"Fixed the bug"');
    expect(csvText('say "hi"')).toBe('"say ""hi"""');
    expect(csvText(null)).toBe('""');
    expect(csvText("a=b")).toBe('"a=b"');
  });
});
