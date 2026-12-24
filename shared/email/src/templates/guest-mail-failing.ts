import { emailEscape, emailFrame } from "./button";
import type { RenderedEmail } from "./index";

/** Why Cire's emails to wedding guests stopped going. */
export const GUEST_MAIL_TROUBLES = [
  "daily_quota",
  "monthly_quota",
  "refused",
  "no_answer",
] as const;
/** One of {@link GUEST_MAIL_TROUBLES}. */
export type GuestMailTrouble = (typeof GUEST_MAIL_TROUBLES)[number];

/** The operator's alert that guest email is failing. It names no guest and no wedding. */
export interface GuestMailFailingData {
  readonly env: "dev" | "production";
  readonly reason: GuestMailTrouble;
}

const WHY = {
  daily_quota:
    "Resend answered that the daily sending quota is spent. It starts again at midnight UTC.",
  monthly_quota:
    "Resend answered that the monthly sending quota is spent. Nothing goes until the month ends or the plan changes.",
  refused:
    "An email could not be built, or Resend refused the whole request. Check that RESEND_API_KEY is valid and that the sender's domain is verified.",
  no_answer: "Resend did not answer, twice. Check its status page.",
} as const satisfies Readonly<Record<GuestMailTrouble, string>>;

const RUNBOOK = "wiki/cire/cire-guest-comms.md";

/** The operator's alert, by the first failure of its reason in a UTC day. */
export function renderGuestMailFailing({ env, reason }: GuestMailFailingData): RenderedEmail {
  const lines = [
    "Emails to wedding guests are not going out.",
    WHY[reason],
    "The email a guest gets for saving their address waits up to 3 days and is tried again. After that it is dropped.",
  ];
  const runbook = (page: string) =>
    `The runbook is ${page}, "The operator's alert". There is one alert a day for each reason.`;
  return {
    subject: `Cire${env === "production" ? "" : " (dev)"}: guest email is failing`,
    text: [...lines, runbook(RUNBOOK)].join("\n\n"),
    html: emailFrame(
      lines.map((line) => `<p>${emailEscape(line)}</p>`).join("") +
        `<p style="color:#666;font-size:14px">${runbook(`<code>${RUNBOOK}</code>`)}</p>`,
    ),
  };
}
