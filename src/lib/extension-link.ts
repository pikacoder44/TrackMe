/**
 * The website's side of the automatic extension connection. It talks to the extension's
 * content script with window messages. Nothing secret passes: the server only ever hands out a
 * one-time code that is useless without the verifier the extension keeps to itself.
 */
export type ExtensionState =
  | "unavailable"
  | "off"
  | "connecting"
  | "connected"
  | "waiting"
  | "reconnecting"
  | "auth_required"
  | "consent_required"
  | "disconnected"
  | "ineligible";

export interface ExtensionReply {
  state: ExtensionState;
  challenge?: string;
}

/** Sends one message and waits for the answer. Null when no extension answers. */
export type AskExtension = (message: object) => Promise<ExtensionReply | null>;

export function createAskExtension(timeoutMs = 8000): AskExtension {
  return (message) =>
    new Promise((resolve) => {
      const id = crypto.randomUUID();
      const done = (reply: ExtensionReply | null) => {
        clearTimeout(timer);
        window.removeEventListener("message", listen);
        resolve(reply);
      };
      const listen = (event: MessageEvent) => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        if (event.data?.source === "trackme-extension" && event.data.id === id) done(event.data.reply);
      };
      const timer = setTimeout(() => done(null), timeoutMs);
      window.addEventListener("message", listen);
      window.postMessage({ source: "trackme-page", id, message }, window.location.origin);
    });
}

async function requestGrant(challenge: string, agreed: boolean, ask: AskExtension, fetcher: typeof fetch) {
  const res = await fetcher("/api/v1/extension/grant", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codeChallenge: challenge, agreed }),
  });
  if (!res.ok) return null;
  const { code } = (await res.json()) as { code?: string };
  return code ? ask({ type: "grant", code }) : null;
}

/**
 * One pass: tell the extension who is signed in, and hand it a code if it asks. `agreed` is true
 * only for the click on the disclosure. Null means the server could not be asked: change nothing.
 */
export async function syncExtension(
  ask: AskExtension,
  agreed = false,
  fetcher: typeof fetch = fetch,
): Promise<ExtensionReply | null> {
  try {
    const res = await fetcher("/api/v1/extension/grant", { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) return null;
    const web = await res.json();
    const reply = await ask({ type: "session", web });
    if (!reply?.challenge || !(web.consented || agreed)) return reply;
    return (await requestGrant(reply.challenge, agreed, ask, fetcher)) ?? { state: "auth_required" };
  } catch {
    return null;
  }
}
