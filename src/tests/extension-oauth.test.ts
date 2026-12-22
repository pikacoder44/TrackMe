import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  challengeFromVerifier,
  generateAuthCode,
  hashAuthCode,
  parseAuthorizeParams,
  redirectWithResult,
  safeNextPath,
  trustedRedirectOrigins,
  validateChallenge,
  validateRedirectUri,
  validateState,
  validateVerifier,
} from "@/lib/extension-oauth";

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../../extension/manifest.json"), "utf8"));
const CHROME = trustedRedirectOrigins("")[0];

describe("redirect address allowlist", () => {
  const ok = `${CHROME}/trackme`;
  it("accepts the pinned Chrome and Firefox addresses", () => {
    expect(validateRedirectUri(ok)).toBe(ok);
    expect(validateRedirectUri(`${trustedRedirectOrigins("")[1]}/trackme`)).toBeTruthy();
  });
  it("refuses everything else", () => {
    const bad = [
      "http://okgjcdhmldmbigdggphijoagcbmkdifb.chromiumapp.org/trackme",
      "https://evil.example/trackme",
      `${CHROME}.evil.example/trackme`,
      "https://evil.example/https://okgjcdhmldmbigdggphijoagcbmkdifb.chromiumapp.org/trackme",
      "https://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.chromiumapp.org/trackme",
      `${CHROME}/other`,
      `${CHROME}/`,
      `${CHROME}/trackme?x=1`,
      `${CHROME}/trackme#frag`,
      `https://user:pw@okgjcdhmldmbigdggphijoagcbmkdifb.chromiumapp.org/trackme`,
      "javascript:alert(1)",
      "not a url",
      "",
      null,
      42,
      `${CHROME}/trackme${"a".repeat(300)}`,
    ];
    for (const value of bad) expect(validateRedirectUri(value), String(value)).toBeNull();
  });
  it("adds only https origins from EXTENSION_REDIRECT_ORIGINS", () => {
    const extra = trustedRedirectOrigins("https://abc.chromiumapp.org/, http://nope.example, javascript:x");
    expect(extra).toContain("https://abc.chromiumapp.org");
    expect(extra.some((o) => o.includes("nope") || o.startsWith("javascript"))).toBe(false);
  });
  it("matches the id that the pinned manifest key produces", () => {
    const der = Buffer.from(manifest.key, "base64");
    const hex = createHash("sha256").update(der).digest("hex").slice(0, 32);
    const id = [...hex].map((h) => String.fromCharCode(97 + parseInt(h, 16))).join("");
    expect(CHROME).toBe(`https://${id}.chromiumapp.org`);
  });
  it("derives the Firefox host from the add-on id in the manifest", () => {
    const sha1 = createHash("sha1").update(manifest.browser_specific_settings.gecko.id).digest("hex");
    expect(trustedRedirectOrigins("")[1]).toBe(`https://${sha1}.extensions.allizom.org`);
  });
});

describe("PKCE values", () => {
  it("computes the S256 challenge from the RFC 7636 example", () => {
    expect(challengeFromVerifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });
  it("checks shapes", () => {
    expect(validateChallenge("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBeTruthy();
    expect(validateChallenge("short")).toBeNull();
    expect(validateChallenge("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw+cM")).toBeNull();
    expect(validateVerifier("a".repeat(42))).toBeNull();
    expect(validateVerifier("a".repeat(43))).toBeTruthy();
    expect(validateVerifier("a".repeat(129))).toBeNull();
    expect(validateVerifier("a".repeat(42) + " ")).toBeNull();
    expect(validateState("1234567")).toBeNull();
    expect(validateState("12345678")).toBeTruthy();
    expect(validateState("bad state!")).toBeNull();
  });
  it("authorize parameters need code + S256 + a trusted redirect", () => {
    const base: Record<string, string> = {
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      redirect_uri: `${CHROME}/trackme`,
      state: "abcdefgh12345678",
    };
    const get = (o: Record<string, string>) => (n: string) => o[n] ?? null;
    expect(parseAuthorizeParams(get(base))).toMatchObject({ state: "abcdefgh12345678" });
    for (const [k, v] of [["response_type", "token"], ["code_challenge_method", "plain"], ["redirect_uri", "https://evil.example/trackme"], ["state", ""]]) {
      expect(parseAuthorizeParams(get({ ...base, [k]: v })), k).toBeNull();
    }
    const { code_challenge: _omit, ...noChallenge } = base;
    void _omit;
    expect(parseAuthorizeParams(get(noChallenge))).toBeNull();
  });
});

describe("one-time code", () => {
  it("is long and random", () => {
    const a = generateAuthCode();
    expect(a.length).toBeGreaterThanOrEqual(40);
    expect(a).not.toBe(generateAuthCode());
  });
  it("the stored hash depends on code, challenge and redirect, and never equals a manual-code hash", () => {
    const base = hashAuthCode("c", "ch", "r");
    expect(hashAuthCode("c2", "ch", "r")).not.toBe(base);
    expect(hashAuthCode("c", "ch2", "r")).not.toBe(base);
    expect(hashAuthCode("c", "ch", "r2")).not.toBe(base);
    expect(base).not.toBe(createHash("sha256").update("c").digest("hex"));
    expect(base).toMatch(/^[0-9a-f]{64}$/);
  });
  it("builds the redirect with code and state", () => {
    const url = new URL(redirectWithResult(`${CHROME}/trackme`, { code: "x y", state: "s" }));
    expect(url.origin).toBe(CHROME);
    expect(url.searchParams.get("code")).toBe("x y");
  });
});

describe("safeNextPath", () => {
  it("allows only the consent page", () => {
    const good = "/extension/authorize?response_type=code&redirect_uri=https%3A%2F%2Fx.chromiumapp.org%2Ftrackme&state=abc";
    expect(safeNextPath(good)).toBe(good);
    for (const bad of ["https://evil.example", "//evil.example", "/admin", "/extension/authorize", "/extension/authorize?x=<script>", "/extension/authorize?\\evil", null, 5]) {
      expect(safeNextPath(bad), String(bad)).toBeNull();
    }
  });
});
