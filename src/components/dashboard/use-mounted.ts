import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

/** False on the server and during hydration, true in the browser afterwards. Use it for
 * values that depend on the viewer's time zone or locale, so the server HTML matches. */
export function useMounted() {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}
