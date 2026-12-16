"use client";

import { useEffect, type ReactNode } from "react";
import Lenis from "lenis";

export function SmoothScroll({ children }: { children: ReactNode }) {
  useEffect(() => {
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    let lenis: Lenis | null = null;
    let frameId = 0;

    const stop = () => {
      cancelAnimationFrame(frameId);
      frameId = 0;
      lenis?.destroy();
      lenis = null;
    };

    const start = () => {
      if (reducedMotion.matches || lenis) return;

      lenis = new Lenis({
        duration: 1.1,
        smoothWheel: true,
        respectReducedMotion: true,
      });

      const animate = (time: number) => {
        lenis?.raf(time);
        frameId = requestAnimationFrame(animate);
      };

      frameId = requestAnimationFrame(animate);
    };

    const syncMotionPreference = () => {
      if (reducedMotion.matches) stop();
      else start();
    };

    syncMotionPreference();
    reducedMotion.addEventListener("change", syncMotionPreference);

    return () => {
      reducedMotion.removeEventListener("change", syncMotionPreference);
      stop();
    };
  }, []);

  return <>{children}</>;
}