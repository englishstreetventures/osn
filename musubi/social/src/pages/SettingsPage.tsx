import { ProfileOnboarding } from "@osn/auth-ui/ProfileOnboarding";
import type { UnsavedCodes } from "@osn/auth-ui/RecoveryCodesView";
import type { Session } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { clsx } from "@shared/ui/lib/utils";
import { buttonVariants } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Input } from "@shared/ui/ui/input";
import { Label } from "@shared/ui/ui/label";
import { A, useBeforeLeave, useLocation, useNavigate } from "@solidjs/router";
import { createEffect, createMemo, createSignal, lazy, Show, Suspense } from "solid-js";

import { AccountDataActions } from "../components/AccountDataActions";
import { AppRowsLoading } from "../components/AppRowsLoading";
import { ProfileAvatar } from "../components/Avatars";
import { ProfilesSection } from "../components/ProfilesSection";
import { ResponsiveSkeleton } from "../components/ResponsiveSkeleton";
import { SectionTabs } from "../components/SectionTabs";
import { SignedOutNote } from "../components/SignedOutNote";
import { PRODUCT_NAME } from "../lib/auth";
import { openCreateProfile, preloadCreateProfile } from "../lib/create-profile";
import { usePageTitle } from "../lib/page-title";
import { useProfileCapReached } from "../lib/profile-cap";
import { getTokenClaims } from "../lib/utils";

// Code-split the Security section so `@simplewebauthn/browser` is only
// fetched when the user opens that tab.
const SecuritySection = lazy(() => import("../components/SecuritySection"));
const ConnectedAppsSection = lazy(() =>
  import("../components/ConnectedAppsSection").then((m) => ({ default: m.ConnectedAppsSection })),
);

type Section = "profile" | "account" | "security" | "apps";

const SECTIONS: { value: Section; label: string }[] = [
  { value: "profile", label: "Profile" },
  { value: "account", label: "Account" },
  { value: "security", label: "Security" },
  { value: "apps", label: "Connected apps" },
];

/**
 * The tab named by the URL fragment (`/settings#security`), falling back to
 * Profile for a missing or unknown one. Other apps deep-link in: the cire
 * organiser portal sends people to `#security`, because passkeys are bound to
 * this origin's RP ID and can only be managed here.
 */
function sectionFromHash(hash: string): Section {
  const value = hash.replace(/^#/, "");
  return SECTIONS.some((s) => s.value === value) ? (value as Section) : "profile";
}

export function SettingsPage() {
  const { session, profiles, activeProfileId } = useAuth();
  const capReached = useProfileCapReached();
  usePageTitle(() => "Settings");
  const location = useLocation();
  const navigate = useNavigate();

  // The fragment in the router's location is the only source of truth for
  // which tab is open, so every way of arriving at one behaves the same: a
  // deep link from another origin, Back and Forward, a tab click, and a link
  // from elsewhere in this app to `/settings#security` while Settings is
  // already open. That last one is why this reads the router rather than
  // `window.location` and a `hashchange` listener — neither `pushState` nor
  // `replaceState` fires that event, so a same-route link used to change the
  // address bar and leave the tab where it was.
  const section = () => sectionFromHash(location.hash);

  const selectSection = (value: Section) => {
    // The whole path, never a bare `#value`: the router resolves a bare
    // fragment against its base rather than the current route.
    //
    // `replace` so switching tabs does not pile up history entries between
    // the page you came from and the page you leave to. `scroll: false` so a
    // tab click leaves the reading position alone.
    navigate(`/settings#${value}`, { replace: true, scroll: false });
  };

  // New recovery codes on screen and not yet saved are the only copy, and the
  // set they replaced is already revoked, so every in-app move off them asks
  // first: a link, a Settings tab (a `replace` navigation), Back and Forward.
  // The question is the view's own sheet; Leave runs the move again past this
  // guard. A move asked while the question is open is refused. A move to where
  // the page already is never runs again: the router skips it, and a forced
  // retry it skips would leave every later move unguarded.
  const [unsavedCodes, setUnsavedCodes] = createSignal<UnsavedCodes | null>(null);
  useBeforeLeave((e) => {
    const unsaved = unsavedCodes();
    if (!unsaved || e.defaultPrevented) return;
    e.preventDefault();
    void (async () => {
      const leave = await unsaved.askToLeave();
      const here = `${location.pathname}${location.search}${location.hash}`;
      if (leave && e.to !== here) e.retry(true);
    })();
  });

  // Claims are read for display and the profile id only; no request carries
  // this token — every client sends through the page's auth runtime.
  const claims = createMemo(() => getTokenClaims(session()?.accessToken ?? null));
  // The address a change on the Security tab answered, with the session the
  // page held when the answer landed. That session's token names the address
  // it was issued with; the next session loaded (a reload, a switch, another
  // account) brings a token naming its own. A change still out when the page
  // signs out or in never answers here: the auth runtime fails an answer to a
  // request made for a session it no longer holds.
  const [changedEmail, setChangedEmail] = createSignal<{
    readonly session: Session;
    readonly email: string;
  } | null>(null);
  const accountEmail = () => {
    const changed = changedEmail();
    return changed && changed.session === session() ? changed.email : claims().email;
  };
  const emailChanged = (email: string) => {
    const current = session();
    if (current) setChangedEmail({ session: current, email });
  };
  const activeProfile = createMemo(
    () => profiles()?.find((p) => p.id === activeProfileId()) ?? null,
  );

  // Signed in, every tab can open the create-profile sheet (the add-a-profile
  // card shows above them all), so its chunk is fetched with the page and a
  // press opens it at once. One fetch for the page's life.
  createEffect(() => {
    if (session()) preloadCreateProfile();
  });

  return (
    <main class="mx-auto w-full max-w-2xl px-4 py-6 md:px-8 md:py-8">
      <div class="mb-6">
        <h1 class="text-foreground text-display font-medium">Settings</h1>
        <p class="text-muted-foreground text-body mt-1">
          Manage your {PRODUCT_NAME} identity and account.
        </p>
      </div>

      <Show
        when={session()}
        fallback={<SignedOutNote>Sign in to manage your settings.</SignedOutNote>}
      >
        {/* Profile onboarding banner */}
        <div class="mb-4">
          {/* Its Create profile opens the app's one create-profile sheet. Not
              at the account's cap: a cap of one would have it offer what the
              profiles section below says the account cannot have. */}
          <Show when={capReached() === null}>
            <ProfileOnboarding dismissible onCreate={() => void openCreateProfile()} />
          </Show>
        </div>

        <SectionTabs
          label="Settings sections"
          tabs={SECTIONS}
          current={section()}
          onSelect={selectSection}
          class="mb-6"
        />

        {/* Profile section */}
        <Show when={section() === "profile"}>
          <Card padding="section" class="flex flex-col gap-5">
            <div class="flex items-center gap-4">
              <ProfileAvatar profile={activeProfile()} class="size-16" size="lg" decorative />
              <div>
                <p class="text-foreground text-title font-medium">
                  {activeProfile()?.displayName || `@${claims().handle ?? "…"}`}
                </p>
                <p class="text-muted-foreground text-meta">@{claims().handle ?? "…"}</p>
              </div>
            </div>

            <div class="flex flex-col gap-1.5">
              <Label tone="muted" size="sm" for="settings-handle">
                Handle
              </Label>
              <Input
                id="settings-handle"
                value={`@${claims().handle ?? ""}`}
                disabled
                aria-describedby="settings-handle-note"
              />
              <p id="settings-handle-note" class="text-muted-foreground text-meta">
                Handles cannot be changed.
              </p>
            </div>

            <ProfilesSection />
          </Card>
        </Show>

        {/* Account section */}
        <Show when={section() === "account"}>
          <Card padding="section" class="flex flex-col gap-5">
            <div class="flex flex-col gap-1.5">
              <Label tone="muted" size="sm" for="settings-email">
                Email
              </Label>
              <Input
                id="settings-email"
                value={accountEmail() ?? ""}
                disabled
                aria-describedby="settings-email-note"
              />
              <p id="settings-email-note" class="text-muted-foreground text-meta">
                Change it in Security.
              </p>
            </div>

            <div class="flex flex-col gap-1.5">
              <Label tone="muted" size="sm" for="settings-profile-id">
                Profile ID
              </Label>
              <Input
                id="settings-profile-id"
                value={claims().profileId ?? ""}
                disabled
                face="code"
              />
            </div>

            <section aria-labelledby="settings-your-data" class="border-t pt-4">
              <h3 id="settings-your-data" class="text-foreground text-title font-medium">
                Your data
              </h3>
              <p class="text-muted-foreground text-body mt-1 mb-3">
                Download a copy of your account's data, or we email you a link to download it later.
                The email carries the link, not your data.
              </p>
              <AccountDataActions />
            </section>

            <section aria-labelledby="settings-danger-zone" class="border-t pt-4">
              <h3 id="settings-danger-zone" class="text-foreground text-title font-medium">
                Danger zone
              </h3>
              <p class="text-muted-foreground text-body mt-1 mb-3">
                Delete your account, its profiles and handles. You have 7 days to change your mind.
              </p>
              <A
                href="/settings/delete-account"
                class={clsx(buttonVariants({ variant: "ghostDanger", size: "sm" }), "max-md:h-10")}
              >
                Delete account…
              </A>
            </section>
          </Card>
        </Show>

        {/* Security section — passkeys, the authenticator, recovery codes,
            sessions and the account's email. */}
        <Show when={section() === "security"}>
          <Card padding="section" class="flex flex-col gap-3">
            <Show
              when={claims().profileId}
              fallback={
                <p class="text-muted-foreground text-body">Sign in to manage your security.</p>
              }
            >
              {(profileId) => (
                <Suspense fallback={<SecurityLoading />}>
                  <SecuritySection
                    profileId={profileId()}
                    onUnsavedCodesChange={setUnsavedCodes}
                    onEmailChanged={emailChanged}
                  />
                </Suspense>
              )}
            </Show>
          </Card>
        </Show>

        {/* Connected apps section */}
        <Show when={section() === "apps"}>
          <Card padding="section" class="flex flex-col gap-4">
            {/* Static words, so they show while the section's code loads. */}
            <p class="text-muted-foreground text-body">
              Apps you have signed in to with your {PRODUCT_NAME} account. Revoking removes an app's
              access; it will ask for your consent again the next time you sign in there.
            </p>
            <Suspense fallback={<ConnectedAppsLoading />}>
              <ConnectedAppsSection />
            </Suspense>
          </Card>
        </Show>
      </Show>
    </main>
  );
}

/*
 * A Suspense fallback goes when the section lands, and nothing holds both, so
 * each fallback's own wrapper carries `aria-busy` and leaves with it.
 */

/**
 * The Security section's place while its code loads: the passkeys' head and
 * one row, each as tall as `@osn/auth-ui`'s at each width. Below `md` the
 * head's "Add a passkey" is 40px tall, and the row's actions sit under its
 * words, 40px tall: 144px, against 92px from `md`. The package keeps its own
 * placeholder internal, so these numbers copy it; `LoadingShapes.browser.test.tsx`
 * fails when the two part.
 */
function SecurityLoading() {
  return (
    <div aria-busy="true" class="flex flex-col gap-3">
      <ResponsiveSkeleton standsFor="line" width={24} height={8} phoneHeight={10} />
      <ResponsiveSkeleton standsFor="row" height={23} phoneHeight={36} />
    </div>
  );
}

/**
 * The connected apps' list's place while their code loads: as many rows as it
 * last landed, each at its height, one when none.
 */
function ConnectedAppsLoading() {
  return (
    <div aria-busy="true">
      <AppRowsLoading />
    </div>
  );
}
