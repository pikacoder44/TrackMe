"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

/**
 * A link that prepares its page when someone points at it or focuses it, not as
 * soon as it is on screen. Every prepared page costs sign-in and role checks, and
 * live pages would repeat that for each visible link after every refresh.
 */
export function IntentLink(props: Omit<ComponentProps<typeof Link>, "prefetch">) {
  const [wanted, setWanted] = useState(false);
  return (
    <Link
      {...props}
      prefetch={wanted ? null : false}
      onMouseEnter={() => setWanted(true)}
      onMouseLeave={() => setWanted(false)}
      onFocus={() => setWanted(true)}
      onBlur={() => setWanted(false)}
      onTouchStart={() => setWanted(true)}
    />
  );
}
