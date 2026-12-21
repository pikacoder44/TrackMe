import { randomInt } from "node:crypto";

// No 0/O/1/I so a code read aloud or typed from a screen is not misread.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Shortest code a manager may type by hand. */
export const MIN_TEAM_CODE_LENGTH = 8;

/**
 * A Team Code is the only secret between an outsider and joining a team, so it
 * must not be guessable: 8 random characters from 32 is 40 bits, against the
 * 13 bits of the old four-digit codes.
 */
export function generateTeamCode(): string {
  let suffix = "";
  for (let i = 0; i < 8; i++) suffix += ALPHABET[randomInt(ALPHABET.length)];
  return `TRACK-${suffix}`;
}
