import Button, { proseLinkClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { useAuth } from "@shared/rp-auth/solid";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Modal } from "@shared/ui/ui/modal";
import { createSignal, Show } from "solid-js";

import { isAuthExpired, redirectToLogin } from "../lib/api";
import { followInApp, type InAppLink } from "../lib/link-click";
import { deleteWedding } from "../lib/wedding-lifecycle";

const DANGER_ZONE_CLASS = cardClass({ tone: "danger", fill: "none" });

/**
 * The danger zone at the foot of Settings: an owner deletes the wedding.
 *
 * One owner's confirmation is enough — every owner holds every owner power —
 * so the confirmation is typing the wedding's link name, the one thing that
 * names this wedding and no other. The delete is soft: guests lose the invite
 * at once, and any owner can restore it from the wedding list for 7 days.
 * Rendered only for an owner; the API refuses everyone else regardless.
 */
export default function DeleteWeddingDialog(props: {
  weddingId: string;
  /** The wedding's slug — what the owner must type. */
  slug: string;
  /** The delete went through; the wedding can be restored until `restoreUntil` (ISO). */
  onDeleted: (restoreUntil: string) => void;
  /** Settings → Export, the whole wedding as one download, for a copy first.
   *  Following it leaves the dialog, and the typed name with it. */
  exportPage: InAppLink;
}) {
  const { authFetch } = useAuth();
  const [open, setOpen] = createSignal(false);
  const [typed, setTyped] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const confirmed = () => typed() === props.slug && props.slug.length > 0;
  const errors = () => {
    const message = error();
    return message ? [message] : undefined;
  };

  function close() {
    if (busy()) return;
    setOpen(false);
  }

  function reset() {
    setTyped("");
    setError(null);
  }

  async function confirm() {
    if (!confirmed() || busy()) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await deleteWedding(authFetch, props.weddingId, typed());
      if (outcome.ok) {
        setOpen(false);
        props.onDeleted(outcome.restoreUntil);
        return;
      }
      setError(outcome.message);
    } catch (err) {
      if (isAuthExpired(err)) {
        redirectToLogin();
        return;
      }
      setError("Could not delete the wedding. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="danger-zone-title" class={DANGER_ZONE_CLASS}>
      <h3 id="danger-zone-title" class="font-display text-text text-ui-md font-light">
        Delete this wedding
      </h3>
      <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
        Guests lose the invite straight away. You or any other owner can restore it from your
        wedding list for 7 days; after that it is deleted for good, with its guests, replies and
        gifts.
      </p>
      <Button variant="quietDanger" type="button" class="self-start" onClick={() => setOpen(true)}>
        Delete wedding…
      </Button>

      <Modal
        open={open()}
        onClose={close}
        afterClose={reset}
        label="Delete this wedding"
        class="w-full max-w-md"
      >
        <form
          class="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void confirm();
          }}
        >
          <p class="font-display text-text text-ui-md font-light">Delete this wedding?</p>
          <ul class="font-body text-text-muted text-ui-sm leading-ui-normal flex list-disc flex-col gap-1 pl-5">
            <li>Every guest&apos;s invite link and code stop working at once.</li>
            <li>
              You or any other owner can restore it from your wedding list for 7 days, exactly as it
              was. After that it is deleted for good.
            </li>
            <li>
              Want a copy?{" "}
              <a
                href={props.exportPage.href}
                class={proseLinkClass()}
                onClick={(e) => followInApp(props.exportPage)(e)}
              >
                Download the whole wedding
              </a>{" "}
              first: guests, replies, gifts, pictures and the rest, in one file.
            </li>
            <li>
              A Stripe account you connected for cash gifts stays with Stripe, and keeps taking
              gifts for any other wedding that uses it. Close it from your Stripe Express dashboard
              only if no other wedding of yours needs it.
            </li>
          </ul>
          <Field
            label={
              <>
                Type <span class="normal-case">{props.slug}</span> to confirm
              </>
            }
            errors={errors()}
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                value={typed()}
                autocomplete="off"
                spellcheck="false"
                onInput={(e) => {
                  setTyped(e.currentTarget.value);
                  setError(null);
                }}
                disabled={busy()}
              />
            )}
          </Field>
          <div class="flex flex-wrap justify-end gap-2">
            <Button variant="quiet" type="button" onClick={close} disabled={busy()}>
              Cancel
            </Button>
            <Button variant="danger" type="submit" disabled={!confirmed() || busy()}>
              <Show when={busy()} fallback="Delete wedding">
                Deleting…
              </Show>
            </Button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
