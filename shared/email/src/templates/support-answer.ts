import { emailEscape as esc, emailFrame } from "./button";
import { utcDay } from "./date";
import type { RenderedEmail } from "./index";

/** An answer from support, to someone who was signed out and can read it nowhere else. It never holds their own words. */
export interface SupportAnswerData {
  readonly productName: string;
  /** What they were shown when they wrote, e.g. "CS-7K4M2Q". */
  readonly reference: string;
  /** Unix seconds: when they wrote. */
  readonly askedAt: number;
  /** What support wrote, its line breaks kept. */
  readonly answer: string;
}

export function renderSupportAnswer(data: SupportAnswerData): RenderedEmail {
  const support = `${data.productName} support`;
  const lead = `You wrote to ${support} on ${utcDay(data.askedAt)}. This is our answer.`;
  const again = `To write to us again, reply to this email. Your reference is ${data.reference}.`;
  const mistake = `If you didn't write to us, someone may have typed your address by mistake, and you can ignore this email.`;
  const text = [lead, data.answer, again, mistake].join("\n\n");
  const html = emailFrame(
    `<p>${esc(lead)}</p><p dir="auto">${esc(data.answer).replaceAll("\n", "<br>")}</p><p style="color:#666">${esc(again)}</p><p style="color:#666">${esc(mistake)}</p>`,
  );
  return { subject: `Answer from ${support} (${data.reference})`, text, html };
}
