import type { RenderedEmail } from "./index";

/** One currency's money gifts, already formatted. */
export interface RegistryGiftSummaryTotal {
  /** ISO code, e.g. "AUD". */
  readonly currency: string;
  /** The total, formatted in `currency`, e.g. "A$1,134.50". */
  readonly total: string;
  /** How many gifts it adds, or null where the record does not know. */
  readonly count: number | null;
}

/** One money gift, as the couple were given it. */
export interface RegistryGiftSummaryGift {
  /** `YYYY-MM-DD` the gift was given. */
  readonly on: string;
  /** The amount as given, formatted in its own currency. */
  readonly amount: string;
  /**
   * The gift's currency when it is not the couple's — it is then outside their
   * total and the line says so. Null for a gift in the couple's currency.
   */
  readonly otherCurrency: string | null;
}

export interface RegistryGiftSummaryData {
  /** The wedding as the couple named it, e.g. "Ama & Jonah". */
  readonly weddingName: string;
  /**
   * The `YYYY-MM-DD` the retained period counted from, and the rule that set
   * it: `final-event`, the last event, a year before the deletion; or
   * `created`, the day the wedding was created, three years before, for a
   * wedding whose event dates cire could not read, or with no events.
   */
  readonly retainedFrom: { readonly rule: "final-event" | "created"; readonly on: string };
  /** `YYYY-MM-DD` the sweep ran and the detail went. */
  readonly sweptOn: string;
  /** Money gifts that actually settled, in every currency. */
  readonly giftCount: number;
  /** The couple's currency — the wedding's own. */
  readonly giftCurrency: string;
  /**
   * One total per currency gifts came in: the couple's currency first, then
   * the rest in code order. Empty when no money gift settled.
   */
  readonly giftTotals: readonly RegistryGiftSummaryTotal[];
  /** Each money gift, oldest first. */
  readonly gifts: readonly RegistryGiftSummaryGift[];
  /** Gifts counted in `giftCount` but not in `gifts`. */
  readonly giftsUnlisted: number;
  /** Gifts from the couple's list: marked bought, and still reserved. */
  readonly listPurchased: number;
  readonly listReserved: number;
}

const esc = (s: string): string =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const wrap = (bodyHtml: string): string =>
  `<!doctype html><html lang="en"><body style="font-family:system-ui,-apple-system,sans-serif;color:#0a0a0a;max-width:480px;margin:0 auto;padding:24px">${bodyHtml}</body></html>`;

function moneyLine(data: RegistryGiftSummaryData): string {
  if (data.giftCount === 0 || data.giftTotals.length === 0) return "Money gifts: none";
  const [only] = data.giftTotals;
  if (data.giftTotals.length === 1 && only && only.currency === data.giftCurrency) {
    return `Money gifts: ${data.giftCount}, totalling ${only.total}`;
  }
  const parts = data.giftTotals.map((t) =>
    t.count === null
      ? `in ${t.currency}, totalling ${t.total}`
      : `${t.count} in ${t.currency}, totalling ${t.total}`,
  );
  return `Money gifts: ${data.giftCount} — ${parts.join("; ")}`;
}

function whenLine(
  rule: RegistryGiftSummaryData["retainedFrom"]["rule"],
  name: string,
  on: string,
): string {
  return rule === "created"
    ? `Three years have passed since ${name} was created on Cire, on ${on}, and we could not read the dates of all its events, or it has none.`
    : `A year has passed since the last event of ${name}, on ${on}.`;
}

export function renderRegistryGiftSummary(data: RegistryGiftSummaryData): RenderedEmail {
  const subject = `Your gift record from ${data.weddingName}`;
  const money = moneyLine(data);
  const listLine = `Gifts from your list: ${data.listPurchased} bought, ${data.listReserved} reserved`;
  const coupleHasTotal = data.giftTotals.some((t) => t.currency === data.giftCurrency);
  const outsideNote = (currency: string): string =>
    coupleHasTotal
      ? `Given in ${currency} — outside the ${data.giftCurrency} total`
      : `Given in ${currency}`;
  const listed = data.gifts.length > 0;
  const n = data.giftsUnlisted;
  const unlisted =
    n === 0
      ? null
      : listed
        ? `And ${n} more money ${n === 1 ? "gift" : "gifts"}, counted above but not listed one by one.`
        : `${n} money ${n === 1 ? "gift is" : "gifts are"} counted above but not listed one by one.`;

  const textList = listed
    ? [
        ``,
        `Each money gift, by the day it was given:`,
        ``,
        ...data.gifts.flatMap((g) => [
          `  ${g.on}  ${g.amount}`,
          ...(g.otherCurrency === null ? [] : [`              ${outsideNote(g.otherCurrency)}`]),
        ]),
        ...(unlisted === null ? [] : [``, `  ${unlisted}`]),
      ]
    : unlisted === null
      ? []
      : [``, `  ${unlisted}`];

  const text = [
    `Hello,`,
    ``,
    `${whenLine(data.retainedFrom.rule, data.weddingName, data.retainedFrom.on)} As we said we would, we have now deleted the guest data from that wedding: who gave each gift, and any message they sent with it.`,
    ``,
    `We counted it first. Here is what your registry held, as of ${data.sweptOn}:`,
    ``,
    `  ${money}`,
    `  ${listLine}`,
    ...textList,
    ``,
    `We kept the amount and the day of each money gift, so you can still see what you were given. Who gave it, and any message they sent, are gone. We have not kept a copy and we cannot get them back. The payments themselves are still in your own payment account and your bank records.`,
    ``,
    `Please keep this email. It is the record we kept for you.`,
    ``,
    `Cire Weddings`,
  ].join("\n");

  const htmlList = listed
    ? `<p>Each money gift, by the day it was given:</p>` +
      `<ul style="list-style:none;padding:0;margin:0 0 16px">` +
      data.gifts
        .map(
          (g) =>
            `<li style="margin:0 0 6px">${esc(g.on)} · ${esc(g.amount)}` +
            (g.otherCurrency === null
              ? ""
              : `<br><span style="font-size:13px;color:#666">${esc(outsideNote(g.otherCurrency))}</span>`) +
            `</li>`,
        )
        .join("") +
      (unlisted === null ? "" : `<li style="margin:8px 0 0">${esc(unlisted)}</li>`) +
      `</ul>`
    : unlisted === null
      ? ""
      : `<p>${esc(unlisted)}</p>`;

  const html = wrap(
    `<h2>Your gift record from ${esc(data.weddingName)}</h2>` +
      `<p>Hello,</p>` +
      `<p>${whenLine(data.retainedFrom.rule, esc(data.weddingName), esc(data.retainedFrom.on))} As we said we would, we have now deleted the guest data from that wedding: who gave each gift, and any message they sent with it.</p>` +
      `<p>We counted it first. Here is what your registry held, as of ${esc(data.sweptOn)}:</p>` +
      `<ul><li>${esc(money)}</li><li>${esc(listLine)}</li></ul>` +
      htmlList +
      `<p>We kept the amount and the day of each money gift, so you can still see what you were given. Who gave it, and any message they sent, are gone. We have not kept a copy and we cannot get them back. The payments themselves are still in your own payment account and your bank records.</p>` +
      `<p style="color:#666;font-size:14px">Please keep this email. It is the record we kept for you.</p>` +
      `<p style="color:#666;font-size:14px">Cire Weddings</p>`,
  );

  return { subject, text, html };
}
