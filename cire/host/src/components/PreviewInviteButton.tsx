import Button from "@cire/ui/button";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { createSignal } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { CIRE_WEB_URL } from "../lib/osn";

/**
 * "Preview invite" button. Provisions (or fetches) the wedding's host preview
 * code via the member-gated `/preview-code` endpoint — any wedding role,
 * including a read-only `viewer`, may mint one, because seeing the invite as a
 * guest sees it is part of the read experience — then opens the guest
 * invite in a new tab with `?code=<publicId>` so the organiser sees every
 * event exactly as a guest would, and with `envelope=1` so the wedding's
 * envelope opens first if it has one. The host code is preview-only — the API
 * blocks it from submitting RSVPs.
 */
export default function PreviewInviteButton(props: { weddingId: string }) {
  const { authFetch } = useAuth();
  const [loading, setLoading] = createSignal(false);

  async function preview() {
    if (loading()) return;
    setLoading(true);

    const win = window.open("", "_blank");
    if (win) win.opener = null;

    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/preview-code")), {
        method: "POST",
      });
      if (res.status === 401) {
        win?.close();
        redirectToLogin();
        return;
      }
      if (!res.ok) {
        win?.close();
        toast.error("Could not open a preview. Please try again.");
        return;
      }
      const body = (await res.json()) as { publicId: string; slug: string };
      const guestUrl = `${CIRE_WEB_URL}/cire/invite?slug=${encodeURIComponent(body.slug)}&code=${encodeURIComponent(body.publicId)}&envelope=1`;
      if (win) {
        win.location.href = guestUrl;
      } else {
        window.location.assign(guestUrl);
      }
    } catch (err) {
      win?.close();
      if (isAuthExpired(err)) {
        redirectToLogin();
        return;
      }
      toast.error("Could not open a preview. Is the API running?");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button
      variant="outline"
      size="sm"
      type="button"
      onClick={() => void preview()}
      disabled={loading()}
      aria-busy={loading() ? "true" : "false"}
      class="h-(--bar-button) disabled:cursor-default @max-[20rem]/frame:w-(--bar-button)"
    >
      <span aria-hidden="true" class="text-ui-sm leading-none @2xl/frame:hidden">
        ◎
      </span>
      <span class="sr-only @2xl/frame:not-sr-only">
        {loading() ? "Preparing…" : "Preview invite"}
      </span>
    </Button>
  );
}
