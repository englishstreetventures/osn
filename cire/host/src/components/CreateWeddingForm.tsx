import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { useAuth } from "@shared/rp-auth/solid";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, For, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin } from "../lib/api";
import { BLOCK_CHOSEN, BLOCK_IDLE } from "../lib/chosen-block";
import { haptic } from "../lib/touch-feedback";
import { type CodeStyle, MAX_DISPLAY_NAME, type WeddingSummary } from "../lib/wedding-summary";

const FORM_CLASS = `${cardClass({ padding: "lg" })} gap-4`;

const CODE_STYLE_OPTIONS: { value: CodeStyle; label: string; hint: string }[] = [
  {
    value: "secure",
    label: "Secure",
    hint: "Longer codes that are harder to guess. Recommended.",
  },
  {
    value: "simple",
    label: "Simple",
    hint: "Shorter, friendlier codes — easy to read aloud or type.",
  },
];

/**
 * Inline form to create a new wedding. POSTs the display name to
 * /api/organiser/weddings (owner = the signed-in organiser, derived server-side
 * from the OSN token) and hands the created wedding back to the parent so it can
 * update the list without a round-trip.
 */
export default function CreateWeddingForm(props: {
  onCreated: (wedding: WeddingSummary) => void;
  onCancel?: () => void;
  /** What the name field starts with. Read once, when the form opens: it
   *  fills the field and nothing else. */
  initialName?: string;
}) {
  const { authFetch } = useAuth();
  const [name, setName] = createSignal(props.initialName ?? "");
  const [codeStyle, setCodeStyle] = createSignal<CodeStyle>("secure");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  async function submit(e: Event) {
    e.preventDefault();
    const displayName = name().trim();
    if (!displayName) {
      setError("Give the wedding a name.");
      haptic("reject");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await authFetch(apiUrl("/api/organiser/weddings"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName, codeStyle: codeStyle() }),
      });
      if (res.status === 401) {
        redirectToLogin();
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Could not create the wedding (${res.status}).`);
      }
      const body = (await res.json()) as { wedding: WeddingSummary };
      setName("");
      haptic("commit");
      props.onCreated(body.wedding);
    } catch (err) {
      if (isAuthExpired(err)) {
        redirectToLogin();
        return;
      }
      setError(err instanceof Error ? err.message : "Could not create the wedding.");
      haptic("reject");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class={FORM_CLASS} onSubmit={submit}>
      <h2 class="font-display text-text text-ui-lg font-light">Start a new celebration</h2>

      <Field label="Wedding name">
        {(field) => (
          <Input
            size="form"
            {...field}
            value={name()}
            maxlength={MAX_DISPLAY_NAME}
            placeholder="e.g. Nadia &amp; Sam"
            autocomplete="off"
            onInput={(e) => setName(e.currentTarget.value)}
            disabled={busy()}
          />
        )}
      </Field>

      <Fieldset legend="Guest code style">
        <div class="flex flex-col gap-2 @lg/page:flex-row">
          <For each={CODE_STYLE_OPTIONS}>
            {(option) => (
              <label
                class={`rounded-ui-field bg-bg flex flex-1 cursor-pointer flex-col gap-1 border p-3 transition-[color,background-color,border-color,box-shadow] ${
                  codeStyle() === option.value ? BLOCK_CHOSEN : BLOCK_IDLE
                } ${busy() ? "opacity-40" : ""}`}
              >
                <span class="flex items-center gap-2">
                  <input
                    type="radio"
                    name="codeStyle"
                    value={option.value}
                    checked={codeStyle() === option.value}
                    disabled={busy()}
                    onChange={() => setCodeStyle(option.value)}
                  />
                  <span class="font-body text-text text-ui-base">{option.label}</span>
                </span>
                <span class="font-body text-text-muted text-ui-sm leading-ui-snug pl-6">
                  {option.hint}
                </span>
              </label>
            )}
          </For>
        </div>
      </Fieldset>

      <div class="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={busy()}>
          {busy() ? "Creating…" : "Create wedding"}
        </Button>
        <Show when={props.onCancel}>
          <Button
            variant="subtle"
            type="button"
            onClick={() => props.onCancel?.()}
            disabled={busy()}
          >
            Cancel
          </Button>
        </Show>
      </div>

      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>
    </form>
  );
}
