import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { HANDLE_HINT } from "@osn/auth-ui/handle-copy";
import { writeStoredWait } from "@osn/auth-ui/pending-recovery";
import { hasPendingSignUp } from "@osn/auth-ui/pending-sign-up";
import type { AuthorizeContext, PublicProfile } from "@osn/client";
import { AuthorizeError, describeAuthError } from "@osn/client";
import { clsx } from "@shared/ui/lib/utils";
import { Button, buttonVariants } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Chip } from "@shared/ui/ui/chip";
import { Notice, type NoticeTone } from "@shared/ui/ui/notice";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { useSearchParams } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import {
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js";

import { BackError, BackLabel } from "../components/DeletionWindowBack";
import { WindowLoading } from "../components/DeletionWindowFrame";
import { ProfileChoice, ProfileIdentity, ProfileRow } from "../components/ProfileChoice";
import { ResponsiveSkeleton } from "../components/ResponsiveSkeleton";
import { PRODUCT_NAME } from "../lib/auth";
import { authorizeClient } from "../lib/authorize";
import { usePageTitle } from "../lib/page-title";
import { createRead } from "../lib/read";
import { safeAvatarUrl } from "../lib/utils";

const REQUEST_PATTERN = /^oar_[a-f0-9]{12}$/;

const AuthorizeSignIn = lazy(() =>
  import("../components/AuthorizeSignIn").then((m) => ({ default: m.AuthorizeSignIn })),
);

const AuthorizeDeletionWindow = lazy(() =>
  import("../components/AuthorizeDeletionWindow").then((m) => ({
    default: m.AuthorizeDeletionWindow,
  })),
);

type ScopeCopy = { label: string; detail?: string };

const SCOPE_COPY = {
  openid: { label: "Confirm who you are" },
  profile: { label: "See your profile", detail: "Name, handle and picture." },
  email: {
    label: "See your email address",
    detail:
      "Your email belongs to your account, not this profile — every app you allow sees the same one.",
  },
} satisfies Record<string, ScopeCopy>;

const isKnownScope = (scope: string): scope is keyof typeof SCOPE_COPY =>
  Object.hasOwn(SCOPE_COPY, scope);

const scopeCopy = (scope: string): ScopeCopy | undefined =>
  isKnownScope(scope) ? SCOPE_COPY[scope] : undefined;

const scopeLabel = (scope: string) => scopeCopy(scope)?.label ?? scope;
const scopeDetail = (scope: string) => scopeCopy(scope)?.detail ?? null;

function navigateTo(url: string) {
  window.location.assign(url);
}

type Screen =
  | "loading"
  | "signedOut"
  | "account"
  | "picker"
  | "consent"
  | "deletion"
  | "redirecting"
  | "dead"
  | "error";

const SCREEN_ANNOUNCEMENT = {
  loading: "Checking this request.",
  signedOut: "Sign in to continue.",
  account: "Check the account to use.",
  picker: "Choose a profile.",
  consent: "Review what this app is asking for.",
  deletion: "Your account is set to be deleted.",
  redirecting: "Taking you back to the app.",
  dead: "This sign-in request cannot continue.",
  error: null,
} satisfies Record<Screen, string | null>;

const SCREEN_TITLE = {
  loading: "Checking this request",
  signedOut: "Sign in",
  account: "Choose an account",
  picker: "Choose a profile",
  consent: "Review access",
  deletion: "Your account is set to be deleted",
  redirecting: "Taking you back",
  dead: "Request ended",
  error: "Could not load this request",
} satisfies Record<Screen, string>;

const SIGN_UP_TITLE = "Create your account";

const USED_OR_EXPIRED = "This request has already been used or has expired.";

type Ending = { heading: string; lead?: string };

const ENDINGS = {
  invalidLink: { heading: "This sign-in link is not valid." },
  invalidClient: { heading: "This app is no longer able to sign you in." },
  tooManySignIns: {
    heading: "This app keeps asking for a newer sign-in than we can provide.",
  },
  stillPending: { heading: "Your account is back, but this sign-in can't carry on." },
} satisfies Record<string, Ending>;

type PageNotice = { tone: Extract<NoticeTone, "info" | "danger">; text: string };

const ANOTHER_ACCOUNT: PageNotice = {
  tone: "info",
  text: "Sign in with the account you want to use.",
};

const sameProfileSet = (before: ReadonlySet<string>, after: readonly PublicProfile[]) =>
  after.length === before.size && after.every((p) => before.has(p.id));

export function AuthorizePage() {
  const [params] = useSearchParams();
  const requestId = createMemo(() => {
    const raw = params.request;
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === "string" && REQUEST_PATTERN.test(value) ? value : null;
  });
  const reason = createMemo(() => {
    const raw = params.reason;
    return Array.isArray(raw) ? raw[0] : raw;
  });

  const inflightRead = new AbortController();
  onCleanup(() => inflightRead.abort());

  const context = createRead(requestId, (id) =>
    authorizeClient.getContext(id, { signal: inflightRead.signal }),
  );

  const [chosenId, setChosenId] = createSignal<string | null>(null);
  const [pickerOpen, setPickerOpen] = createSignal(false);
  const [deciding, setDeciding] = createSignal<"allow" | "cancel" | null>(null);
  const submitting = () => deciding() !== null;
  const [redirecting, setRedirecting] = createSignal(false);
  const [reauth, setReauth] = createSignal(false);
  const MAX_REAUTH_ATTEMPTS = 2;
  const [reauthCount, setReauthCount] = createSignal(0);
  const [signedInHere, setSignedInHere] = createSignal(false);
  const panelMode = (): "register" | "signIn" =>
    (reason() === "create" || hasPendingSignUp()) && !signedInHere() ? "register" : "signIn";
  const [accountConfirmed, setAccountConfirmed] = createSignal(false);
  const [switching, setSwitching] = createSignal(false);
  const [approvalHeld, setApprovalHeld] = createSignal(false);
  const [panelShown, setPanelShown] = createSignal<"register" | "signIn" | null>(null, {
    ownedWrite: true,
  });
  const [holdingRecovery, setHoldingRecovery] = createSignal(false, { ownedWrite: true });
  const [keptHere, setKeptHere] = createSignal(false);
  const [fatal, setFatal] = createSignal<Ending | null>(null);
  const [notice, setNotice] = createSignal<PageNotice | null>(null);
  const [pickerChoice, setPickerChoice] = createSignal<string | null>(null);

  const ctx = (): AuthorizeContext | undefined => (context.error() ? undefined : context());
  const profiles = () => ctx()?.profiles ?? [];

  const listed = (id: string | null | undefined) =>
    id && profiles().some((p) => p.id === id) ? id : null;
  const selectedId = createMemo(
    () => listed(chosenId()) ?? listed(ctx()?.linkedProfileId) ?? profiles()[0]?.id ?? null,
  );
  const selected = createMemo(() => profiles().find((p) => p.id === selectedId()) ?? null);

  const autoPicker = createMemo(() => {
    const c = ctx();
    if (!c || c.profiles.length < 2) return false;
    return reason() === "select_account" || c.linkedProfileId === null;
  });
  const showPicker = createMemo(() => pickerOpen() || (autoPicker() && chosenId() === null));

  const clientName = createMemo<string | null>((last) => ctx()?.client.name ?? last ?? null);

  const usedOrExpired = (): Ending =>
    keptHere()
      ? { heading: USED_OR_EXPIRED, lead: "Your account is back." }
      : { heading: USED_OR_EXPIRED };

  const endingFor = (err: AuthorizeError): Ending =>
    err.code === "invalid_client" ? ENDINGS.invalidClient : usedOrExpired();

  const ending = createMemo((): Ending | null => {
    if (fatal()) return fatal();
    if (requestId() === null) return ENDINGS.invalidLink;
    const err = context.error();
    if (err instanceof AuthorizeError && err.terminal) return endingFor(err);
    return null;
  });

  const loadError = createMemo(() => {
    const err = context.error();
    if (!err || (err instanceof AuthorizeError && err.terminal)) return null;
    return describeAuthError(err);
  });

  const screen = createMemo((): Screen => {
    if (redirecting()) return "redirecting";
    if (ending()) return "dead";
    if (loadError()) return "error";
    if (context.loading() || !ctx()) return "loading";
    const fresh = reason() === "login" || reason() === "create";
    if (!ctx()!.signedIn || reauth() || switching() || (fresh && !signedInHere())) {
      return "signedOut";
    }
    if (ctx()!.pendingDeletion) return "deletion";
    if (reason() === "select_account" && !accountConfirmed() && !signedInHere()) {
      return "account";
    }
    if (showPicker()) return "picker";
    return "consent";
  });

  const shownHalf = () => panelShown() ?? panelMode();
  usePageTitle(() =>
    screen() === "signedOut" && shownHalf() === "register" ? SIGN_UP_TITLE : SCREEN_TITLE[screen()],
  );

  const [retried, setRetried] = createSignal(false);

  const announcement = () => {
    const now = screen();
    if (now !== "error") return SCREEN_ANNOUNCEMENT[now];
    if (context.loading()) return SCREEN_ANNOUNCEMENT.loading;
    return retried() ? loadError() : null;
  };

  function retryLoad() {
    if (context.loading()) return;
    setRetried(true);
    void context.reread();
  }

  function softFail(message: string) {
    setNotice({ tone: "danger", text: message });
    setDeciding(null);
  }

  async function allow() {
    const id = requestId();
    const profileId = selectedId();
    if (!id || !profileId || submitting()) return;
    setDeciding("allow");
    setNotice(null);
    try {
      const { redirectTo } = await authorizeClient.submitDecision({
        requestId: id,
        profileId,
        approved: true,
      });
      setRedirecting(true);
      navigateTo(redirectTo);
    } catch (err) {
      if (err instanceof AuthorizeError) {
        if (err.terminal) {
          setFatal(endingFor(err));
          setDeciding(null);
          return;
        }
        if (err.code === "access_denied") {
          setDeciding(null);
          void context.reread();
          return;
        }
        if (err.needsSignIn) {
          if (reauthCount() >= MAX_REAUTH_ATTEMPTS) {
            setFatal(ENDINGS.tooManySignIns);
            setDeciding(null);
            return;
          }
          setReauthCount((n) => n + 1);
          setApprovalHeld(true);
          setReauth(true);
          setDeciding(null);
          setNotice({ tone: "info", text: "Please sign in again to continue." });
          return;
        }
      }
      softFail(describeAuthError(err));
    }
  }

  async function decline(): Promise<void> {
    const id = requestId();
    if (!id) return;
    try {
      const { redirectTo } = await authorizeClient.decline(id);
      writeStoredWait(null);
      window.addEventListener("pagehide", () => writeStoredWait(null), { once: true });
      setRedirecting(true);
      navigateTo(redirectTo);
    } catch (err) {
      if (err instanceof AuthorizeError && err.terminal) {
        setFatal(endingFor(err));
        return;
      }
      throw err;
    }
  }

  async function cancel() {
    if (submitting()) return;
    setDeciding("cancel");
    setNotice(null);
    try {
      await decline();
    } catch (err) {
      softFail(describeAuthError(err));
    }
  }

  async function afterSignIn() {
    setReauth(false);
    setSwitching(false);
    setSignedInHere(true);
    setNotice(null);
    const before = new Set(profiles().map((p) => p.id));
    const held = approvalHeld();
    setApprovalHeld(false);
    await context.reread();
    if (!sameProfileSet(before, profiles())) {
      setChosenId(null);
      setPickerChoice(null);
      if (held) {
        setNotice({
          tone: "info",
          text: "You signed in as a different account — check this before continuing.",
        });
      }
      return;
    }
    if (held) await allow();
  }

  async function afterKeep() {
    setKeptHere(true);
    setNotice(null);
    await context.reread();
    if (ctx()?.pendingDeletion) {
      setFatal(ENDINGS.stillPending);
    }
  }

  function afterDeletionSignOut() {
    setNotice(null);
    setChosenId(null);
    setPickerChoice(null);
    void context.reread();
  }

  function confirmAccount() {
    setChosenId(selectedId());
    setNotice(null);
    setAccountConfirmed(true);
  }

  const pickerValue = () =>
    listed(pickerChoice()) ?? listed(chosenId()) ?? listed(ctx()?.linkedProfileId) ?? "";

  function confirmPick() {
    const id = pickerValue();
    if (!id) return;
    setChosenId(id);
    setPickerChoice(null);
    setPickerOpen(false);
    setNotice(null);
  }

  function openPicker() {
    setPickerChoice(null);
    setPickerOpen(true);
  }

  return (
    <main class="mx-auto flex min-h-dvh w-full max-w-md shrink-0 flex-col justify-center px-6 py-10">
      <output class="sr-only" aria-live="polite">
        {announcement()}
      </output>
      <Switch>
        <Match when={screen() === "loading"}>
          <p class="text-muted-foreground text-body text-center">Checking this request…</p>
        </Match>

        <Match when={screen() === "dead"}>
          <Card padding="lg" class="flex flex-col gap-6">
            <div class="flex flex-col gap-2">
              <h1 class="text-foreground text-title font-medium">{ending()?.heading}</h1>
              <p class="text-muted-foreground text-body">
                <Show when={ending()?.lead}>{(lead) => <>{lead()} </>}</Show>
                <Show
                  when={clientName()}
                  fallback="Go back to the app you came from and start again."
                >
                  {(name) => (
                    <>
                      Go back to{" "}
                      <span class="wrap-anywhere" translate="no">
                        {name()}
                      </span>{" "}
                      and start again.
                    </>
                  )}
                </Show>
              </p>
            </div>
            <a
              href="/"
              class={clsx(
                buttonVariants({ variant: "secondary", size: "lg" }),
                "w-full max-md:h-11",
              )}
            >
              Go to {PRODUCT_NAME}
            </a>
          </Card>
        </Match>

        <Match when={screen() === "error"}>
          <Card padding="lg" class="flex flex-col gap-6">
            <div class="flex flex-col gap-2">
              <h1 class="text-foreground text-title font-medium">Could not load this request</h1>
              <Notice tone="danger" size="inline" alert>
                {loadError()}
              </Notice>
            </div>
            <Button
              size="lg"
              class="w-full max-md:h-11"
              busy={context.loading()}
              onClick={retryLoad}
            >
              {context.loading() ? "Checking…" : "Try again"}
            </Button>
          </Card>
        </Match>

        <Match when={screen() === "redirecting"}>
          <p class="text-muted-foreground text-body text-center">Taking you back…</p>
        </Match>

        <Match when={screen() === "signedOut"}>
          <ClientCard context={ctx()} />
          <div class="mt-6 flex flex-col gap-4">
            <NoticeSlot notice={notice() ?? (switching() ? ANOTHER_ACCOUNT : null)} />
            <div inert={deciding() === "cancel" || undefined}>
              <Loading fallback={<SignInLoading mode={panelMode()} />}>
                <AuthorizeSignIn
                  initialMode={panelMode()}
                  onSuccess={() => void afterSignIn()}
                  onModeChange={setPanelShown}
                  onHoldChange={setHoldingRecovery}
                />
              </Loading>
            </div>
          </div>
          <Show
            when={switching()}
            fallback={
              <Show when={shownHalf() === "signIn" && !holdingRecovery()}>
                <div class="mt-6">
                  <CancelButton deciding={deciding()} onClick={() => void cancel()} />
                </div>
              </Show>
            }
          >
            <Button
              variant="secondary"
              size="lg"
              class="mt-6 w-full max-md:h-11"
              onClick={() => {
                setSwitching(false);
                setChosenId(null);
                setPickerChoice(null);
                void context.reread();
              }}
            >
              Back
            </Button>
          </Show>
        </Match>

        <Match when={screen() === "deletion"}>
          <ClientCard context={ctx()} />
          <div class="mt-6">
            <DeletionScreen
              app={{ name: clientName() ?? "the app", back: decline }}
              onKept={() => void afterKeep()}
              onSignedOut={afterDeletionSignOut}
            />
          </div>
        </Match>

        <Match when={screen() === "account"}>
          <ClientCard context={ctx()} />
          <div class="mt-6 flex flex-col gap-2">
            <AuthHeader host="page" title="Signed in as" />
            <Show when={profiles().length > 1}>
              <p class="text-muted-foreground text-meta">
                <AppName name={clientName()} /> will see the profile you pick, and only that one.
              </p>
            </Show>
          </div>
          <div class="mt-3">
            <Show
              when={profiles().length > 1}
              fallback={
                <Show when={selected()}>
                  {(profile) => (
                    <ProfileRow>
                      <ProfileIdentity profile={profile()} />
                    </ProfileRow>
                  )}
                </Show>
              }
            >
              <ProfileChoice
                profiles={profiles()}
                value={selectedId() ?? ""}
                onChange={(id) => setChosenId(id)}
                label="Profiles"
                disabled={submitting()}
              />
            </Show>
          </div>
          <Actions notice={notice()}>
            <Button
              size="lg"
              class="w-full max-md:h-11"
              disabled={submitting() || !selected()}
              onClick={confirmAccount}
            >
              Continue
            </Button>
            <Button
              variant="secondary"
              size="lg"
              class="w-full max-md:h-11"
              disabled={submitting()}
              onClick={() => {
                setNotice(null);
                setSwitching(true);
              }}
            >
              Use another account
            </Button>
            <CancelButton deciding={deciding()} onClick={() => void cancel()} />
          </Actions>
        </Match>

        <Match when={screen() === "picker"}>
          <ClientCard context={ctx()} />
          <div class="mt-6 flex flex-col gap-2">
            <AuthHeader host="page" title="Choose a profile" />
            <p class="text-muted-foreground text-meta">
              <AppName name={clientName()} /> will see the profile you pick, and only that one.
            </p>
          </div>
          <div class="mt-3">
            <ProfileChoice
              profiles={profiles()}
              value={pickerValue()}
              onChange={(id) => setPickerChoice(id)}
              label="Profiles"
              disabled={submitting()}
            />
          </div>
          <Show when={ctx()?.linkedProfileId}>
            <p class="text-muted-foreground text-meta mt-3">
              <AppName name={clientName()} /> already knows one of these profiles. Picking a
              different one looks like a different person to it.
            </p>
          </Show>
          <Actions notice={notice()}>
            <Button
              size="lg"
              class="w-full max-md:h-11"
              disabled={submitting() || !pickerValue()}
              onClick={confirmPick}
            >
              Continue
            </Button>
            <CancelButton deciding={deciding()} onClick={() => void cancel()} />
          </Actions>
        </Match>

        <Match when={screen() === "consent"}>
          <ClientCard context={ctx()} />

          <ul class="mt-6 flex flex-col gap-3">
            <For each={ctx()?.scopes ?? []}>
              {(scope) => (
                <li>
                  <Card padding="sm">
                    <p class="text-foreground text-body font-medium">{scopeLabel(scope)}</p>
                    <Show when={scopeDetail(scope)}>
                      {(detail) => <p class="text-muted-foreground text-meta mt-1">{detail()}</p>}
                    </Show>
                  </Card>
                </li>
              )}
            </For>
          </ul>

          <Show when={selected()}>
            {(profile) => (
              <ProfileRow class="mt-6 flex items-center gap-3">
                <span class="min-w-0 flex-1">
                  <ProfileIdentity profile={profile()} />
                </span>
                <Show when={profiles().length > 1}>
                  <Button
                    variant="secondary"
                    size="sm"
                    class="shrink-0 max-md:h-10"
                    disabled={submitting()}
                    onClick={openPicker}
                  >
                    Change
                  </Button>
                </Show>
              </ProfileRow>
            )}
          </Show>

          <Actions notice={notice()}>
            <Button
              size="lg"
              class="w-full max-md:h-11"
              busy={deciding() === "allow"}
              disabled={deciding() === "cancel" || (deciding() === null && !selected())}
              onClick={() => void allow()}
            >
              {deciding() === "allow" ? "Allowing…" : "Allow"}
            </Button>
            <CancelButton deciding={deciding()} onClick={() => void cancel()} />
          </Actions>
          <p class="text-muted-foreground text-meta mt-3 text-center">
            You can undo this later in your {PRODUCT_NAME} settings.
          </p>
        </Match>
      </Switch>
      <footer class="mt-10 flex justify-center">
        <a
          href="/terms"
          target="_blank"
          rel="noopener noreferrer"
          class={clsx(buttonVariants({ variant: "link", size: "sm" }), "max-md:h-10")}
        >
          Terms
        </a>
        <a
          href="/privacy"
          target="_blank"
          rel="noopener noreferrer"
          class={clsx(buttonVariants({ variant: "link", size: "sm" }), "max-md:h-10")}
        >
          Privacy
        </a>
      </footer>
    </main>
  );
}

function CancelButton(props: { deciding: "allow" | "cancel" | null; onClick: () => void }) {
  return (
    <Button
      variant="secondary"
      size="lg"
      class="w-full max-md:h-11"
      busy={props.deciding === "cancel"}
      disabled={props.deciding === "allow"}
      onClick={() => props.onClick()}
    >
      {props.deciding === "cancel" ? "Cancelling…" : "Cancel"}
    </Button>
  );
}

function DeletionScreen(props: {
  app: { name: string; back: () => Promise<void> };
  onKept: () => void;
  onSignedOut: () => void;
}) {
  const [state, setState] = createSignal<"loading" | "ready" | "failed">("loading");
  AuthorizeDeletionWindow.preload().then(
    () => setState("ready"),
    () => setState("failed"),
  );
  const [leaving, setLeaving] = createSignal(false);
  const [backError, setBackError] = createSignal<unknown>(null);
  async function back() {
    if (leaving()) return;
    setBackError(null);
    setLeaving(true);
    try {
      await props.app.back();
    } catch (err) {
      setBackError(err);
      setLeaving(false);
    }
  }
  return (
    <Show
      when={state() === "ready"}
      fallback={
        <Card padding="lg" class="flex flex-col gap-6">
          <WindowLoading failed={state() === "failed"} app={props.app.name} />
          <Show when={state() === "failed"}>
            <BackError name={props.app.name} error={backError()} />
            <Button
              size="lg"
              class="w-full max-md:h-11"
              busy={leaving()}
              onClick={() => void back()}
            >
              <BackLabel name={props.app.name} leaving={leaving()} />
            </Button>
          </Show>
        </Card>
      }
    >
      <AuthorizeDeletionWindow
        app={props.app}
        onKept={props.onKept}
        onSignedOut={props.onSignedOut}
      />
    </Show>
  );
}

function NoticeSlot(props: { notice: PageNotice | null }) {
  return (
    <Show when={props.notice}>
      {(notice) => (
        <Notice tone={notice().tone} size="inline" alert>
          {notice().text}
        </Notice>
      )}
    </Show>
  );
}

function Actions(props: { notice: PageNotice | null; children: JSX.Element }) {
  return (
    <div class="mt-6 flex flex-col gap-4">
      <NoticeSlot notice={props.notice} />
      <div class="flex flex-col gap-2">{props.children}</div>
    </div>
  );
}

function AppName(props: { name: string | null }) {
  return (
    <span class="wrap-anywhere" translate="no">
      {props.name}
    </span>
  );
}

function ClientCard(props: { context: AuthorizeContext | undefined }) {
  const client = () => props.context?.client;
  return (
    <div class="flex flex-col items-center text-center">
      <Show when={safeAvatarUrl(client()?.logoUrl)}>
        {(url) => (
          <img
            src={url()}
            alt=""
            class="border-border mb-4 h-12 w-12 rounded-lg border object-cover"
            referrerpolicy="no-referrer"
          />
        )}
      </Show>
      <h1 class="text-foreground text-display font-medium wrap-anywhere" translate="no">
        {client()?.name}
      </h1>
      <p class="text-muted-foreground text-body mt-1">wants to use your {PRODUCT_NAME} account</p>
      <Show
        when={client()?.firstParty}
        fallback={
          <p class="text-muted-foreground text-meta mt-3 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
            <Chip variant="outline" treatment="tag">
              <span class="font-medium">Third-party app</span>
            </Chip>
            <Show when={client()?.redirectDomain}>
              {(domain) => (
                <span>
                  sends you to <span class="text-foreground font-medium">{domain()}</span>
                </span>
              )}
            </Show>
          </p>
        }
      >
        <p class="text-meta text-success mt-3 font-medium">Verified by {PRODUCT_NAME}</p>
      </Show>
    </div>
  );
}

function SignInLoading(props: { mode: "register" | "signIn" }) {
  const register = () => props.mode === "register";
  const fields = () =>
    register()
      ? [
          { label: 4, hint: undefined },
          {
            label: 3.5,
            hint: HANDLE_HINT,
          },
          { label: 3.5, hint: "You must be 13 or older to create an account." },
          { label: 3.5, hint: undefined },
        ]
      : [{ label: 3.5, hint: "Scheduled for deletion? Sign in with your email address." }];
  return (
    <div aria-busy="true">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-ui-ink text-ui-md font-ui-title wrap-anywhere">
          {register() ? `Create your ${PRODUCT_NAME} account` : `Sign in to ${PRODUCT_NAME}`}
        </h2>
        <Show when={register()}>
          <ResponsiveSkeleton
            standsFor="control"
            width={SIGN_IN_INSTEAD_WIDTH}
            height={8}
            phoneHeight={10}
            class="shrink-0"
          />
        </Show>
      </div>
      <div class="flex flex-col gap-4 pt-6">
        <For each={fields()}>
          {(field) => (
            <div class="flex flex-col gap-1.5">
              <Skeleton standsFor="line" width={28} height={field.label} />
              <Skeleton standsFor="field" height={9} />
              <Show when={field.hint}>
                {(hint) => (
                  <p class="font-ui-body text-ui-ink-secondary text-ui-xs leading-ui-snug">
                    {hint()}
                  </p>
                )}
              </Show>
            </div>
          )}
        </For>
        <Show when={register()}>
          <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
            By creating an account you agree to the Terms of Service and acknowledge the Privacy
            Notice.
          </p>
        </Show>
        <Skeleton standsFor="control" height={9} />
        <Show when={!register()}>
          <Skeleton standsFor="control" width={35} height={8} class="self-center" />
        </Show>
      </div>
      <Show when={!register()}>
        <div class="mt-6">
          <Skeleton standsFor="line" width={40} height={4.5} class="mx-auto" />
        </div>
      </Show>
    </div>
  );
}

const SIGN_IN_INSTEAD_WIDTH = 29;
