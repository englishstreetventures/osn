/**
 * The page a link in one of cire's emails opens, for a reader who is signed in
 * nowhere: the RSVP digest's stop link and the links in a guest's email. A
 * whole document with no script and nothing to load, so it works in any
 * browser and under the strictest policy. `body` is HTML.
 */
export const linkPage = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><style>body{font-family:system-ui,-apple-system,sans-serif;color:#0a0a0a;max-width:480px;margin:0 auto;padding:48px 24px;line-height:1.5}button{font:inherit;padding:10px 22px;border-radius:999px;border:1px solid #0a0a0a;background:#0a0a0a;color:#fff;cursor:pointer}p.muted{color:#666;font-size:14px}</style></head><body>${body}<p class="muted">Cire Weddings</p></body></html>`;

/** A {@link linkPage} as an answer: never stored, never framed, its URL never sent on. */
export const linkPageResponse = (body: string, status: number): Response =>
  new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  });

const TOO_MANY = linkPage(
  "Too many tries",
  `<h1>Please wait a minute</h1><p>Too many people opened a link like this at once. Nothing was changed. Try again in a minute.</p>`,
);

/** The 429 for a link a person opens, in place of the API's JSON. */
export const tooManyLinksResponse = (): Response => linkPageResponse(TOO_MANY, 429);
