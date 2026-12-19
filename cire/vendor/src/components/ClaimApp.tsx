import Button, { proseLinkClass } from "@cire/ui/button";
import Card from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import Loading from "@cire/ui/loading";
import { createSignInPress } from "@cire/ui/sign-in-press";
import { AuthProvider, useAuth } from "@shared/rp-auth/solid";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, createSignal, isPending, onSettled, Show } from "solid-js";

import { CIRE_API_URL } from "../lib/osn";
import { initTheme } from "../lib/preferences";
import { haptic } from "../lib/touch-feedback";
import {
  consumeClaim,
  fetchClaimPreview,
  OrgHasListingError,
  seedClaimedListing,
} from "../lib/vendor-store";
import type { ClaimPreview, OrgSummary } from "../lib/vendor-store";
import OrgPicker from "./OrgPicker";
const CLAIM_TOKEN_KEY = "cire.vendor.claim-token";

function ClaimContent() {
  const { session, authFetch, signIn } = useAuth();
  const press = createSignInPress(() =>
    signIn(new URL("/claim/", window.location.origin).toString()),
  );

  const [token, setToken] = createSignal<string>("");
  const [invalidLink, setInvalidLink] = createSignal(false);
  const [ownedBy, setOwnedBy] = createSignal<OrgSummary | null>(null);

  onSettled(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("token") ?? "";
    if (fromUrl) {
      sessionStorage.setItem(CLAIM_TOKEN_KEY, fromUrl);
      history.replaceState(null, "", "/claim/");
    }
    setToken(fromUrl || (sessionStorage.getItem(CLAIM_TOKEN_KEY) ?? ""));
  });

  const preview = createMemo(
    async (): Promise<{ ready: boolean; value: ClaimPreview | null }> => {
      const t = token();
      if (!t) return { ready: true, value: null };
      try {
        return { ready: true, value: await fetchClaimPreview(t) };
      } catch {
        return { ready: false, value: null };
      }
    },
    { loadingValue: undefined },
  );
  const previewLoading = () => preview() === undefined || isPending(() => preview());
  const previewReady = () => !previewLoading() && preview()?.ready === true;

  const handleClaim = async (org: OrgSummary) => {
    setOwnedBy(null);
    try {
      const listing = await consumeClaim(authFetch, token(), org.id);
      seedClaimedListing(org.id, listing);
      haptic("commit");
      sessionStorage.removeItem(CLAIM_TOKEN_KEY);
      window.location.href = "/#/orgs/" + org.id;
    } catch (err) {
      haptic("reject");
      if (err instanceof OrgHasListingError) {
        setOwnedBy(org);
        return;
      }
      sessionStorage.removeItem(CLAIM_TOKEN_KEY);
      setInvalidLink(true);
    }
  };

  const isDead = () => invalidLink() || (previewReady() && preview()?.value === null);

  return (
    <div class="flex flex-col gap-8">
      <Show when={isDead()}>
        <Notice tone="danger" alert={invalidLink()}>
          This invite link is no longer valid. Ask whoever sent it for a new one.
        </Notice>
      </Show>

      <Show when={previewLoading()}>
        <Loading label="Checking invite…" />
      </Show>

      <Show when={previewReady() && preview()?.value !== null && !invalidLink()}>
        <Card tone="accent">
          <Eyebrow>You've been invited to claim</Eyebrow>
          <p class="font-display text-text text-ui-xl leading-ui-tight font-light">
            {preview()?.value?.name}
          </p>
        </Card>

        <Show
          when={session() !== null && session() !== undefined}
          fallback={
            <div class="flex flex-col gap-4">
              <p class="font-body text-text-muted text-ui-base leading-ui-normal">
                Sign in with your musubi account to continue. We'll bring you straight back here.
              </p>
              <Button variant="primary" onClick={() => press.press()} class="self-start">
                {press.label()}
              </Button>
              <output class="sr-only">{press.status()}</output>
            </div>
          }
        >
          <div class="flex flex-col gap-4">
            <Eyebrow as="h2">Choose the organisation that owns this listing</Eyebrow>
            <Show when={ownedBy()}>
              {(org) => (
                <Notice tone="warn" alert>
                  {org().name} already has a directory listing, and an organisation can have only
                  one. Pick another organisation, or{" "}
                  {/* oxlint-disable-next-line house/no-control-in-live-region -- cire/vendor renders no Dialog or Modal, so no open dialog leaves this control pressable behind it */}
                  <a class={proseLinkClass()} href={`/#/orgs/${encodeURIComponent(org().id)}`}>
                    edit {org().name}'s listing
                  </a>
                  .
                </Notice>
              )}
            </Show>
            <OrgPicker onPick={(org) => void handleClaim(org)} />
          </div>
        </Show>
      </Show>
    </div>
  );
}

/**
 * Root island for the /claim page. Reads the invite token from the URL,
 * immediately strips it from the visible URL (security), fetches the preview,
 * and walks the user through sign-in → org pick → consume claim.
 */
export default function ClaimApp() {
  onSettled(() => {
    return initTheme();
  });

  return (
    <AuthProvider config={{ apiBase: CIRE_API_URL }}>
      <ClaimContent />
    </AuthProvider>
  );
}
