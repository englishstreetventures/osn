import { Temporal } from "@shared/temporal";

import { WORDLIST } from "../data/pleasant-wordlist";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Per-wedding code tier. Mirrors the `weddings.code_style` D1 column. */
export type CodeStyle = "simple" | "secure";

const HASH_LEN = {
  simple: 6,
  secure: 10,
} satisfies Record<CodeStyle, number>;

function uniformInt(max: number): number {
  if (max <= 0 || max > 0x1_00_00) {
    throw new RangeError(`uniformInt: max out of range (${max})`);
  }
  const limit = Math.floor(0x1_00_00 / max) * max;
  const buf = new Uint16Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const v = buf[0]!;
    if (v < limit) return v % max;
  }
}

const FILLER = new Set(["THE", "A", "AN", "AND", "FAMILY", "FAMILIES", "HOUSEHOLD", "OF"]);

/**
 * Derive the readability-only SURNAME segment from a family name.
 *
 * Splits on whitespace/punctuation, drops common filler tokens (THE, FAMILY,
 * AND, …), joins the survivors, uppercases, strips any residual non-alphanumerics
 * and caps at 16 chars. `""` (empty or all-filler/symbols) → `"FAMILY"`.
 *
 * Examples: "The Nguyen Family" → `NGUYEN`, "Smith & Jones" → `SMITHJONES`,
 * "The Patels" → `PATELS`, "Smith" → `SMITH`.
 */
export function normaliseSurname(familyName: string): string {
  const kept = familyName
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((token) => token.length > 0 && !FILLER.has(token));
  const base = kept.join("").slice(0, 16);
  return base || "FAMILY";
}

function randomWord(): string {
  return WORDLIST[uniformInt(WORDLIST.length)]!.toUpperCase();
}

function randomHash(len: number): string {
  let out = "";
  for (let i = 0; i < len; i++) out += CROCKFORD[uniformInt(CROCKFORD.length)];
  return out;
}

function groupHash(hash: string): string {
  if (hash.length % 2 !== 0) return hash;
  const mid = hash.length / 2;
  return `${hash.slice(0, mid)}-${hash.slice(mid)}`;
}

/**
 * The time to stamp on new codes for `households`: now or, where the clock of
 * the instance that stamped one ran ahead, a second after the newest of their
 * codes. A household's stamps then only rise, so they give the order in which
 * the database took its codes, which a replay after a restore reads them for.
 */
export const codeChangeTime = (
  households: ReadonlyArray<{
    readonly codeChangedAt: Temporal.Instant | null;
    readonly createdAt: Temporal.Instant;
  }>,
): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(
    households.reduce(
      (latest, { codeChangedAt, createdAt }) =>
        Math.max(latest, (codeChangedAt ?? createdAt).epochMilliseconds + 1_000),
      Temporal.Now.instant().epochMilliseconds,
    ),
  );

/**
 * Mint a `SURNAME-WORD-HASH` claim code for `familyName` at the given tier.
 *
 * `secure` (default) groups the 10-char hash 5-5 (`SHARMA-WIDGET-AB3K9-X7QPM`);
 * `simple` keeps the 6-char hash ungrouped (`SHARMA-WIDGET-AB3K9X`). The surname
 * + word segments are identical across tiers — only the hash length/grouping
 * changes the entropy.
 */
export function generateFamilyCode(familyName: string, style: CodeStyle = "secure"): string {
  const surname = normaliseSurname(familyName);
  const word = randomWord();
  const rawHash = randomHash(HASH_LEN[style]);
  const hash = style === "secure" ? groupHash(rawHash) : rawHash;
  return `${surname}-${word}-${hash}`;
}
