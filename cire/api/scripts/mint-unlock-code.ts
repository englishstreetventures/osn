import { generateRecoveryCode, hashRecoveryCode } from "@shared/crypto/recovery";
import { toEpochSeconds } from "@shared/db-utils/instant";
import { Temporal } from "@shared/temporal";

import { isCalendarDay } from "../src/lib/calendar-day";
import { isPaidTier } from "../src/services/tiers";
import type { PaidTier } from "../src/services/tiers";

const OPERATOR_RE = /^[A-Za-z0-9_]+$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_USES = 1000;

const USAGE =
  "usage: mint-unlock-code --tier <gold|crimson> --by <operator> [--uses <1-1000>] [--expires <YYYY-MM-DD>]";

export interface MintRequest {
  tier: PaidTier;
  uses: number;
  /** The first instant the code no longer works, or null for never. */
  expiresAt: Temporal.Instant | null;
  /** `script:<operator>`. */
  createdBy: string;
}

export interface MintedCode extends MintRequest {
  id: string;
  /** Shown to the operator once, never stored. */
  code: string;
  codeHash: string;
  createdAt: Temporal.Instant;
}

function endOfDay(day: string, now: Temporal.Instant): Temporal.Instant {
  if (!DAY_RE.test(day)) throw new Error(`--expires takes a day as YYYY-MM-DD, not ${day}`);
  if (!isCalendarDay(day)) throw new Error(`--expires names a day that does not exist: ${day}`);
  const end = Temporal.PlainDate.from(day).add({ days: 1 }).toZonedDateTime("UTC").toInstant();
  if (Temporal.Instant.compare(end, now) <= 0) {
    throw new Error(`--expires is already past: ${day}`);
  }
  return end;
}

/**
 * Validate the operator's arguments before any of them reaches SQL. Every
 * value {@link unlockCodeToSql} interpolates has passed one of these checks or
 * is generated here, which is what makes the printed statement safe.
 */
export function parseMintArgs(argv: readonly string[], now: Temporal.Instant): MintRequest {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!;
    if (!["--tier", "--uses", "--expires", "--by"].includes(flag)) {
      throw new Error(`unknown argument ${flag}\n${USAGE}`);
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`${flag} needs a value\n${USAGE}`);
    }
    values.set(flag, value);
  }

  const tier = values.get("--tier");
  if (tier === undefined) throw new Error(`--tier is required\n${USAGE}`);
  if (!isPaidTier(tier)) throw new Error(`--tier must be gold or crimson, not ${tier}`);

  const operator = values.get("--by");
  if (operator === undefined) throw new Error(`--by is required\n${USAGE}`);
  if (!OPERATOR_RE.test(operator)) {
    throw new Error("--by takes letters, digits and underscores only");
  }

  const usesArg = values.get("--uses") ?? "1";
  const uses = Number(usesArg);
  if (!/^\d+$/.test(usesArg) || uses < 1 || uses > MAX_USES) {
    throw new Error(`--uses takes a whole number from 1 to ${MAX_USES}, not ${usesArg}`);
  }

  const expires = values.get("--expires");
  return {
    tier,
    uses,
    expiresAt: expires === undefined ? null : endOfDay(expires, now),
    createdBy: `script:${operator}`,
  };
}

/** A fresh code for `req`: random, in the recovery-code format, with its hash. */
export function mintUnlockCode(req: MintRequest, now: Temporal.Instant): MintedCode {
  const code = generateRecoveryCode();
  return {
    ...req,
    id: `ulc_${crypto.randomUUID()}`,
    code,
    codeHash: hashRecoveryCode(code),
    createdAt: now,
  };
}

/** The row for `minted`, ready for `wrangler d1 execute`. Holds the hash, never the code. */
export function unlockCodeToSql(minted: MintedCode): string {
  const expires = minted.expiresAt === null ? "NULL" : String(toEpochSeconds(minted.expiresAt));
  return (
    "INSERT INTO unlock_codes (id, code_hash, tier, max_redemptions, redeemed_count, expires_at, created_by, created_at) " +
    `VALUES ('${minted.id}', '${minted.codeHash}', '${minted.tier}', ${minted.uses}, 0, ${expires}, ` +
    `'${minted.createdBy}', ${toEpochSeconds(minted.createdAt)});`
  );
}

if (import.meta.main) {
  const now = Temporal.Now.instant();
  let minted: MintedCode;
  try {
    minted = mintUnlockCode(parseMintArgs(Bun.argv.slice(2), now), now);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
  process.stdout.write(`code: ${minted.code}\nsql: ${unlockCodeToSql(minted)}\n`);
}
