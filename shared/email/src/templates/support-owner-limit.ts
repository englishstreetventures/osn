import { emailButtonWithUrl, emailEscape as esc, emailFrame } from "./button";
import { utcDay } from "./date";
import type { RenderedEmail } from "./index";
import { supportOn } from "./support-owner-tickets";

/** Tells the owner that a limit was reached. It holds nothing of any ticket that cites it. */
export interface SupportOwnerLimitData {
  /** The deployment that sent it. All but `production` are named in the subject. */
  readonly env: string;
  /** What ran out, e.g. "Cire's emails for the day". */
  readonly limitName: string;
  /** Unix seconds within the UTC day the limit was reached on. */
  readonly day: number;
  /** What happened, and what to do about it. */
  readonly advice: string;
  readonly inboxUrl: string;
}

export function renderSupportOwnerLimit(data: SupportOwnerLimitData): RenderedEmail {
  const lead = `A limit was reached on ${utcDay(data.day)}: ${data.limitName}.`;
  const text = [lead, data.advice, data.inboxUrl].join("\n\n");
  const html = emailFrame(
    `<p>${esc(lead)}</p><p>${esc(data.advice)}</p>${emailButtonWithUrl(data.inboxUrl, "Open the alert")}`,
  );
  return { subject: `${supportOn(data.env)}: limit reached, ${data.limitName}`, text, html };
}
