import { AppWindow, Globe } from "lucide-react";
import { isWebAddress, resolveBrand } from "@/lib/brands";

/**
 * The logo of a website or app, from an app name and/or a page address.
 *
 * One component for every activity view. Logos are inlined (see
 * lib/brand-data.ts): no network request, a fixed size so nothing shifts when it
 * appears, and the same white tile in light and dark themes so dark logos such
 * as GitHub or X stay visible. Unknown sites get a globe, unknown apps a window.
 * It is decorative: the name is always written next to it.
 */
export function AppIcon({
  app,
  url,
  size = 28,
  className = "",
}: {
  app?: string | null;
  url?: string | null;
  /** Tile size in pixels. */
  size?: number;
  className?: string;
}) {
  const brand = resolveBrand({ app, url });
  const box = {
    width: size,
    height: size,
    minWidth: size,
  } as const;
  const glyph = Math.round(size * 0.64);

  if (brand?.monogram) {
    return (
      <span
        aria-hidden="true"
        data-brand={brand.id}
        style={{ ...box, backgroundColor: `#${brand.hex}`, fontSize: Math.round(size * 0.4) }}
        className={`inline-flex shrink-0 select-none items-center justify-center rounded-lg font-bold leading-none text-white ${className}`}
      >
        {brand.monogram}
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      data-brand={brand?.id ?? "unknown"}
      style={box}
      className={`inline-flex shrink-0 items-center justify-center rounded-lg bg-white ring-1 ring-slate-200 dark:ring-slate-600 ${className}`}
    >
      {brand?.path ? (
        <svg viewBox="0 0 24 24" width={glyph} height={glyph} fill={`#${brand.hex}`} focusable="false">
          <path d={brand.path} />
        </svg>
      ) : isWebAddress(url) || isWebAddress(app) ? (
        <Globe width={glyph} height={glyph} className="text-slate-500" strokeWidth={1.75} />
      ) : (
        <AppWindow width={glyph} height={glyph} className="text-slate-500" strokeWidth={1.75} />
      )}
    </span>
  );
}
