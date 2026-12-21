import { BRANDS, type BrandDefinition } from "./brand-data";

export type { BrandDefinition };

const byAlias = new Map<string, BrandDefinition>();
const byDomain: [string, BrandDefinition][] = [];
for (const b of BRANDS) {
  for (const a of b.aliases) byAlias.set(a, b);
  for (const d of b.domains) byDomain.push([d, b]);
}
// Most specific first, so docs.google.com wins over google.com.
byDomain.sort((a, b) => b[0].length - a[0].length);

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const BARE_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/i;

/**
 * The host of a URL or address, lower-case and without "www.". Accepts
 * "https://www.github.com/x", "github.com/x" and "GITHUB.COM". Returns null for
 * anything that is not a web address (including "localhost" and IPs).
 */
export function hostOf(input?: string | null): string | null {
  const text = (input ?? "").trim();
  if (!text || /\s/.test(text)) return null;
  let host: string;
  try {
    if (SCHEME.test(text)) {
      const u = new URL(text);
      if (u.protocol !== "http:" && u.protocol !== "https:") return null;
      host = u.hostname;
    } else if (BARE_HOST.test(text)) {
      host = new URL(`https://${text}`).hostname;
    } else {
      return null;
    }
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  if (!host.includes(".") || /^[\d.]+$/.test(host)) return null;
  return host;
}

/** The known brand for a page address and/or an app name, or null. */
export function resolveBrand(input: {
  app?: string | null;
  url?: string | null;
}): BrandDefinition | null {
  const hosts = [hostOf(input.url), hostOf(input.app)];
  for (const host of hosts) {
    if (!host) continue;
    for (const [domain, brand] of byDomain) {
      if (host === domain || host.endsWith(`.${domain}`)) return brand;
    }
  }
  const name = (input.app ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  return (name && byAlias.get(name)) || null;
}

/** True when the value is a web address rather than an app name (picks the fallback icon). */
export function isWebAddress(input?: string | null) {
  return hostOf(input) !== null;
}
