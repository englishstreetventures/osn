import Button, { proseLinkClass } from "@cire/ui/button";
import Reveal from "@cire/ui/reveal";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Textarea } from "@shared/ui/ui/textarea";
import { createEffect, createMemo, createSignal, createUniqueId, Show } from "solid-js";

import {
  formatGiftPrice,
  giftRegistryExternalHref,
  giftRegistryQuantityHint,
  giftRegistryRemaining,
  GIFT_REGISTRY_MAX_QUANTITY,
  type GiftRegistryClaimBody,
  type GiftRegistryHouseholdClaim,
} from "../../lib/gift-registry";
import type { GiftRegistryItem } from "../../lib/gift-registry-read";
import { buildSrcSet, variantSrc } from "../invite-images";
import { moveFocus, pressedByPointer } from "../quiet-focus";

/**
 * The image box's shape. Exported for the drift guard in the tests: it exists
 * BOTH as the literal `aspect-4/3` inside {@link GIFT_CARD_IMAGE_CLASS} — the
 * Tailwind scanner reads source text, so a computed class emits no CSS at all —
 * and as this number in the card's `contain-intrinsic-size` reserve. The two
 * have to be asserted equal rather than trusted.
 */
export const GIFT_CARD_IMAGE_ASPECT = 4 / 3;

/** The image box: a fixed 4∶3 frame, centre-cropped, so a grid of mixed source
 *  shapes reads as one list rather than a ragged collage. */
export const GIFT_CARD_IMAGE_CLASS = "aspect-4/3 w-full object-cover";

interface GiftRegistryItemCardProps {
  item: GiftRegistryItem;
  /** The wedding's one primary currency, from the registry payload. */
  currency: string;
  /** Base image URL for this item (no `?variant=` yet), or null for no image. */
  imageBase: string | null;
  /** THIS household's own claim on this item, if it has one. */
  claim: GiftRegistryHouseholdClaim | undefined;
  /** Whether a claim/release control may be shown at all (i.e. signed in). */
  canClaim: boolean;
  /**
   * The organiser's preview session, which may not write. The card shows the
   * Reserve control a guest sees, disabled, and nothing else that writes.
   */
  preview?: boolean;
  /** A write on THIS card is in flight. */
  busy: boolean;
  /** Resolves `true` when the claim landed, which closes the form. */
  onClaim: (body: GiftRegistryClaimBody) => Promise<boolean>;
  onRelease: () => void;
}

/**
 * One gift on the couple's list, as a guest sees it.
 *
 * THE PRIVACY PROPERTY THIS COMPONENT EXISTS TO KEEP: a guest sees what they
 * themselves can do with this gift, and nothing about anybody else. Who reserved
 * it, what anyone spent, and any running total are the couple's alone. That is
 * enforced at the API — the guest list read never selects a claimant identity — and
 * this card must never become the place it leaks back in. The ONLY name this
 * component may ever render is the household's OWN `displayName`, echoed back
 * inside its own claim, and only because that household typed it.
 *
 * A gift nobody can still reserve says so with a disabled control reading
 * "Reserved". No count and no sentence about another guest: the card states what
 * is left to do, never how many people got there first.
 *
 * A CLAIM IS NOT A PURCHASE. The guest reserves; nothing is charged, nothing is
 * sent. The copy says "reserve" throughout for that reason.
 */
export function GiftRegistryItemCard(props: GiftRegistryItemCardProps) {
  const [open, setOpen] = createSignal(false);
  let title!: HTMLHeadingElement;
  let actions!: HTMLDivElement;
  let form: HTMLFormElement | undefined;
  let sending = false;
  let confirmedByPointer = false;
  const [quantityText, setQuantityText] = createSignal("1");
  const [note, setNote] = createSignal("");
  const [displayName, setDisplayName] = createSignal("");

  const remaining = createMemo(() => giftRegistryRemaining(props.item));

  const fullyReserved = createMemo(() => remaining() === 0 && !props.claim);

  const maxQuantity = createMemo(() =>
    Math.min(GIFT_REGISTRY_MAX_QUANTITY, remaining() + (props.claim?.quantity ?? 0)),
  );

  const price = createMemo(() => formatGiftPrice(props.item.priceMinor, props.currency));

  const externalHref = createMemo(() => giftRegistryExternalHref(props.item.externalUrl));

  const canReserveMore = createMemo(() => maxQuantity() >= 1);

  const quantityHint = createMemo(() =>
    giftRegistryQuantityHint(maxQuantity(), props.item.quantityWanted),
  );
  const quantityHintId = createUniqueId();

  createEffect(canReserveMore, (can) => {
    if (!can && !sending) closeForm();
  });

  function focusInForm(): boolean {
    return form?.isConnected === true && form.contains(document.activeElement);
  }

  function closeForm(sentFromForm = false, quiet = false) {
    const active = document.activeElement;
    const held = focusInForm() || (sentFromForm && (active === null || active === document.body));
    setOpen(false);
    if (!held) return;
    queueMicrotask(() => {
      moveFocus(actions.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? title, quiet);
    });
  }

  function refocusConfirm(quiet: boolean) {
    const active = document.activeElement;
    if (form?.isConnected !== true || (active !== null && active !== document.body)) return;
    moveFocus(form.querySelector<HTMLButtonElement>('button[type="submit"]') ?? undefined, quiet);
  }

  function openForm() {
    setQuantityText(String(Math.min(Math.max(1, props.claim?.quantity ?? 1), maxQuantity())));
    setNote(props.claim?.note ?? "");
    setDisplayName(props.claim?.displayName ?? "");
    setOpen(true);
  }

  function boundedQuantity(): number {
    const parsed = Math.floor(Number(quantityText().trim()));
    if (!Number.isFinite(parsed)) return 1;
    return Math.min(Math.max(1, parsed), Math.max(1, maxQuantity()));
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const trimmedNote = note().trim();
    const trimmedName = displayName().trim();
    const quantity = boundedQuantity();
    setQuantityText(String(quantity));
    const sentFromForm = focusInForm();
    const quiet = confirmedByPointer;
    sending = true;
    let landed = false;
    try {
      landed = await props.onClaim({
        quantity,
        note: trimmedNote === "" ? null : trimmedNote,
        displayName: trimmedName === "" ? null : trimmedName,
      });
    } finally {
      sending = false;
    }
    if (landed || !canReserveMore()) closeForm(sentFromForm, quiet);
    else if (sentFromForm) refocusConfirm(quiet);
  }

  return (
    <article
      data-gift-item={props.item.id}
      class="border-border bg-surface-raised rounded-ui-lg flex w-full flex-col overflow-hidden border text-left [content-visibility:auto]"
      style={{ "contain-intrinsic-size": "auto 22rem" }}
    >
      <Show when={props.imageBase}>
        {(base) => (
          <img
            src={variantSrc(base(), "card")}
            srcset={buildSrcSet(base(), ["thumb", "card"])}
            sizes="(min-width: 64rem) 21rem, (min-width: 48rem) 45vw, 100vw"
            alt=""
            loading="lazy"
            decoding="async"
            class={fullyReserved() ? `${GIFT_CARD_IMAGE_CLASS} opacity-50` : GIFT_CARD_IMAGE_CLASS}
          />
        )}
      </Show>

      <div class="flex flex-1 flex-col gap-3 p-5 max-[20rem]:px-3">
        <h3
          ref={title}
          tabindex="-1"
          class="font-display text-text text-ui-md leading-ui-snug font-light"
        >
          {props.item.title}
        </h3>

        <Show when={props.item.description}>
          {(description) => (
            <p class="font-body text-text-muted text-ui-sm leading-ui-normal break-words whitespace-pre-line">
              {description()}
            </p>
          )}
        </Show>

        <Show when={price()}>
          {(amount) => <p class="font-body text-gold-ink text-ui-base">{amount()}</p>}
        </Show>

        <Show when={externalHref()}>
          {(href) => (
            <a
              href={href()}
              target="_blank"
              rel="noopener noreferrer"
              class={`${proseLinkClass({ tone: "muted" })} font-body text-ui-sm self-start`}
            >
              View this gift
              <span class="sr-only"> (opens in a new tab)</span>
            </a>
          )}
        </Show>

        <Show when={props.claim}>
          {(claim) => (
            <div class="break-words">
              <Notice size="sm" tone="accent" fill="none" data-gift-mine>
                You reserved {claim().quantity === 1 ? "this" : `${claim().quantity} of these`}
                <Show when={claim().displayName}>{(name) => <> as {name()}</>}</Show>.
              </Notice>
            </div>
          )}
        </Show>

        <div ref={actions} class="mt-auto flex flex-wrap items-center gap-3 pt-2">
          <Show when={fullyReserved()}>
            <Button variant="cta" disabled>
              Reserved
            </Button>
          </Show>
          <Show when={props.preview && !fullyReserved()}>
            <Button variant="cta" disabled>
              Reserve
            </Button>
          </Show>
          <Show when={props.canClaim && !open()}>
            <Show when={canReserveMore()}>
              <Button variant="cta" disabled={props.busy} onClick={openForm}>
                {props.claim ? "Change" : "Reserve"}
              </Button>
            </Show>
            <Show when={props.claim}>
              <Button
                variant="touchLink"
                type="button"
                disabled={props.busy}
                onClick={() => props.onRelease()}
              >
                Release
              </Button>
            </Show>
          </Show>
        </div>

        <div class="-mt-3">
          <Reveal pace="slow" when={open() && props.canClaim}>
            <form ref={form} class="flex flex-col gap-3 pt-4" onSubmit={submit}>
              <div class="flex flex-col gap-1">
                <label class="font-body text-text-muted text-ui-xs flex flex-col gap-1">
                  <span class="tracking-ui-widest uppercase max-[20rem]:tracking-normal">
                    How many
                  </span>
                  <Input
                    fill="ink"
                    size="touch"
                    type="number"
                    min="1"
                    max={maxQuantity()}
                    step="1"
                    value={quantityText()}
                    aria-describedby={quantityHint() ? quantityHintId : undefined}
                    onInput={(e) => setQuantityText(e.currentTarget.value)}
                  />
                </label>
                <Show when={quantityHint()}>
                  {(hint) => (
                    <p id={quantityHintId} class="font-body text-text-muted text-ui-xs">
                      {hint()}
                    </p>
                  )}
                </Show>
              </div>

              <label class="font-body text-text-muted text-ui-xs flex flex-col gap-1">
                <span class="tracking-ui-widest uppercase max-[20rem]:tracking-normal">
                  From (optional)
                </span>
                <Input
                  fill="ink"
                  size="touch"
                  type="text"
                  maxlength="80"
                  value={displayName()}
                  onInput={(e) => setDisplayName(e.currentTarget.value)}
                  placeholder="The Ashworths"
                />
              </label>

              <label class="font-body text-text-muted text-ui-xs flex flex-col gap-1">
                <span class="tracking-ui-widest uppercase max-[20rem]:tracking-normal">
                  Note for the couple (optional)
                </span>
                <Textarea
                  fill="ink"
                  size="touch"
                  rows="2"
                  maxlength="500"
                  value={note()}
                  onInput={(e) => setNote(e.currentTarget.value)}
                />
              </label>

              <div class="flex flex-wrap gap-3">
                <Button
                  type="submit"
                  variant="cta"
                  disabled={props.busy}
                  onClick={(e) => (confirmedByPointer = pressedByPointer(e))}
                >
                  {props.busy ? "Saving" : "Confirm"}
                </Button>
                <Button
                  variant="touchLink"
                  type="button"
                  disabled={props.busy}
                  onClick={(e) => closeForm(false, pressedByPointer(e))}
                >
                  Cancel
                </Button>
              </div>
            </form>
          </Reveal>
        </div>
      </div>
    </article>
  );
}
