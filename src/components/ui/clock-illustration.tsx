"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A Hairline line drawing of an empty time clock (public/illustrations/clock.html).
 * Decorative: the hand follows the pointer but carries no information. Colors
 * come from the app's own tokens so it matches light and dark.
 */
export function ClockIllustration({ className, src = "/illustrations/clock.html" }: { className?: string; src?: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = useState<string | null>(null);

  // Fetched and inlined as srcDoc: the app sends X-Frame-Options: DENY, so the
  // file itself can never be framed.
  useEffect(() => {
    let cancelled = false;
    fetch(src)
      .then((res) => (res.ok ? res.text() : null))
      .then((text) => {
        if (!cancelled && text) setHtml(text);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [src]);

  const apply = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc?.head || !doc.getElementById("stage")) return;
    const root = document.documentElement;
    const css = getComputedStyle(root);
    doc.documentElement.dataset.theme = root.classList.contains("dark") ? "dark" : "light";
    let style = doc.getElementById("trackme-embed");
    if (!style) {
      style = doc.createElement("style");
      style.id = "trackme-embed";
      doc.head.append(style);
    }
    style.textContent = `
      :root { --ground: ${css.getPropertyValue("--card")} !important; --ink: ${css.getPropertyValue("--foreground")} !important; }
      [data-hairline] { --hairline-stroke: 1.2; --hl-plate: ${css.getPropertyValue("--card")}; }
      html, body { background: transparent; min-height: 0; }
      body { display: block; padding: 0; }
      main { padding: 0; max-width: none; margin: 0; gap: 0; }
      .plate { border: 0; background: transparent; padding: 0; }
      .tag, .controls, #means, #rules { display: none !important; }`;
  }, []);

  useEffect(() => {
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [apply]);

  if (!html) return <div aria-hidden="true" className={className ?? "h-44 w-60"} />;

  return (
    <iframe
      ref={frame}
      srcDoc={html}
      onLoad={apply}
      title="Empty time clock"
      aria-hidden="true"
      tabIndex={-1}
      className={className ?? "h-44 w-60 border-0"}
    />
  );
}
