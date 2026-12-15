import { isTier, tiersBelow } from "../src/services/tiers";
import type { Tier } from "../src/services/tiers";
import { productsAbove } from "../src/services/upgrades";

const WEDDING_ID_RE = /^wed_[A-Za-z0-9_]+$/;
const OPERATOR_RE = /^[A-Za-z0-9_]+$/;

export interface TierChange {
  weddingId: string;
  tier: Tier;
  grantedBy: string;
  /** Set the tier outright rather than only raising it. */
  lower: boolean;
  /** Lower the wedding even while it holds guests' RSVP answers. */
  allowAnswers: boolean;
}

/**
 * Validate operator-supplied arguments before any of them reaches SQL. Every
 * value interpolated below has passed one of these checks, which is what makes
 * the string-built statement safe to print.
 */
export function buildTierChange(
  weddingId: string,
  tier: string,
  operator: string,
  lower = false,
  allowAnswers = false,
): TierChange {
  if (!WEDDING_ID_RE.test(weddingId)) throw new Error("invalid weddingId");
  if (!OPERATOR_RE.test(operator)) throw new Error("invalid operator");
  if (!isTier(tier)) throw new Error(`unknown tier: ${tier}`);
  if (tier === "ivory" && !lower) {
    throw new Error("ivory is the lowest tier: moving a wedding to it needs --lower");
  }
  if (allowAnswers && !lower) throw new Error("--allow-answers goes with --lower");
  return { weddingId, tier, grantedBy: `script:${operator}`, lower, allowAnswers };
}

function refuseIfAnswered(weddingId: string): string {
  return (
    `SELECT json_extract('{}', 'refused: this wedding holds ' || answers || ' RSVP answers; ` +
    `lower it anyway with --allow-answers') FROM (SELECT ` +
    `(SELECT count(*) FROM rsvp_answers WHERE question_id IN (SELECT id FROM rsvp_questions WHERE wedding_id = '${weddingId}')) + ` +
    `(SELECT count(*) FROM rsvp_household_answers WHERE question_id IN (SELECT id FROM rsvp_questions WHERE wedding_id = '${weddingId}')) ` +
    `AS answers) WHERE answers > 0;`
  );
}

/**
 * The SQL for a tier change, ready for `wrangler d1 execute`: one statement to
 * raise, and with `--lower` the refund marking before the lowering, one
 * statement per line. Products are constants from `productsAbove`.
 *
 * Unless `allowAnswers`, a lowering opens with a statement that fails when the
 * wedding holds RSVP answers, so nothing after it in the same `--command` runs:
 * a wedding whose guests have answered is not refunded. A `SELECT` has no
 * `RAISE`, so it hands `json_extract` a path that is no path, and SQLite's
 * error carries the text, which names a count and nothing else.
 */
export function tierChangeToSql(change: TierChange): string {
  const set =
    `UPDATE weddings SET tier = '${change.tier}', tier_source = 'comp', ` +
    `tier_granted_by = '${change.grantedBy}' WHERE id = '${change.weddingId}'`;
  if (change.lower) {
    const refunded = productsAbove(change.tier);
    if (refunded.length === 0) return `${set};`;
    const products = refunded.map((p) => `'${p}'`).join(", ");
    const refund =
      `UPDATE wedding_upgrade_purchases SET status = 'refunded', updated_at = unixepoch() ` +
      `WHERE wedding_id = '${change.weddingId}' AND status = 'succeeded' ` +
      `AND entitlement IN (${products});`;
    const guard = change.allowAnswers ? "" : `${refuseIfAnswered(change.weddingId)}\n`;
    return `${guard}${refund}\n${set};`;
  }
  const below = tiersBelow(change.tier)
    .map((t) => `'${t}'`)
    .join(", ");
  return `${set} AND tier IN (${below});`;
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const lower = args.includes("--lower");
  const allowAnswers = args.includes("--allow-answers");
  const [weddingId, tier, operator] = args.filter(
    (a) => a !== "--lower" && a !== "--allow-answers",
  );
  if (!weddingId || !tier || !operator) {
    process.stderr.write(
      "usage: grant-tier.ts <weddingId> <ivory|gold|crimson> <operator> [--lower [--allow-answers]]\n",
    );
    process.exit(1);
  }
  const change = buildTierChange(weddingId, tier, operator, lower, allowAnswers);
  process.stdout.write(`${tierChangeToSql(change)}\n`);
}
