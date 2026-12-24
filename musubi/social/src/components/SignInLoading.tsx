import { HANDLE_HINT, IDENTIFIER_HINT } from "@osn/auth-ui/handle-copy";
import { hasPendingSignUp, storedDraft } from "@osn/auth-ui/pending-sign-up";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { For, Show } from "solid-js";

import { PRODUCT_NAME, TURNSTILE_SITEKEY } from "../lib/auth";
import { ResponsiveSkeleton } from "./ResponsiveSkeleton";

interface LoadingField {
  label: number;
  hint: string | undefined;
}

const signUpFields = (birthdateTyped: boolean): LoadingField[] => [
  { label: 4, hint: undefined },
  { label: 3.5, hint: HANDLE_HINT },
  {
    label: 3.5,
    hint: birthdateTyped ? undefined : "You must be 13 or older to create an account.",
  },
  { label: 3.5, hint: undefined },
];
const SIGN_IN_FIELDS: LoadingField[] = [{ label: 3.5, hint: IDENTIFIER_HINT }];

/** The create-account form's title, the same while its code loads as after. */
export const SIGN_UP_HEADING = `Create your ${PRODUCT_NAME} account`;

function Fields(props: { fields: LoadingField[] }) {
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
 * The create-account form's fields and agreement line while its code loads,
 * with the gap its human check takes when there is a sitekey. The caller
 * stacks them, draws the title and the action, and sets `aria-busy`.
 */
export function SignUpFieldsLoading(props: { turnstileSiteKey: string | undefined }) {
  return (
    <>
      <Fields fields={signUpFields(storedDraft().birthdate !== "")} />
      <Show when={props.turnstileSiteKey?.trim()}>
        <div data-slot="challenge-space" />
      </Show>
      <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
        By creating an account you agree to the Terms of Service and acknowledge the Privacy Notice.
      </p>
    </>
  );
}

/**
 * A sign-up picked up again while its code loads: the form opens past its
 * fields, on the email wait or the passkey, so no field stands here.
 */
export function SignUpResumeLoading() {
  return (
    <div class="flex flex-col gap-2">
      <Skeleton standsFor="line" height={4.5} />
      <Skeleton standsFor="line" width={52} height={4.5} />
    </div>
  );
}

/** `/authorize`'s sign-in panel while its code loads, in the panel's own shape. */
export function SignInLoading(props: { mode: "register" | "signIn" }) {
  const register = () => props.mode === "register";
  const resuming = hasPendingSignUp();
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
          <Show when={!resuming} fallback={<SignUpResumeLoading />}>
            <SignUpFieldsLoading turnstileSiteKey={TURNSTILE_SITEKEY} />
          </Show>
        </Show>
        <Show when={!(register() && resuming)}>
          <Skeleton standsFor="control" height={9} />
        </Show>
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
