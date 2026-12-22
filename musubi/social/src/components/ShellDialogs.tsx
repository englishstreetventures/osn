import { mayHavePendingSignUp } from "@osn/auth-ui/pending-waits";
import type { JSX } from "@solidjs/web";
import { createContext, createEffect, createSignal, lazy, Show, useContext } from "solid-js";

import { warmSignUp } from "../lib/sign-up";

const ShellDialogSet = lazy(() =>
  import("./ShellDialogSet").then((m) => ({ default: m.ShellDialogSet })),
);

/**
 * A dialog the shell opens. Each shell marks the control focus returns to when
 * that dialog closes with `data-dialog-return="<dialog>"`.
 */
export type ShellDialog = "sign-in" | "register";

type ShellDialogs = {
  /** Opens a dialog, closing any other. */
  open: (dialog: ShellDialog) => void;
  /**
   * Fetches the dialogs' chunk and mounts the dialogs once it is in. Calling
   * this again after a failure tries the chunk again, and mounts the dialogs
   * if it arrives. Rejects when the chunk does not load; `failed` says so too.
   */
  load: () => Promise<void>;
  /**
   * True once a load has mounted the dialogs. Every Sign in and Create
   * account that opens one — the shells' own and a page's `SignedOutNote` —
   * is drawn `invisible` until then: it holds its place, and never offers a
   * dialog that cannot open yet.
   */
  ready: () => boolean;
  /** True while the last load failed and none has mounted the dialogs. */
  failed: () => boolean;
};

const ShellDialogsContext = createContext<ShellDialogs | null>(null);

/** The shell's dialogs. Throws outside `ShellDialogsProvider`. */
export function useShellDialogs(): ShellDialogs {
  const value = useContext(ShellDialogsContext);
  if (!value) throw new Error("useShellDialogs needs a ShellDialogsProvider above it");
  return value;
}

/**
 * Holds which dialog is open — one at a time — and mounts the dialogs once
 * their chunk has loaded.
 *
 * The chunk is fetched once `loadWhen` is true, at once when it is not given.
 * The shell passes "the session has settled with none", so a signed-in reader
 * does not fetch the sign-in code; a later `load` (a Sign in pressed, a shell
 * drawn after a failure) fetches it whenever it is wanted. With a sign-up to
 * come back to, which the dialogs open on by themselves, the create-account
 * form is fetched beside it.
 *
 * Focus goes back where it came from. No dialog here has a `DialogTrigger`.
 * The element that had focus when a dialog opened takes it back when it
 * closes; if that element is gone — the shell switched while the dialog was
 * open — the current shell's control for that dialog does (`finalFocus`).
 * After a sign-in succeeds, neither exists, and focus stays where the dialog
 * leaves it.
 */
export function ShellDialogsProvider(props: {
  /** True once the dialogs are wanted. */
  loadWhen?: () => boolean;
  children?: JSX.Element;
}) {
  const [current, setCurrent] = createSignal<ShellDialog | null>(null);
  const [ready, setReady] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const mounted = () => {
    setFailed(false);
    setReady(true);
  };
  const load = () =>
    ShellDialogSet.preload().then(mounted, (err: unknown) => {
      setFailed(true);
      throw err;
    });
  createEffect(
    () => props.loadWhen?.() ?? true,
    (wanted) => {
      if (!wanted || ready()) return;
      if (mayHavePendingSignUp()) warmSignUp();
      load().catch(() => {});
    },
  );

  let opener: { element: HTMLElement | null; dialog: ShellDialog } | null = null;

  function open(dialog: ShellDialog) {
    const active = document.activeElement;
    opener = {
      element: active instanceof HTMLElement && active !== document.body ? active : null,
      dialog,
    };
    setCurrent(dialog);
  }

  function onOpenChange(dialog: ShellDialog, isOpen: boolean) {
    if (isOpen) open(dialog);
    else if (current() === dialog) setCurrent(null);
  }

  function returnFocus(): HTMLElement | null {
    const record = opener;
    if (!record) return null;
    return record.element?.isConnected
      ? record.element
      : document.querySelector<HTMLElement>(`[data-dialog-return="${record.dialog}"]`);
  }

  return (
    <ShellDialogsContext value={{ open, load, ready, failed }}>
      {props.children}
      <Show when={ready()}>
        <ShellDialogSet open={current()} onOpenChange={onOpenChange} finalFocus={returnFocus} />
      </Show>
    </ShellDialogsContext>
  );
}
