import { priceDecimals } from "@cire/places";

const MAX_AMOUNT = 9_000_000_000_000;

const PLAIN = /^(?:\d+\.?\d*|\.\d+)$/;

/** An amount in minor units as it is typed: `amountText(120050, "AUD")` → `"1200.50"`, and `"1200"` for a whole one. */
export function amountText(minor: number, currency: string): string {
  const decimals = priceDecimals(currency);
  const major = minor / 10 ** decimals;
  return Number.isInteger(major) ? String(major) : major.toFixed(decimals);
}

/** An amount as {@link readAmount} takes one, with the decimals the currency has: `"1200.50"`, or `"1200"` in yen. */
export function exampleAmount(currency: string): string {
  const decimals = priceDecimals(currency);
  return decimals === 0 ? "1200" : (1200.5).toFixed(decimals);
}

/**
 * A package's amount as it was typed, in the currency's minor units, or why it
 * cannot be one. The decimals are counted as typed and never rounded or
 * dropped: "4.500" in euros is as likely to mean four thousand five hundred.
 */
export function readAmount(
  text: string,
  currency: string,
): { minor: number } | { problem: string } {
  const typed = text.trim();
  if (typed === "") return { problem: "Write an amount, or choose “No price”." };
  if (!PLAIN.test(typed)) {
    return {
      problem: `Write the amount like ${exampleAmount(currency)}, with no commas or symbols.`,
    };
  }
  const decimals = priceDecimals(currency);
  const [whole = "", fraction = ""] = typed.split(".");
  if (fraction.length > decimals) {
    return {
      problem:
        decimals === 0
          ? `Amounts in ${currency} have no decimals.`
          : `Amounts in ${currency} have up to ${decimals} decimals, like ${exampleAmount(currency)}.`,
    };
  }
  const minor = Number(whole + fraction.padEnd(decimals, "0"));
  return minor > MAX_AMOUNT ? { problem: "That amount is too high." } : { minor };
}
