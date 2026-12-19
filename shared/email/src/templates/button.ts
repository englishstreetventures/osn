/** Escapes text for an HTML body or a double-quoted attribute. */
export const emailEscape = (s: string): string =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export const emailButton = (url: string, label: string): string =>
  `<p><a href="${emailEscape(url)}" style="display:inline-block;padding:12px 24px;background:#0a0a0a;color:#fff;text-decoration:none;border-radius:6px">${emailEscape(label)}</a></p>`;

/** The button, then its link written out, for a client that draws no button. */
export const emailButtonWithUrl = (url: string, label: string): string =>
  `${emailButton(url, label)}<p style="color:#666;word-break:break-all">${emailEscape(url)}</p>`;

/** The page every template's HTML body sits in. */
export const emailFrame = (bodyHtml: string): string =>
  `<!doctype html><html lang="en"><body style="font-family:system-ui,-apple-system,sans-serif;color:#0a0a0a;max-width:480px;margin:0 auto;padding:24px;overflow-wrap:anywhere">${bodyHtml}</body></html>`;
