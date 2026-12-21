const PREFIX = "/verify/";

const STORAGE_KEY = "osn.verify.link";

interface StoredLink {
  readonly requestId: string;
  readonly secret: string;
}

let captured: StoredLink | null = null;

function readStoredLink(): StoredLink | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLink> | null;
    if (
      !parsed ||
      typeof parsed.requestId !== "string" ||
      typeof parsed.secret !== "string" ||
      !parsed.requestId ||
      !parsed.secret
    ) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return { requestId: parsed.requestId, secret: parsed.secret };
  } catch {
    return null;
  }
}

function writeStoredLink(value: StoredLink | null): void {
  try {
    if (value === null) window.sessionStorage.removeItem(STORAGE_KEY);
    else window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {}
}

/** The request id in `/verify/<request id>`, or null on any other path. */
export function emailLinkRequestId(pathname: string): string | null {
  if (!pathname.startsWith(PREFIX)) return null;
  const id = pathname.slice(PREFIX.length).replace(/\/$/, "");
  return id && !id.includes("/") ? id : null;
}

/**
 * Reads `/verify/<id>#<secret>` once, keeps the secret in memory and tab-scoped
 * `sessionStorage` so a pull-to-refresh on mobile survives, and clears the fragment.
 */
export function captureEmailLinkSecret(): void {
  if (typeof window === "undefined") return;
  const requestId = emailLinkRequestId(window.location.pathname);
  if (!requestId) return;
  const secret = window.location.hash.slice(1);
  if (secret) {
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search,
    );
    captured = { requestId, secret };
    writeStoredLink(captured);
    return;
  }
  const stored = readStoredLink();
  if (stored?.requestId === requestId) captured = stored;
}

/** The secret captured for `requestId`, or null when this tab holds none for it. */
export function emailLinkSecret(requestId: string): string | null {
  if (captured?.requestId === requestId) return captured.secret;
  if (typeof window === "undefined") return null;
  const stored = readStoredLink();
  if (stored?.requestId !== requestId) return null;
  captured = stored;
  return stored.secret;
}

/** Drops the stored secret for `requestId` (or any held secret when omitted) once finished. */
export function clearEmailLinkSecret(requestId?: string): void {
  if (requestId === undefined || captured?.requestId === requestId) captured = null;
  if (typeof window === "undefined") return;
  if (requestId === undefined) {
    writeStoredLink(null);
    return;
  }
  const stored = readStoredLink();
  if (stored?.requestId === requestId) writeStoredLink(null);
}
