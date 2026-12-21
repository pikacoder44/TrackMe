// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { BRANDS } from "@/lib/brand-data";
import { hostOf, resolveBrand } from "@/lib/brands";
import { AppIcon } from "@/components/ui/app-icon";

const id = (input: Parameters<typeof resolveBrand>[0]) => resolveBrand(input)?.id ?? null;

describe("brand data", () => {
  it("every brand has a logo path or a monogram, a valid colour and no duplicate keys", () => {
    const aliases = new Set<string>();
    const domains = new Set<string>();
    for (const b of BRANDS) {
      expect(Boolean(b.path) !== Boolean(b.monogram), b.id).toBe(true);
      expect(b.hex, b.id).toMatch(/^[0-9A-Fa-f]{6}$/);
      if (b.path) expect(b.path, b.id).toMatch(/^[Mm]/);
      for (const a of b.aliases) {
        expect(a, a).toBe(a.toLowerCase());
        expect(aliases.has(a), `duplicate alias ${a}`).toBe(false);
        aliases.add(a);
      }
      for (const d of b.domains) {
        expect(d, d).toBe(d.toLowerCase());
        expect(domains.has(d), `duplicate domain ${d}`).toBe(false);
        domains.add(d);
      }
    }
  });
});

describe("hostOf", () => {
  it("handles url formats, www and case", () => {
    expect(hostOf("https://www.GitHub.com/org/repo?tab=x#y")).toBe("github.com");
    expect(hostOf("github.com/org")).toBe("github.com");
    expect(hostOf("WWW.YouTube.com")).toBe("youtube.com");
    expect(hostOf("http://docs.google.com:8080/d/1")).toBe("docs.google.com");
  });
  it("is null for things that are not web addresses", () => {
    for (const v of ["", null, undefined, "GitHub", "Visual Studio Code", "localhost", "http://localhost:3000", "127.0.0.1", "chrome://settings", "javascript:alert(1)", "a b.com"]) {
      expect(hostOf(v as string), String(v)).toBeNull();
    }
  });
});

describe("resolveBrand", () => {
  it("finds brands from app names, in any case", () => {
    expect(id({ app: "GitHub" })).toBe("github");
    expect(id({ app: "  YOUTUBE " })).toBe("youtube");
    expect(id({ app: "X / Twitter" })).toBe("x");
    expect(id({ app: "Visual Studio Code" })).toBe("vscode");
    expect(id({ app: "Google Chrome" })).toBe("chrome");
    expect(id({ app: "Facebook" })).toBe("facebook");
    expect(id({ app: "LinkedIn" })).toBe("linkedin");
  });
  it("finds brands from urls, subdomains and www", () => {
    expect(id({ url: "https://www.facebook.com/home" })).toBe("facebook");
    expect(id({ url: "https://m.facebook.com" })).toBe("facebook");
    expect(id({ url: "https://gist.github.com/a" })).toBe("github");
    expect(id({ url: "https://www.linkedin.com/in/x" })).toBe("linkedin");
    expect(id({ url: "https://youtu.be/abc" })).toBe("youtube");
    expect(id({ app: "web.whatsapp.com" })).toBe("whatsapp");
  });
  it("prefers the most specific google product", () => {
    expect(id({ url: "https://docs.google.com/document/d/1" })).toBe("googledocs");
    expect(id({ url: "https://mail.google.com/mail" })).toBe("gmail");
    expect(id({ url: "https://meet.google.com/abc" })).toBe("googlemeet");
    expect(id({ url: "https://www.google.com/search?q=x" })).toBe("google");
    expect(id({ url: "https://maps.google.com" })).toBe("google");
    expect(id({ url: "https://teams.microsoft.com" })).toBe("teams");
  });
  it("does not match look-alike hosts", () => {
    expect(id({ url: "https://notgithub.com" })).toBeNull();
    expect(id({ url: "https://github.com.evil.io" })).toBeNull();
    expect(id({ url: "https://evilgoogle.com" })).toBeNull();
    expect(id({ app: "Terminal" })).toBeNull();
    expect(id({ app: "Localhost / Dev Server" })).toBeNull();
    expect(id({})).toBeNull();
  });
  it("a page address wins over a misleading app name", () => {
    expect(id({ app: "Web Browser", url: "https://github.com" })).toBe("github");
  });
});

describe("AppIcon", () => {
  const tile = (props: Parameters<typeof AppIcon>[0]) => render(<AppIcon {...props} />).container.firstElementChild as HTMLElement;

  it("renders the inline brand logo with its colour, at a fixed size, and no image request", () => {
    const el = tile({ app: "GitHub", size: 32 });
    expect(el.getAttribute("data-brand")).toBe("github");
    expect(el.style.width).toBe("32px");
    expect(el.style.height).toBe("32px");
    expect(el.querySelector("svg path")?.getAttribute("d")).toMatch(/^[Mm]/);
    expect(el.querySelector("svg")?.getAttribute("fill")).toBe("#181717");
    expect(el.querySelector("img")).toBeNull();
    expect(el.getAttribute("aria-hidden")).toBe("true");
  });
  it("uses a monogram tile for brands with no logo", () => {
    const el = tile({ app: "Microsoft Word" });
    expect(el.getAttribute("data-brand")).toBe("word");
    expect(el.textContent).toBe("W");
  });
  it("falls back consistently: globe for unknown sites, window for unknown apps", () => {
    const site = tile({ app: "example.org" });
    const app = tile({ app: "Terminal" });
    expect(site.getAttribute("data-brand")).toBe("unknown");
    expect(app.getAttribute("data-brand")).toBe("unknown");
    expect(site.querySelector("svg")?.getAttribute("class")).toContain("lucide-globe");
    expect(app.querySelector("svg")?.getAttribute("class")).toContain("lucide-app-window");
    expect(site.style.width).toBe(app.style.width);
  });
});
