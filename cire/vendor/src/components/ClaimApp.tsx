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
/** Where the invite token waits while the vendor is away signing in. */
const CLAIM_TOKEN_KEY = "cire.vendor.claim-token";

function ClaimContent() {
  const { session, authFetch, signIn } = useAuth();
  // The same press as the sign-in page's: "Connecting to musubi…" once
  // pressed, a second press ignored and announced, and the button back after
  // a back-forward restore or a navigation that never completes.
  const press = createSignInPress(() =>
    signIn(new URL("/claim/", window.location.origin).toString()),
  );

  // Step 1: Read token from URL and immediately strip it from the visible URL.
  // Guard typeof window — this component is only used client:only but be safe.
  const [token, setToken] = createSignal<string>("");
  const [invalidLink, setInvalidLink] = createSignal(false);
  // The org last picked already owns a listing. The token is still live.
  const [ownedBy, setOwnedBy] = createSignal<OrgSummary | null>(null);

  onSettled(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("token") ?? "";
    if (fromUrl) {
      // Sign-in is a redirect to musubi and back, so the page unloads and an
      // in-memory token would not survive it. Park it in sessionStorage:
      // same-origin, tab-scoped, and dropped as soon as the claim lands.
      sessionStorage.setItem(CLAIM_TOKEN_KEY, fromUrl);
      // Immediately strip the token from the URL to prevent it appearing in
      // browser history, referrer headers, or server logs.
      history.replaceState(null, "", "/claim/");
    }
    setToken(fromUrl || (sessionStorage.getItem(CLAIM_TOKEN_KEY) ?? ""));
  });

  // Step 2: Fetch invite preview (unauthenticated).
  // Read outside any `<Loading>`: `undefined` until the first answer. A
  // failed fetch is kept as a value (`ready: false`) and draws nothing, as it
  // did.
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

  // Step 4: Consume the claim on org pick.
  const handleClaim = async (org: OrgSummary) => {
    setOwnedBy(null);
    try {
      const listing = await consumeClaim(authFetch, token(), org.id);
      // Hand the listing forward across the full-page redirect below, so the
      // editor doesn't re-fetch what this call already got back.
      seedClaimedListing(org.id, listing);
      haptic("commit");
      sessionStorage.removeItem(CLAIM_TOKEN_KEY);
      window.location.href = "/#/orgs/" + org.id;
    } catch (err) {
      haptic("reject");
      // The server refused this org before spending the token: keep it parked
      // so the vendor can pick another org.
      if (err instanceof OrgHasListingError) {
        setOwnedBy(org);
        return;
      }
      // Spent or rejected either way — do not leave it parked for a reload.
      sessionStorage.removeItem(CLAIM_TOKEN_KEY);
      setInvalidLink(true);
    }
  };

  const isDead = () => invalidLink() || (previewReady() && preview()?.value === null);

  return (
    <div class="flex flex-col gap-8">
      {/* Invalid / expired / consumed token. It was a bare grey line of text
          before, which is the same treatment the page gives its body copy — the
          one message on this page that means "stop" read as prose. `alert` only
          on the branch reached by *doing* something (a claim that came back
          rejected), not on the one that was already true when the page loaded. */}
      <Show when={isDead()}>
        <Notice tone="danger" alert={invalidLink()}>
          This invite link is no longer valid. Ask whoever sent it for a new one.
        </Notice>
      </Show>

      <Show when={previewLoading()}>
        <Loading label="Checking invite…" />
      </Show>

      {/* Valid preview — show invite banner */}
      <Show when={previewReady() && preview()?.value !== null && !invalidLink()}>
        <Card tone="accent">
          <Eyebrow>You've been invited to claim</Eyebrow>
          <p class="font-display text-text text-ui-xl leading-ui-tight font-light">
            {preview()?.value?.name}
          </p>
        </Card>

        {/* Auth gate */}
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
  // This page is its own document, so it needs its own subscription to the OS
  // theme — `VendorApp` is not mounted here to do it.
  onSettled(() => {
    return initTheme();
  });

  return (
    <AuthProvider config={{ apiBase: CIRE_API_URL }}>
      <ClaimContent />
    </AuthProvider>
  );
}
