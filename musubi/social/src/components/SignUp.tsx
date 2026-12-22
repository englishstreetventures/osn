import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { DialogActions } from "@osn/auth-ui/DialogActions";
import { hasPendingSignUp } from "@osn/auth-ui/pending-sign-up";
import type { RegisterProps } from "@osn/auth-ui/Register";
import { Notice } from "@shared/ui/ui/notice";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { createSignal, flush, Show } from "solid-js";

import { loadSignUp, Register, signUpLoaded } from "../lib/sign-up";
import { ResponsiveSkeleton } from "./ResponsiveSkeleton";
import { LOAD_FAILED } from "./ShellFrame";
import { SIGN_UP_HEADING, SignUpFieldsLoading, SignUpResumeLoading } from "./SignInLoading";

/**
 * `Register`, whose chunk loads the first time it is wanted. Until it is in,
 * the form's own shape stands in its place under the same title, with a Cancel
 * that works; if it does not load, the failed-load line does. On a page, focus
 * on that Cancel moves to the form's own as the form lands.
 */
export function SignUp(props: RegisterProps) {
  const [state, setState] = createSignal<"loading" | "ready" | "failed">(
    signUpLoaded() ? "ready" : "loading",
  );
  let waiting: HTMLDivElement | undefined;
  function land() {
    const frame = waiting?.parentElement;
    const held = props.host === "page" && waiting?.contains(document.activeElement);
    setState("ready");
    if (!held) return;
    flush();
    frame?.querySelector("button")?.focus();
  }
  if (!signUpLoaded()) {
    loadSignUp().then(land, () => setState("failed"));
  }
  return (
    <Show
      when={state() === "ready"}
      fallback={
        <SignUpWaiting ref={(el) => (waiting = el)} panel={props} failed={state() === "failed"} />
      }
    >
      <Register {...props} />
    </Show>
  );
}

function SignUpWaiting(props: {
  ref: (el: HTMLDivElement) => void;
  panel: RegisterProps;
  failed: boolean;
}) {
  const resuming = hasPendingSignUp();
  const form = () => !props.failed && !resuming;
  const page = () => (props.panel.host === "page" ? props.panel : undefined);
  const body = () => (
    <Show
      when={!props.failed}
      fallback={
        <Notice tone="danger" size="inline" alert>
          {LOAD_FAILED}
        </Notice>
      }
    >
      <Show when={!resuming} fallback={<SignUpResumeLoading />}>
        <SignUpFieldsLoading turnstileSiteKey={props.panel.turnstileSiteKey} />
      </Show>
    </Show>
  );
  return (
    <div ref={props.ref} class="flex flex-col" aria-busy={props.failed ? undefined : "true"}>
      <Show
        when={page()}
        fallback={
          <>
            <AuthHeader host="dialog" title={SIGN_UP_HEADING} />
            <div class="flex flex-col gap-4 p-4">
              {body()}
              <Show when={form() && props.panel.onSignIn}>
                <Skeleton standsFor="line" width={52} height={4.5} class="self-center" />
              </Show>
            </div>
            <DialogActions onCancel={() => props.panel.onCancel()}>
              <Show when={form()}>
                <ResponsiveSkeleton standsFor="control" width={37.5} height={8} phoneHeight={10} />
              </Show>
            </DialogActions>
          </>
        }
      >
        {(onPage) => (
          <>
            <AuthHeader
              host="page"
              title={SIGN_UP_HEADING}
              onCancel={() => onPage().onCancel()}
              cancelLabel={onPage().cancelLabel}
            />
            <div class="flex flex-col gap-4 pt-6">
              {body()}
              <Show when={form()}>
                <Skeleton standsFor="control" height={9} />
              </Show>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}
