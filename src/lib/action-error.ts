import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";

/**
 * Plain text for a Server Action that rejected instead of answering. Call it first
 * in the catch: a redirect also arrives as a rejection, and this hands it back to
 * the router, so a success is never reported as a failure.
 */
export function actionFailureMessage(error: unknown): string {
  unstable_rethrow(error);
  // This tab is older than the running version. Trying again here can't work.
  if (unstable_isUnrecognizedActionError(error)) return "TrackMe was updated. Reload the page and try again.";
  // The browser's fetch rejects with a TypeError only when no answer came back.
  if (error instanceof TypeError) return "Could not reach the server. Check your connection and try again.";
  return "Something went wrong on our side. Please try again in a moment.";
}
