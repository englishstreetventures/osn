import { HANDLE_HINT, IDENTIFIER_HINT } from "@osn/auth-ui/handle-copy";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { For, Show } from "solid-js";

import { PRODUCT_NAME } from "../lib/auth";
import { ResponsiveSkeleton } from "./ResponsiveSkeleton";

const SIGN_UP_FIELDS = [
  { label: 4, hint: undefined },
  { label: 3.5, hint: HANDLE_HINT },
  { label: 3.5, hint: "You must be 13 or older to create an account." },
  { label: 3.5, hint: undefined },
];
const SIGN_IN_FIELDS = [{ label: 3.5, hint: IDENTIFIER_HINT }];

/** The create-account form's title, the same while its code loads as after. */
export const SIGN_UP_HEADING = `Create your ${PRODUCT_NAME} account`;

function Fields(props: { fields: typeof SIGN_UP_FIELDS }) {
  return (
    <For each={props.fields}>
      {(field) => (
        <div class="flex flex-col gap-1.5">
          <Skeleton standsFor="line" width={28} height={field.label} />
          <Skeleton standsFor="field" height={9} />
          <Show when={field.hint}>
            {(hint) => (
              <p class="font-ui-body text-ui-ink-secondary text-ui-xs leading-ui-snug">{hint()}</p>
            )}
          </Show>
        </div>
      )}
    </For>
  );
}

/**
 * The create-account form's fields and agreement line while its code loads.
 * The caller stacks them, draws the title and the action, and sets `aria-busy`.
 */
export function SignUpFieldsLoading() {
  return (
    <>
      <Fields fields={SIGN_UP_FIELDS} />
      <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
        By creating an account you agree to the Terms of Service and acknowledge the Privacy Notice.
      </p>
    </>
  );
}

/** `/authorize`'s sign-in panel while its code loads, in the panel's own shape. */
export function SignInLoading(props: { mode: "register" | "signIn" }) {
  const register = () => props.mode === "register";
  return (
    <div aria-busy="true">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-ui-ink text-ui-md font-ui-title wrap-anywhere">
          {register() ? SIGN_UP_HEADING : `Sign in to ${PRODUCT_NAME}`}
        </h2>
        <Show when={register()}>
          <ResponsiveSkeleton
            standsFor="control"
            width={29}
            height={8}
            phoneHeight={10}
            class="shrink-0"
          />
        </Show>
      </div>
      <div class="flex flex-col gap-4 pt-6">
        <Show when={register()} fallback={<Fields fields={SIGN_IN_FIELDS} />}>
          <SignUpFieldsLoading />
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
