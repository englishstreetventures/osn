import { hasPendingRecovery } from "@osn/auth-ui/pending-recovery";
import { forgetDraft, forgetEnrolling, hasPendingSignUp } from "@osn/auth-ui/pending-sign-up";
import { SignIn, type RecoveryHold } from "@osn/auth-ui/SignIn";
import { useAuth } from "@osn/client/solid";
import { Dialog } from "@shared/ui/ui/dialog";
import { createEffect, createSignal, onSettled } from "solid-js";

import { PRODUCT_NAME, TURNSTILE_SITEKEY } from "../lib/auth";
import { registrationClient, loginClient, recoveryClient } from "../lib/authClients";
import { warmSignUp } from "../lib/sign-up";
import { resolvedTheme } from "../lib/theme";
import { runPasskeyRegistrationDeferred } from "../lib/webauthn-registration-deferred";
import { ResponsiveDialogContent } from "./ResponsiveDialogContent";
import { SignUp } from "./SignUp";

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
  /**
   * Where focus goes as either dialog closes, read at the close; `null` leaves
   * it to the dialog. See `ResponsiveDialogContent`.
   */
  finalFocus?: () => HTMLElement | null;
}) {
  const { session } = useAuth();

  const [recoveryHold, setRecoveryHold] = createSignal<RecoveryHold | null>(null);
  const askBeforeLeaving = () => recoveryHold()?.cancel?.();

  let swapTo: "register" | "signIn" | null = null;
  const registerOpen = () => props.showRegister && !session();
  const signInOpen = () => props.showSignIn && !session();
  createEffect(
    () => registerOpen() || signInOpen(),
    (open) => {
      if (open) swapTo = null;
    },
  );
  const openAfterClose = (next: "register" | "signIn") => (open: boolean) => {
    if (open || swapTo !== next) return;
    swapTo = null;
    if (next === "signIn") props.onShowSignInChange(true);
    else props.onShowRegisterChange(true);
  };
  const finalFocus = () => props.finalFocus?.() ?? null;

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
      <Dialog
        open={registerOpen()}
        onOpenChange={props.onShowRegisterChange}
        onOpenChangeComplete={openAfterClose("signIn")}
      >
        <ResponsiveDialogContent initialFocus="content" finalFocus={finalFocus}>
          <SignUp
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
      <Dialog
        open={signInOpen()}
        onOpenChange={props.onShowSignInChange}
        onOpenChangeComplete={openAfterClose("register")}
        dismissible={recoveryHold() === null}
        onDismissAttempt={askBeforeLeaving}
      >
        <ResponsiveDialogContent initialFocus="content" finalFocus={finalFocus}>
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
              warmSignUp();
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
