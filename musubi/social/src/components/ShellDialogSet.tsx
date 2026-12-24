import { AuthDialogs } from "./AuthDialogs";
import type { ShellDialog } from "./ShellDialogs";

/**
 * The shell's dialogs as one unit, and one lazy chunk: sign in and create
 * account. `ShellDialogs` holds which one is open. The create-account form
 * alone is a chunk of its own (`lib/sign-up.ts`), for the polyfill it carries.
 *
 * One chunk, not one per dialog. Two separate dynamic imports make the bundler
 * split the entry chunk in two and keep client code it otherwise drops, which
 * adds about 1 KB gzipped to what `/authorize` downloads before it can paint.
 */
export function ShellDialogSet(props: {
  open: ShellDialog | null;
  onOpenChange: (dialog: ShellDialog, open: boolean) => void;
  finalFocus: () => HTMLElement | null;
}) {
  return (
    <AuthDialogs
      showRegister={props.open === "register"}
      onShowRegisterChange={(open) => props.onOpenChange("register", open)}
      showSignIn={props.open === "sign-in"}
      onShowSignInChange={(open) => props.onOpenChange("sign-in", open)}
      finalFocus={props.finalFocus}
    />
  );
}
