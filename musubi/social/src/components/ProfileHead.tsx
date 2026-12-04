import { describeAuthError, DISPLAY_NAME_MAX_LENGTH, type PublicProfile } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createSignal, createUniqueId, on, Show } from "solid-js";

import { statusOf } from "../lib/account-deletion";
import { switching } from "../lib/profile-switch";
import { ProfileAvatar } from "./Avatars";

const TOO_LONG = `Use ${DISPLAY_NAME_MAX_LENGTH} characters or fewer.`;

/**
 * The head of Settings → Profile's card: the profile in use, its avatar, its
 * name and its handle, and "Edit name", which changes the display name where
 * it is shown (DESIGN.md §Layout, Settings' profile head).
 *
 * "Edit name" is offered only while the account's list holds the profile in
 * use: without it there is no name to start from, and a field opened empty
 * would clear the name on Save. It is held while a profile switch runs.
 *
 * Pressed, the name gives way to a field holding it, selected, with Save and
 * Cancel where "Edit name" sat (from `md`; under the handle below it). Save
 * submits the form, so an Enter that ends an input method's composition only
 * commits it. The name goes trimmed: one unchanged closes the field and sends
 * nothing; one over the limit says so under the field and sends nothing (a
 * name saved before the limit existed can be longer). While the change runs,
 * Save is busy, Cancel disabled and the field read-only; it lands as
 * "Display name updated" and the new name here, in the account menu and in
 * every list of the account's profiles, which the provider rewrites from
 * osn-api's answer. A refusal keeps the field and what was typed, and says why
 * under it; a 400 (the profile gone, or a name osn-api refuses) also
 * lists the profiles again. Cancel and Escape close the field. Focus goes to
 * the field as it opens and back to "Edit name" as it closes.
 *
 * The edit belongs to the profile it opened for: a switch to another profile
 * closes it, and a change that answers after one says nothing here.
 */
export function ProfileHead(props: {
  /** The profile in use, from the account's list; null until that list holds it. */
  profile: PublicProfile | null;
  /** The access token's handle, shown while the list has not landed. */
  handle: string | null;
}) {
  const { updateProfile, refetchProfiles } = useAuth();
  const lineId = createUniqueId();
  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [draft, setDraft] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [line, setLine] = createSignal<{ text: string; invalid: boolean } | null>(null);
  let field: HTMLInputElement | undefined;
  let editButton: HTMLButtonElement | undefined;

  const editing = () => props.profile !== null && editingId() === props.profile.id;
  const handle = () => props.profile?.handle ?? props.handle;

  // Another profile in use: the field was for the one before it.
  createEffect(
    on(
      () => props.profile?.id,
      (id) => {
        if (editingId() !== null && editingId() !== id) close(false);
      },
      { defer: true },
    ),
  );

  function open() {
    const profile = props.profile;
    if (!profile || switching()) return;
    setLine(null);
    setDraft(profile.displayName ?? "");
    setEditingId(profile.id);
    queueMicrotask(() => {
      field?.focus();
      field?.select();
    });
  }

  function close(refocus = true) {
    setEditingId(null);
    setLine(null);
    if (refocus) queueMicrotask(() => editButton?.focus());
  }

  async function save(e: Event) {
    e.preventDefault();
    const profile = props.profile;
    if (saving() || !profile || !editing()) return;
    const name = draft().trim();
    if (name === (profile.displayName ?? "")) {
      close();
      return;
    }
    if (name.length > DISPLAY_NAME_MAX_LENGTH) {
      setLine({ text: TOO_LONG, invalid: true });
      field?.focus();
      return;
    }
    setLine(null);
    setSaving(true);
    try {
      await updateProfile(profile.id, { displayName: name });
      toast.success("Display name updated");
      if (editingId() === profile.id) close();
    } catch (err) {
      if (editingId() === profile.id) {
        setLine({
          text: `Couldn't save your display name. ${describeAuthError(err, "details")}`,
          invalid: false,
        });
      }
      if (statusOf(err) === 400) void refetchProfiles();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div class="flex items-center gap-4">
      <ProfileAvatar
        profile={props.profile}
        class={editing() ? "size-16 shrink-0 self-start" : "size-16 shrink-0"}
        size="lg"
        decorative
      />
      <Show
        when={editing()}
        fallback={
          <>
            <div class="min-w-0 flex-1">
              <p class="text-foreground text-title font-medium wrap-anywhere">
                {props.profile?.displayName || `@${handle() ?? "…"}`}
              </p>
              <p class="text-muted-foreground text-meta wrap-anywhere">@{handle() ?? "…"}</p>
            </div>
            <Show when={props.profile}>
              <Button
                ref={editButton}
                variant="outline"
                size="sm"
                class="shrink-0 max-md:h-10"
                aria-label="Edit display name"
                disabled={switching()}
                onClick={open}
              >
                Edit name
              </Button>
            </Show>
          </>
        }
      >
        {/* Below `md`: the field, its line, the handle, then Save and Cancel.
            From `md`: the field with Save and Cancel beside it, the line and
            the handle under the field. */}
        <form
          class="flex min-w-0 flex-1 flex-col gap-2 pt-1 md:flex-row md:flex-wrap md:items-center md:gap-x-3"
          onSubmit={(e) => void save(e)}
        >
          <Input
            ref={field}
            name="display_name"
            size="sm"
            autocomplete="off"
            maxLength={DISPLAY_NAME_MAX_LENGTH}
            aria-label="Display name"
            aria-describedby={line() ? lineId : undefined}
            aria-invalid={line()?.invalid || undefined}
            class="order-1 md:min-w-0 md:flex-1"
            value={draft()}
            readOnly={saving()}
            onInput={(e) => setDraft(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || e.isComposing || saving()) return;
              e.preventDefault();
              e.stopPropagation();
              close();
            }}
          />
          <div class="order-4 flex gap-2 max-md:mt-1 md:order-2">
            <Button
              type="submit"
              variant="outline"
              size="sm"
              class="shrink-0 max-md:h-10"
              busy={saving()}
            >
              {saving() ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="shrink-0 max-md:h-10"
              disabled={saving()}
              onClick={() => close()}
            >
              Cancel
            </Button>
          </div>
          <Show when={line()}>
            {(shown) => (
              <Notice
                tone="danger"
                size="inline"
                alert
                id={lineId}
                class="order-2 md:order-3 md:basis-full"
              >
                {shown().text}
              </Notice>
            )}
          </Show>
          <p class="text-muted-foreground text-meta order-3 wrap-anywhere md:order-4 md:basis-full">
            @{handle()}
          </p>
        </form>
      </Show>
    </div>
  );
}
