// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { lockBodyScroll } from "@/lib/use-scroll-lock";

describe("scroll lock", () => {
  it("restores the original overflow, even with stacked locks", () => {
    document.body.style.overflow = "auto";
    const a = lockBodyScroll();
    const b = lockBodyScroll();
    expect(document.body.style.overflow).toBe("hidden");
    a();
    expect(document.body.style.overflow).toBe("hidden");
    b();
    expect(document.body.style.overflow).toBe("auto");
  });
});

describe("page scroll ownership", () => {
  it("no JS smooth-scroll hijacks the window wheel", () => {
    expect(existsSync("src/components/smooth-scroll.tsx")).toBe(false);
    expect(readFileSync("src/app/layout.tsx", "utf8")).not.toMatch(/smooth-?scroll|lenis/i);
  });
});
