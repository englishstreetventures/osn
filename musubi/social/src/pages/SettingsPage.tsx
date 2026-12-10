import { ProfileOnboarding } from "@osn/auth-ui/ProfileOnboarding";
import type { UnsavedCodes } from "@osn/auth-ui/RecoveryCodesView";
import type { Session } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { clsx } from "@shared/ui/lib/utils";
import { buttonVariants } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Input } from "@shared/ui/ui/input";
import { Label } from "@shared/ui/ui/label";
import { useBeforeLeave, useLocation, useNavigate } from "@solidjs/router";
import { createEffect, createMemo, createSignal, lazy, Loading, Show } from "solid-js";

import { AccountDataActions } from "../components/AccountDataActions";
import { AppRowsLoading } from "../components/AppRowsLoading";
import { ProfileHead } from "../components/ProfileHead";
import { ProfilesSection } from "../components/ProfilesSection";
import { ResponsiveSkeleton } from "../components/ResponsiveSkeleton";
import { SectionTabs } from "../components/SectionTabs";
import { SignedOutNote } from "../components/SignedOutNote";
import { PRODUCT_NAME } from "../lib/auth";
import { openCreateProfile, preloadCreateProfile } from "../lib/create-profile";
import { usePageTitle } from "../lib/page-title";
import { useProfileCapReached } from "../lib/profile-cap";
import { getTokenClaims } from "../lib/utils";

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

  const section = () => sectionFromHash(location.hash);

  const selectSection = (value: Section) => {
    navigate(`/settings#${value}`, { replace: true, scroll: false });
  };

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

  const claims = createMemo(() => getTokenClaims(session()?.accessToken ?? null));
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

  createEffect(
    () => Boolean(session()),
    (signedIn) => {
      if (signedIn) preloadCreateProfile();
    },
  );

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
        <div class="mb-4">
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

        <Show when={section() === "profile"}>
          <Card padding="section" class="flex flex-col gap-5">
            <ProfileHead profile={activeProfile()} handle={claims().handle} />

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
              <a
                href="/settings/delete-account"
                class={clsx(buttonVariants({ variant: "ghostDanger", size: "sm" }), "max-md:h-10")}
              >
                Delete account…
              </a>
            </section>
          </Card>
        </Show>

        <Show when={section() === "security"}>
          <Card padding="section" class="flex flex-col gap-3">
            <Show
              when={claims().profileId}
              fallback={
                <p class="text-muted-foreground text-body">Sign in to manage your security.</p>
              }
            >
              {(profileId) => (
                <Loading fallback={<SecurityLoading />}>
                  <SecuritySection
                    profileId={profileId()}
                    onUnsavedCodesChange={setUnsavedCodes}
                    onEmailChanged={emailChanged}
                  />
                </Loading>
              )}
            </Show>
          </Card>
        </Show>

        <Show when={section() === "apps"}>
          <Card padding="section" class="flex flex-col gap-4">
            <p class="text-muted-foreground text-body">
              Apps you have signed in to with your {PRODUCT_NAME} account. Revoking removes an app's
              access; it will ask for your consent again the next time you sign in there.
            </p>
            <Loading fallback={<ConnectedAppsLoading />}>
              <ConnectedAppsSection />
            </Loading>
          </Card>
        </Show>
      </Show>
    </main>
  );
}

function SecurityLoading() {
  return (
    <div aria-busy="true" class="flex flex-col gap-3">
      <ResponsiveSkeleton standsFor="line" width={24} height={8} phoneHeight={10} />
      <ResponsiveSkeleton standsFor="row" height={23} phoneHeight={36} />
    </div>
  );
}

function ConnectedAppsLoading() {
  return (
    <div aria-busy="true">
      <AppRowsLoading />
    </div>
  );
}
