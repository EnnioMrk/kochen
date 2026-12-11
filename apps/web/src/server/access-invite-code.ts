/**
 * The short code of an access invite. No I, O, 0 or 1: a code is read out
 * loud across a kitchen and typed on a phone.
 */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const INVITE_CODE_LENGTH = 8;

export function newInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(INVITE_CODE_LENGTH));
  const letters = [...bytes].map((byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]!);
  return `${letters.slice(0, 4).join("")}-${letters.slice(4).join("")}`;
}

/** People type `abcd 1234`, `ABCD-1234` or paste the link. One shape in. */
export function normalizeInviteCode(value: string): string {
  const path = value
    .trim()
    .replace(/^https?:\/\/\S*?\/e\//i, "")
    .replace(/^\/?e\//i, "");
  return path.toUpperCase().replace(/[^A-Z0-9]/g, "");
}
