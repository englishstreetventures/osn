import type { APIRoute } from "astro";

import { serialiseVisitsOffCookies } from "../../lib/consent/cookie";

export const prerender = false;

/**
 * Remember that this browser's visits are not to be counted. The page asks for
 * it after a guest switches the visit count off, because a cookie set by a
 * response outlives one the page writes (see `VISITS_OFF_MAX_AGE_SECONDS`).
 *
 * The answer is the same for everyone and depends on nothing in the request but
 * its scheme. It can only turn counting off.
 */
export const POST: APIRoute = ({ url }) => {
  const headers = new Headers({ "Cache-Control": "no-store" });
  for (const cookie of serialiseVisitsOffCookies(url.protocol === "https:")) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(null, { status: 204, headers });
};
