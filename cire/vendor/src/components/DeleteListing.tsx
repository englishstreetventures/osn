import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, createUniqueId, flush, Show } from "solid-js";

/**
 * "Delete listing", last on the page. The first press puts the question in the
 * button's place, all of it scrolled into view, with what goes for good; only
 * the press under it deletes.
 * `onDelete` answers with why it could not, or `null` once it has.
 */
export default function DeleteListing(props: { onDelete: () => Promise<string | null> }) {
  const [asking, setAsking] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);
  const [problem, setProblem] = createSignal<string | null>(null);
  const titleId = createUniqueId();
  const bodyId = createUniqueId();
  let card: HTMLElement | undefined;
  let title: HTMLHeadingElement | undefined;
  let opener: HTMLButtonElement | undefined;

  const ask = () => {
    setAsking(true);
    flush();
    title?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "nearest" });
  };

  const keep = () => {
    if (deleting()) return;
    setAsking(false);
    setProblem(null);
    flush();
    opener?.focus();
  };

  const go = async () => {
    if (deleting()) return;
    setDeleting(true);
    setProblem(null);
    const failed = await props.onDelete();
    setDeleting(false);
    setProblem(failed);
  };

  return (
    <Show
      when={asking()}
      fallback={
        <Button ref={opener} type="button" variant="quietDanger" class="self-start" onClick={ask}>
          Delete listing
        </Button>
      }
    >
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the card hears Escape from the buttons inside it */}
      <section
        ref={card}
        class={`${cardClass({ tone: "danger", fill: "none" })} scroll-mt-20 scroll-mb-6`}
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          keep();
        }}
      >
        <h3
          ref={title}
          id={titleId}
          tabindex="-1"
          aria-describedby={bodyId}
          class="font-display text-text text-ui-lg leading-ui-tight self-start rounded-sm font-light"
        >
          Delete this listing?
        </h3>
        <div
          id={bodyId}
          class="text-text text-ui-base leading-ui-relaxed flex max-w-prose flex-col gap-2"
        >
          <p class="m-0">
            Your photos, packages, calendar and details go for good, and couples won't find you in
            the directory. You won't be able to read or answer your enquiries here. Couples keep
            their messages and their own copy of your contact details.
          </p>
          <p class="m-0">This doesn't cancel Cire Vendor Pro. You can do that in Billing.</p>
        </div>
        <Show when={problem()}>
          {(words) => (
            <Notice tone="danger" size="sm" alert>
              {words()}
            </Notice>
          )}
        </Show>
        <div class="flex flex-wrap gap-3">
          <Button
            type="button"
            variant="quiet"
            aria-disabled={deleting() ? "true" : undefined}
            onClick={keep}
          >
            Keep listing
          </Button>
          <Button
            type="button"
            variant="danger"
            aria-disabled={deleting() ? "true" : undefined}
            onClick={() => void go()}
          >
            {deleting() ? "Deleting…" : "Delete listing"}
          </Button>
        </div>
      </section>
    </Show>
  );
}
