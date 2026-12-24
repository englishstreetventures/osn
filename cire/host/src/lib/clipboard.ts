import { haptic } from "./touch-feedback";

/**
 * Copy `text` to the clipboard, returning whether it succeeded. Prefers the
 * async Clipboard API; falls back to a hidden-textarea `execCommand('copy')`
 * for non-secure contexts (HTTP / older browsers) where `navigator.clipboard`
 * is unavailable. Never throws — a failure resolves to `false` so the caller can
 * surface a "copy this manually" affordance instead of crashing.
 *
 * Every copy in the portal comes through here, so the haptic lives here too: a
 * copy is the one action whose whole result is invisible — nothing on screen
 * changes, and the toast that follows is easy to miss on a phone held at arm's
 * length. The buzz is the receipt.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  const ok = await writeClipboard(text);
  haptic(ok ? "commit" : "reject");
  return ok;
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}

  try {
    if (typeof document === "undefined") return false;
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
