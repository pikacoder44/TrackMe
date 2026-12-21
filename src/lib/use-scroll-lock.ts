import { useEffect } from "react";

// Ref-counted so stacked modals unlock only when the last one closes.
let locks = 0;
let saved = "";

export function lockBodyScroll() {
  if (locks++ === 0) {
    saved = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  return () => {
    if (--locks === 0) document.body.style.overflow = saved;
  };
}

/** Freeze page scroll while `active` (a custom modal is open); always restored. */
export function useScrollLock(active: boolean) {
  useEffect(() => (active ? lockBodyScroll() : undefined), [active]);
}
