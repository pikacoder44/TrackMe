import { beforeAll, describe, expect, it } from "vitest";
import { openToken, sealSession, sealToken } from "@/lib/extension-token";

const jwt = `h.${Buffer.from(JSON.stringify({ sub: "u1", email: "a@x.io" })).toString("base64url")}.signature`;

beforeAll(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
});

describe("sealed extension tokens", () => {
  it("show only the account id and expiry, and open to the token inside", () => {
    const out = sealSession({ access_token: jwt, refresh_token: "REFRESH", expires_at: 9 })!;
    expect(JSON.parse(Buffer.from(out.accessToken.split(".")[1], "base64url").toString())).toEqual({ sub: "u1", exp: 9 });
    expect(JSON.stringify(out)).not.toMatch(/signature|REFRESH|a@x\.io/);
    expect(openToken("access", out.accessToken)).toBe(jwt);
    expect(openToken("refresh", out.refreshToken)).toBe("REFRESH");
  });

  it("refuse the wrong kind, changed claims, changed bytes, plain tokens and another key", () => {
    const sealed = sealToken("access", jwt, { sub: "u1" })!;
    const [prefix, , data] = sealed.split(".");
    expect(openToken("refresh", sealed)).toBeNull();
    expect(openToken("access", `${prefix}.${Buffer.from('{"sub":"u2"}').toString("base64url")}.${data}`)).toBeNull();
    expect(openToken("access", sealed.slice(0, -4) + "AAAA")).toBeNull();
    for (const junk of [jwt, "tmx1.", "tmx1.a.b", ""]) expect(openToken("access", junk)).toBeNull();
    process.env.SUPABASE_SERVICE_ROLE_KEY = "rotated";
    expect(openToken("access", sealed)).toBeNull();
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
  });
});
