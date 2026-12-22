import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { DialogActions } from "@osn/auth-ui/DialogActions";
import type { RegisterProps } from "@osn/auth-ui/Register";
import { Notice } from "@shared/ui/ui/notice";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { createSignal, Show } from "solid-js";

import { loadSignUp, Register, signUpLoaded } from "../lib/sign-up";
import { ResponsiveSkeleton } from "./ResponsiveSkeleton";
import { LOAD_FAILED } from "./ShellFrame";
import { SIGN_UP_HEADING, SignUpFieldsLoading } from "./SignInLoading";

/**
 * `Register`, whose chunk loads the first time it is wanted. Until it is in,
 * the form's own shape stands in its place under the same title, with a Cancel
 * that works; if it does not load, the failed-load line does.
 */
export function SignUp(props: RegisterProps) {
  const [state, setState] = createSignal<"loading" | "ready" | "failed">(
    signUpLoaded() ? "ready" : "loading",
  );
  if (!signUpLoaded()) {
    loadSignUp().then(
      () => setState("ready"),
      () => setState("failed"),
    );
  }
  return (
    <Show
      when={state() === "ready"}
      fallback={<SignUpWaiting panel={props} failed={state() === "failed"} />}
    >
      <Register {...props} />
    </Show>
  );
}

function SignUpWaiting(props: { panel: RegisterProps; failed: boolean }) {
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
      <SignUpFieldsLoading />
    </Show>
  );
  return (
    <div class="flex flex-col" aria-busy={props.failed ? undefined : "true"}>
      <Show
        when={page()}
        fallback={
          <>
            <AuthHeader host="dialog" title={SIGN_UP_HEADING} />
            <div class="flex flex-col gap-4 p-4">
              {body()}
              <Show when={!props.failed && props.panel.onSignIn}>
                <Skeleton standsFor="line" width={52} height={4.5} class="self-center" />
              </Show>
            </div>
            <DialogActions onCancel={() => props.panel.onCancel()}>
              <Show when={!props.failed}>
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
              <Show when={!props.failed}>
                <Skeleton standsFor="control" height={9} />
              </Show>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}
