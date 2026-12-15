import { emailButton } from "./button";
import { utcDay } from "./date";
import type { RenderedEmail } from "./index";

export interface ChangeNoticeData {
  readonly instanceName: string;
  /** What the page is called, lower case: "privacy notice", "terms". */
  readonly document: string;
  /** What changes, in plain words, one line each. */
  readonly changes: ReadonlyArray<string>;
  /** Unix seconds: the UTC midnight of the day the changes take effect. */
  readonly takesEffect: number;
  /** The page. */
  readonly url: string;
}

const esc = (s: string): string =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

const wrap = (bodyHtml: string): string =>
  `<!doctype html><html lang="en"><body style="font-family:system-ui,-apple-system,sans-serif;color:#0a0a0a;max-width:480px;margin:0 auto;padding:24px">${bodyHtml}</body></html>`;

export function renderChangeNotice(data: ChangeNoticeData): RenderedEmail {
  const name = oneLine(data.instanceName);
  const document = oneLine(data.document);
  const page = `${name} ${document}`;
  const day = utcDay(data.takesEffect);

  const subject = `Changes to the ${page}`;
  const intro = `We are changing the ${page}. The changes take effect on ${day}.`;
  const label = `Read the ${document}`;
  const why = `We send this to everyone with a ${name} account when the ${document} changes in a way that matters. It is not marketing, so there is nothing to unsubscribe from.`;
  const leave = `If you do not want to keep your account under the new ${document}, you can ask to delete it: sign in to ${name}, open Settings, then Account, and choose "Delete account…".`;

  const text = [
    intro,
    `What changes:\n${data.changes.map((line) => `- ${line}`).join("\n")}`,
    `${label}: ${data.url}`,
    leave,
    why,
  ].join("\n\n");

  const html = wrap(
    [
      `<h2>${esc(subject)}</h2>`,
      `<p>${esc(intro)}</p>`,
      `<p>What changes:</p>`,
      `<ul>${data.changes.map((line) => `<li style="overflow-wrap:anywhere">${esc(line)}</li>`).join("")}</ul>`,
      emailButton(data.url, label),
      `<p style="color:#666;word-break:break-all">${esc(data.url)}</p>`,
      `<p>${esc(leave)}</p>`,
      `<p style="color:#666">${esc(why)}</p>`,
    ].join(""),
  );

  return { subject, text, html };
}
