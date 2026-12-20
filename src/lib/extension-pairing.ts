import { createHash, randomInt } from "crypto";

export const PAIRING_TTL_MS = 5 * 60 * 1000;

// No 0/O/1/I so codes are easy to read and type.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generatePairingCode(length = 8): string {
  let code = "";
  for (let i = 0; i < length; i++) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return code;
}

export function normalizePairingCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const cleaned = input.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-Z2-9]{8}$/.test(cleaned) && !/[IO]/.test(cleaned)
    ? cleaned
    : null;
}

/** Only the hash is stored; the plaintext code is shown once. */
export function hashPairingCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}
