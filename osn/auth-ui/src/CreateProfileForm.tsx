import { describeAuthError } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { toast, type ToastOptions } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { UsernameInput } from "@shared/ui/ui/username-input";
import { createSignal, createUniqueId, onCleanup, Show } from "solid-js";

import { describedBy, fieldError, type FieldError } from "./error-lines";
import { HANDLE_HINT, HANDLE_TOO_LONG } from "./handle-copy";
import { stepAction, ViewStep } from "./ViewParts";

const HANDLE_RE = /^[a-z0-9_]{1,30}$/;

export interface CreateProfileFormProps {
  /**
   * Server-side handle availability check. When provided, the form debounces
   * calls on input and gates the submit button on `available`. Build it from
   * the existing `registrationClient.checkHandle` in the consuming app. The
   * form aborts the previous in-flight check via the `signal` before issuing
   * a new one — implementations that ignore it still work.
   */
  checkHandle?: (handle: string, signal?: AbortSignal) => Promise<{ available: boolean }>;
  onSuccess?: (profile: { id: string; handle: string }) => void;
  /**
   * The success toast's one action, built from the profile just made: the
   * host's way to act on it, such as switching to it. Without it the toast
   * says the profile was made and offers nothing.
   */
  successAction?: (profile: { id: string; handle: string }) => ToastOptions["action"];
  onCancel?: () => void;
  /**
   * Called with `true` when the create request starts and `false` once it
   * ends, after `onSuccess` on success, so a host that draws the form in a
   * dialog can refuse to close it meanwhile, as Cancel is disabled then.
   */
  onBusyChange?: (busy: boolean) => void;
}

export function CreateProfileForm(props: CreateProfileFormProps) {
  const { createProfile } = useAuth();

  const [handle, setHandle] = createSignal("");
  const [displayName, setDisplayName] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  // Above the submit, tied to the handle: the only field the server judges.
  const [error, setError] = createSignal<FieldError | null>(null);
  const errorId = createUniqueId();
  const [handleStatus, setHandleStatus] = createSignal<
    "idle" | "checking" | "available" | "taken" | "invalid" | "error"
  >("idle");

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  // Cancels the previous in-flight availability probe when a new one fires,
  // so debounced typing bursts never stack requests.
  let checkAbort: AbortController | null = null;
  onCleanup(() => {
    if (debounceTimer) clearTimeout(debounceTimer);
    checkAbort?.abort();
  });

  function onHandleInput(value: string) {
    const next = value.toLowerCase().replace(/[^a-z0-9_]/g, "");
    setHandle(next);
    if (debounceTimer) clearTimeout(debounceTimer);
    if (!next) {
      setHandleStatus("idle");
      return;
    }
    if (!HANDLE_RE.test(next)) {
      setHandleStatus("invalid");
      return;
    }
    if (!props.checkHandle) {
      // No server check — treat local validation as sufficient.
      setHandleStatus("available");
      return;
    }
    setHandleStatus("checking");
    debounceTimer = setTimeout(async () => {
      checkAbort?.abort();
      const controller = new AbortController();
      checkAbort = controller;
      try {
        const { available } = await props.checkHandle!(next, controller.signal);
        if (handle() !== next) return;
        setHandleStatus(available ? "available" : "taken");
      } catch {
        // An aborted probe was superseded (or unmounted) — never an error state.
        if (controller.signal.aborted || handle() !== next) return;
        setHandleStatus("error");
      }
    }, 300);
  }

  const canSubmit = () => handleStatus() === "available";

  async function submit(e: Event) {
    e.preventDefault();
    if (busy() || !canSubmit()) return;
    setBusy(true);
    // Told here rather than from an effect, so the `false` below still
    // reaches the host when the form has unmounted before the request ends.
    props.onBusyChange?.(true);
    setError(null);
    try {
      const profile = await createProfile(handle(), displayName().trim() || undefined);
      const action = props.successAction?.(profile);
      const message = `Profile @${profile.handle} created`;
      if (action) toast.success(message, { action });
      else toast.success(message);
      props.onSuccess?.(profile);
    } catch (err) {
      setError(fieldError(describeAuthError(err, "details"), err));
    } finally {
      setBusy(false);
      props.onBusyChange?.(false);
    }
  }

  return (
    // Its one host, `ProfileOnboarding`, draws it in a dialog: the body, then
    // the footer's Cancel and Create profile. The step sits inside the form,
    // footer and all, so Enter in a field submits.
    <form onSubmit={submit} class="flex flex-col">
      <ViewStep
        host="dialog"
        onCancel={props.onCancel}
        cancelDisabled={busy()}
        action={
          <Button
            type="submit"
            {...stepAction("dialog")}
            busy={busy()}
            disabled={!busy() && !canSubmit()}
          >
            {busy() ? "Creating…" : "Create profile"}
          </Button>
        }
      >
        <Field labelTreatment="plain" label="Handle" hint={HANDLE_HINT}>
          {(field) => (
            <UsernameInput
              id={field.id}
              required
              spellcheck="false"
              value={handle()}
              onInput={onHandleInput}
              status={handleStatus()}
              invalidMessage={HANDLE_TOO_LONG}
              aria-describedby={describedBy(field["aria-describedby"], error() && errorId)}
              aria-invalid={error()?.invalid ? "true" : undefined}
            />
          )}
        </Field>

        <Field labelTreatment="plain" label="Display name (optional)">
          {(field) => (
            <Input
              {...field}
              type="text"
              value={displayName()}
              onInput={(e) => setDisplayName(e.currentTarget.value)}
            />
          )}
        </Field>

        <Show when={error()}>
          {(line) => (
            <Notice tone="danger" size="inline" alert id={errorId}>
              {line().text}
            </Notice>
          )}
        </Show>
      </ViewStep>
    </form>
  );
}
