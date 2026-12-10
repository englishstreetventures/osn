import { hasPendingRecovery } from "@osn/auth-ui/pending-recovery";
import { forgetDraft, forgetEnrolling, hasPendingSignUp } from "@osn/auth-ui/pending-sign-up";
import { Register } from "@osn/auth-ui/Register";
import { SignIn, type RecoveryHold } from "@osn/auth-ui/SignIn";
import { useAuth } from "@osn/client/solid";
import { Dialog } from "@shared/ui/ui/dialog";
import { createEffect, createSignal, onCleanup, onSettled } from "solid-js";

import { PRODUCT_NAME, TURNSTILE_SITEKEY } from "../lib/auth";
import { registrationClient, loginClient, recoveryClient } from "../lib/authClients";
import { resolvedTheme } from "../lib/theme";
import { runPasskeyRegistrationDeferred } from "../lib/webauthn-registration-deferred";
import { ResponsiveDialogContent } from "./ResponsiveDialogContent";

function focusDialog(event: Event) {
  const dialog = event.currentTarget;
  if (!(dialog instanceof HTMLElement)) return;
  event.preventDefault();
  dialog.focus();
}

/**
 * The Create-account and Sign-in dialogs, mounted once through
 * `ShellDialogSet`, above the desktop/phone shell switch; `ShellDialogs` owns
 * their open flags. Both close themselves the moment a session exists. Each
 * links to the other ("Already have an account? Sign in", "No account yet?
 * Create one"), which closes the one and opens the other once the first has
 * left the page, so two sheets never move at once.
 */
export function AuthDialogs(props: {
  showRegister: boolean;
  onShowRegisterChange: (open: boolean) => void;
  showSignIn: boolean;
  onShowSignInChange: (open: boolean) => void;
  /** Where focus goes as either dialog closes; see `ResponsiveDialogContent`. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { session } = useAuth();

  const [recoveryHold, setRecoveryHold] = createSignal<RecoveryHold | null>(null);
  const askBeforeLeaving = () => recoveryHold()?.cancel?.();

  let swapTo: "register" | "signIn" | null = null;
  let leaving: MutationObserver | undefined;
  onCleanup(() => leaving?.disconnect());
  const whenGone = (panel: Element, then: () => void) => {
    leaving?.disconnect();
    if (!panel.isConnected) {
      then();
      return;
    }
    leaving = new MutationObserver(() => {
      if (panel.isConnected) return;
      leaving?.disconnect();
      leaving = undefined;
      then();
    });
    leaving.observe(document.body, { childList: true, subtree: true });
  };
  const openAfterClose = (next: "register" | "signIn") => (event: Event) => {
    if (swapTo !== next) {
      props.onCloseAutoFocus?.(event);
      return;
    }
    swapTo = null;
    event.preventDefault();
    const open = () => {
      if (next === "signIn") props.onShowSignInChange(true);
      else props.onShowRegisterChange(true);
    };
    const panel = event.currentTarget;
    if (panel instanceof Element) whenGone(panel, open);
    else open();
  };

  createEffect(
    () => [Boolean(session()), props.showRegister, props.showSignIn] as const,
    ([signedIn, showRegister, showSignIn]) => {
      if (!signedIn) return;
      forgetDraft();
      forgetEnrolling();
      if (showRegister) props.onShowRegisterChange(false);
      if (showSignIn) props.onShowSignInChange(false);
    },
  );

  onSettled(() => {
    if (session()) return;
    if (hasPendingSignUp()) props.onShowRegisterChange(true);
    else if (hasPendingRecovery()) props.onShowSignInChange(true);
  });

  return (
    <>
      <Dialog open={props.showRegister && !session()} onOpenChange={props.onShowRegisterChange}>
        <ResponsiveDialogContent
          onOpenAutoFocus={focusDialog}
          onCloseAutoFocus={openAfterClose("signIn")}
        >
          <Register
            host="dialog"
            client={registrationClient}
            turnstileSiteKey={TURNSTILE_SITEKEY}
            turnstileTheme={resolvedTheme()}
            productName={PRODUCT_NAME}
            legal={{ termsHref: "/terms", privacyHref: "/privacy" }}
            onCancel={() => props.onShowRegisterChange(false)}
            onSuccess={() => props.onShowRegisterChange(false)}
            onSignIn={() => {
              swapTo = "signIn";
              props.onShowRegisterChange(false);
            }}
          />
        </ResponsiveDialogContent>
      </Dialog>
      <Dialog open={props.showSignIn && !session()} onOpenChange={props.onShowSignInChange}>
        <ResponsiveDialogContent
          onOpenAutoFocus={focusDialog}
          onCloseAutoFocus={openAfterClose("register")}
          dismissible={recoveryHold() === null}
          onEscapeKeyDown={askBeforeLeaving}
          onInteractOutside={(event) => {
            if (!(event.detail.originalEvent instanceof FocusEvent)) askBeforeLeaving();
          }}
        >
          <SignIn
            host="dialog"
            client={loginClient}
            recoveryClient={recoveryClient}
            registrationClient={registrationClient}
            runPasskeyRegistration={runPasskeyRegistrationDeferred}
            turnstileSiteKey={TURNSTILE_SITEKEY}
            turnstileTheme={resolvedTheme()}
            productName={PRODUCT_NAME}
            onCancel={() => props.onShowSignInChange(false)}
            onSuccess={() => props.onShowSignInChange(false)}
            onCreateAccount={() => {
              swapTo = "register";
              props.onShowSignInChange(false);
            }}
            onHoldChange={setRecoveryHold}
          />
        </ResponsiveDialogContent>
      </Dialog>
    </>
  );
}
