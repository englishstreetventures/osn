const PREFIX = "/verify/";

let captured: { readonly requestId: string; readonly secret: string } | null = null;

/** The request id in `/verify/<request id>`, or null on any other path. */
export function emailLinkRequestId(pathname: string): string | null {
  if (!pathname.startsWith(PREFIX)) return null;
  const id = pathname.slice(PREFIX.length).replace(/\/$/, "");
  return id && !id.includes("/") ? id : null;
}

/** Reads `/verify/<id>#<secret>` once, keeps the secret, and clears the fragment. */
export function captureEmailLinkSecret(): void {
  if (typeof window === "undefined") return;
  const requestId = emailLinkRequestId(window.location.pathname);
  const secret = window.location.hash.slice(1);
  if (!requestId || !secret) return;
  window.history.replaceState(
    window.history.state,
    "",
    window.location.pathname + window.location.search,
  );
  captured = { requestId, secret };
}

/** The secret captured for `requestId`, or null when this page load never held one. */
export function emailLinkSecret(requestId: string): string | null {
  return captured?.requestId === requestId ? captured.secret : null;
}
