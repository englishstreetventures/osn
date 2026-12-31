import Button, { proseLinkClass } from "@cire/ui/button";
import Card from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import Loading from "@cire/ui/loading";
import { RetryAction } from "@cire/ui/session-outage";
import { createSignInPress } from "@cire/ui/sign-in-press";
import { AuthProvider, useAuth } from "@shared/rp-auth/solid";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, flush, onSettled, Show } from "solid-js";

import { forgetPerson, friendlyError, redirectToLogin } from "../lib/api";
import { reloadOnRestore } from "../lib/bfcache";
import { forgetClaimToken, keepClaimToken, keptClaimToken } from "../lib/claim-token";
import { CIRE_API_URL } from "../lib/osn";
import { initTheme } from "../lib/preferences";
import { haptic } from "../lib/touch-feedback";
import {
  ClaimAnswerLostError,
  claimIsDead,
  consumeClaim,
  fetchClaimPreview,
  needsAdmin,
  OrgHasListingError,
  seedClaimedListing,
} from "../lib/vendor-store";
import type { ClaimPreview, OrgSummary } from "../lib/vendor-store";
import OrgPicker from "./OrgPicker";

const CLAIM_FAILED =
  "Your claim didn't go through. Your invite still works, so pick the organisation again.";

type Invite =
  | { state: "reading" }
  | { state: "unread"; words: string }
  | { state: "open"; listing: ClaimPreview }
  | { state: "dead"; answersPress: boolean };

type Refusal =
  | { why: "has_listing" | "needs_admin"; org: OrgSummary }
  | { why: "answer_lost" }
  | { why: "failed"; words: string };

function Refused(props: { refusal: Refusal }) {
  return (
    <Notice tone={props.refusal.why === "failed" ? "danger" : "warn"} alert>
      <span class="wrap-anywhere">{refusalWords(props.refusal)}</span>
    </Notice>
  );
}

function refusalWords(refusal: Refusal) {
  if (refusal.why === "failed") return refusal.words;
  if (refusal.why === "answer_lost") {
    return (
      <>
        We couldn't tell whether your claim went through.{" "}
        <a class={proseLinkClass()} href="/">
          Check your listings
        </a>{" "}
        before you try again.
      </>
    );
  }
  const { id, name } = refusal.org;
  if (refusal.why === "needs_admin") {
    return `An admin of ${name} has to claim this listing. This link still works for them.`;
  }
  return (
    <>
      {name} already has a directory listing, and an organisation can have only one. Pick another
      organisation, or{" "}
      <a class={proseLinkClass()} href={`/#/orgs/${encodeURIComponent(id)}`}>
        edit {name}'s listing
      </a>
      .
    </>
  );
}

function ClaimContent() {
  const { session, authFetch, signIn } = useAuth();
  const press = createSignInPress(() =>
    signIn(new URL("/claim/", window.location.origin).toString()),
  );

  let token = "";
  let claiming = false;
  let landing: HTMLDivElement | undefined;
  const [invite, setInvite] = createSignal<Invite>({ state: "reading" });
  const [checking, setChecking] = createSignal(false);
  const [refusal, setRefusal] = createSignal<Refusal | null>(null);

  const at = <State extends Invite["state"]>(state: State) => {
    const now = invite();
    return now.state === state ? (now as Extract<Invite, { state: State }>) : undefined;
  };

  const land = (next: Invite) => {
    setInvite(next);
    flush();
    if (document.activeElement === document.body) landing?.focus();
  };

  const readInvite = async (answersPress: boolean): Promise<Invite> => {
    if (!token) return { state: "dead", answersPress };
    try {
      const listing = await fetchClaimPreview(token);
      if (listing) return { state: "open", listing };
      forgetClaimToken();
      return { state: "dead", answersPress };
    } catch {
      return { state: "unread", words: "We couldn't open your invite." };
    }
  };

  const retry = async () => {
    setChecking(true);
    const next = await readInvite(true);
    setChecking(false);
    if (next.state === "unread") setInvite(next);
    else land(next);
  };

  onSettled(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("token") ?? "";
    if (fromUrl) {
      keepClaimToken(fromUrl);
      history.replaceState(null, "", "/claim/");
    }
    token = fromUrl || keptClaimToken();
    void readInvite(false).then(setInvite);
    return reloadOnRestore();
  });

  const refusalOf = (err: unknown, org: OrgSummary): Refusal => {
    if (err instanceof OrgHasListingError) return { why: "has_listing", org };
    if (needsAdmin(err)) return { why: "needs_admin", org };
    if (err instanceof ClaimAnswerLostError) return { why: "answer_lost" };
    const notAMember = err instanceof Error && err.message === "not_org_member";
    return { why: "failed", words: notAMember ? friendlyError(err) : CLAIM_FAILED };
  };

  const handleClaim = async (org: OrgSummary) => {
    if (claiming) return;
    claiming = true;
    setRefusal(null);
    try {
      const listing = await consumeClaim(authFetch, token, org.id);
      seedClaimedListing(org.id, listing);
      haptic("commit");
      forgetClaimToken();
      window.location.href = "/#/orgs/" + org.id;
    } catch (err) {
      haptic("reject");
      claiming = false;
      if (claimIsDead(err)) {
        forgetClaimToken();
        land({ state: "dead", answersPress: true });
      } else setRefusal(refusalOf(err, org));
    }
  };

  return (
    <div class="flex flex-col gap-8">
      <Show when={at("dead")}>
        {(dead) => (
          <div ref={landing} tabindex="-1" class="rounded-ui-sm">
            <Notice tone="danger" alert={dead().answersPress}>
              This invite link is no longer valid. Ask whoever sent it for a new one.
            </Notice>
          </div>
        )}
      </Show>

      <Show when={at("reading")}>
        <Loading label="Checking invite…" />
      </Show>

      <Show when={at("unread")}>
        <Notice
          tone="danger"
          alert
          action={<RetryAction checking={checking()} onRetry={() => void retry()} />}
        >
          <Show when={at("unread")} keyed>
            {(unread) => <span>{unread.words}</span>}
          </Show>
        </Notice>
      </Show>

      <Show when={at("open")}>
        <div ref={landing} tabindex="-1" class="rounded-ui-lg">
          <Card tone="accent">
            <Eyebrow>You've been invited to claim</Eyebrow>
            <p class="font-display text-text text-ui-xl leading-ui-tight font-light wrap-anywhere">
              {at("open")?.listing.name}
            </p>
          </Card>
        </div>

        <Show
          when={session() !== null && session() !== undefined}
          fallback={
            <div class="flex flex-col gap-4">
              <p class="font-body text-text-muted text-ui-base leading-ui-normal">
                Sign in with your Musubi account to continue. We'll bring you straight back here.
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
            <Show when={refusal()} keyed>
              {(refused) => <Refused refusal={refused} />}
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
    <AuthProvider
      config={{ apiBase: CIRE_API_URL }}
      onSignedOutElsewhere={() => {
        forgetPerson();
        redirectToLogin();
      }}
    >
      <ClaimContent />
    </AuthProvider>
  );
}
