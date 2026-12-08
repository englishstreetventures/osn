import Button, { buttonClass } from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import Reveal from "@cire/ui/reveal";
import { toast, type ToastOptions } from "@shared/toast";
import { Input } from "@shared/ui/ui/input";
import { Textarea } from "@shared/ui/ui/textarea";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";

import {
  contributeGift,
  formatGiftPrice,
  GIFT_AMOUNT_PRESETS_MINOR,
  parseGiftAmountMinor,
  type GiftContributionResult,
} from "../../lib/gift-registry";
import type { GiftRegistryFund } from "../../lib/gift-registry-read";
import { variantSrc } from "../invite-images";

/**
 * GIVING MONEY, on the couple's gift page.
 *
 * IT IS ALWAYS HERE, whether or not anything is left on the list. A guest who
 * finds every gift taken has not stopped wanting to give something, and a
 * money option that only appears once the list runs dry reads as a consolation
 * prize. It sits under the ledger, above the shelves, in the same place every
 * time.
 *
 * WHAT IT DOES NOT DO. It takes no card details and knows no card details: the
 * button hands the guest to Stripe's own hosted page, which is the only place
 * a number is typed. Nothing is recorded when they leave — the gift is written
 * when Stripe says the money moved, which is the only party that knows.
 *
 * WHAT THE COUPLE SEE, and what nobody else does: the name and note a guest
 * writes here go to the couple's gift log. They are never on this page, in any
 * state, for any visitor — the same rule the item cards keep.
 *
 * THE AMOUNT IS TYPED IN MAJOR UNITS because that is what people type ("50",
 * not "5000"), and converted once, in `parseGiftAmountMinor`, using the same
 * exponent the prices are formatted with. JPY has no minor unit and KWD has
 * three; a fixed ×100 here would be wrong by 100× on a payment screen.
 *
 * THE COUPLE'S CASH FUNDS are a choice of where the money goes, above the
 * amount: "wherever they choose" first and chosen, then each fund by its name,
 * picture and the couple's words. Nothing else about a fund is here, and
 * nothing else exists on the wire to show: its goal and what has come in are
 * the couple's. A group gift is offered the same way, saying what it is — one
 * thing guests give towards together, which the couple buy — and never how
 * near its target it is. A fund that closed while the page was open is said
 * in a toast, whose Refresh reads the list again.
 */

interface GiftMoneyPanelProps {
  /** cire-api origin. */
  apiUrl: string;
  /** The wedding this page renders. */
  slug: string;
  /** The wedding's primary currency — what the presets are denominated in. */
  currency: string;
  /** Back to the invitation, for the one failure a guest can act on. */
  inviteHref: string;
  /**
   * The organiser's preview session, which never gives. The panel is shown as
   * a guest sees it, with its button disabled; the page says why.
   */
  preview?: boolean;
  /** The couple's cash funds, in list order. Absent or empty: no choice shown. */
  funds?: readonly GiftRegistryFund[];
  /** A fund's picture route, with no `?variant=` yet, or null for no picture. */
  fundImageBase?: (fund: GiftRegistryFund) => string | null;
  /**
   * Read the gift list again. The toast for a fund that has closed offers it as
   * Refresh; without it, the toast says so and offers nothing to press.
   */
  refreshList?: () => void;
  /**
   * How the guest is handed to Stripe. A seam, not a setting: the one line
   * that leaves the site is the one line a test cannot let run, and stubbing
   * `window.location` wholesale breaks every later navigation in the file.
   */
  navigate?: (url: string) => void;
}

/**
 * What the guest is told when the hand-off did not happen. `chose.groupGift`
 * says the item they chose was a group gift, for the words a closed one gets.
 */
export function giftMoneyMessage(
  result: GiftContributionResult,
  chose: { groupGift?: boolean } = {},
): string {
  switch (result.kind) {
    case "ok":
      // The caller navigates; nothing is said, because the page is leaving.
      return "";
    case "unavailable":
      return "The couple aren’t taking money gifts at the moment.";
    case "fund-closed":
      // Said in a toast, not the status line; see `showFundClosed`.
      return chose.groupGift === true
        ? "This group gift is no longer available."
        : "This fund is no longer available.";
    case "signed-out":
      return "Your invite session has ended. Enter your invite code again on the invitation.";
    case "rate-limited":
      return result.retryAfterSeconds === null
        ? "That was a lot of tries at once. Give it a moment."
        : `That was a lot of tries at once. Try again in ${result.retryAfterSeconds} seconds.`;
    case "invalid":
      return "That amount is outside what this page can take. Try another.";
    case "preview":
      return "Preview mode. Nothing can be given from a preview.";
    case "error":
      return "Could not reach the payment page. Check your connection and try again.";
  }
}

/**
 * The visible mark of a chosen row: a ring, filled with a dot when chosen.
 *
 * The radios themselves are visually hidden so the whole row can be the
 * control, which leaves the border's colour as the only sign of the choice. A
 * guest who cannot tell gold from grey still has to see which fund the money
 * goes to, so the shape carries it too. Decoration to assistive technology:
 * the hidden radio already says checked.
 */
function ChoiceMark(props: { chosen: boolean }) {
  return (
    <span
      aria-hidden="true"
      class={[
        "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
        { "border-gold-ink": props.chosen, "border-text/55": !props.chosen },
      ]}
    >
      <Show when={props.chosen}>
        <span data-gift-choice-mark class="bg-gold-ink block h-2 w-2 rounded-full" />
      </Show>
    </span>
  );
}

/**
 * One id for the closed-fund toast, so a second refusal updates the one on
 * screen rather than stacking a copy, and a new attempt can take it away.
 */
const FUND_CLOSED_TOAST = "gift-fund-closed";

export function GiftMoneyPanel(props: GiftMoneyPanelProps) {
  // `null` is the "Other" row: a preset is a number, and typing is its absence.
  const [preset, setPreset] = createSignal<number | null>(GIFT_AMOUNT_PRESETS_MINOR[0]);
  // The fund the money goes to, by id; `null` is "wherever they choose".
  const [fundId, setFundId] = createSignal<string | null>(null);
  const funds = createMemo(() => props.funds ?? []);
  // A fund the couple removed leaves the list on the next read. A choice that
  // still named it would send money nowhere the page shows, so it goes back
  // to the couple in general.
  createEffect(() => {
    const chosen = fundId();
    if (chosen !== null && !funds().some((fund) => fund.id === chosen)) setFundId(null);
  });
  const [customText, setCustomText] = createSignal("");
  const [displayName, setDisplayName] = createSignal("");
  const [message, setMessage] = createSignal("");
  const [status, setStatus] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  /** The amount as the server would read it, or `null` while it is unusable. */
  const amountMinor = createMemo(() => {
    const chosen = preset();
    if (chosen !== null) return chosen;
    return parseGiftAmountMinor(customText(), props.currency);
  });

  const priceLabel = (minor: number) => formatGiftPrice(minor, props.currency) ?? String(minor);

  /**
   * The chosen fund has closed. Said in a toast with a Refresh that reads the
   * list again; the fresh list drops the fund, and the effect above hands the
   * choice back to the couple.
   *
   * Pinned, with a close button: the toast carries the way to a fresh list,
   * and one that leaves on its own takes that way with it. The panel's status
   * line stays empty, so the guest is told once.
   */
  function showFundClosed(groupGift: boolean) {
    const options: ToastOptions = {
      id: FUND_CLOSED_TOAST,
      duration: Number.POSITIVE_INFINITY,
      dismissible: true,
    };
    const refresh = props.refreshList;
    if (refresh) options.action = { label: "Refresh", onClick: refresh };
    toast.error(giftMoneyMessage({ kind: "fund-closed" }, { groupGift }), options);
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const amount = amountMinor();
    if (amount === null || busy() || props.preview) return;
    setBusy(true);
    setStatus("");
    // A new attempt has its own outcome; the last closed fund's toast goes.
    toast.dismiss(FUND_CLOSED_TOAST);
    const trimmedName = displayName().trim();
    const trimmedMessage = message().trim();
    const chosen = fundId();
    const result = await contributeGift(props.apiUrl, props.slug, {
      amountMinor: amount,
      itemId: chosen,
      // Empty means "I said nothing", which is `null` on the wire, not `""`.
      displayName: trimmedName === "" ? null : trimmedName,
      message: trimmedMessage === "" ? null : trimmedMessage,
    });
    if (result.kind === "ok") {
      // The hand-off. `assign`, not `replace`: the browser's back button should
      // bring a guest who changes their mind back to the couple's list.
      const go = props.navigate ?? ((url: string) => window.location.assign(url));
      go(result.url);
      return;
    }
    setBusy(false);
    if (result.kind === "fund-closed") {
      showFundClosed(funds().some((fund) => fund.id === chosen && fund.groupGift === true));
      return;
    }
    setStatus(giftMoneyMessage(result));
  }

  return (
    <section
      data-gift-money
      class="border-border rounded-ui-lg max-w-ui-md mx-auto mb-10 border px-5 py-6 text-center"
    >
      <Eyebrow class="mb-2">Give money</Eyebrow>
      <p class="font-body text-text-muted text-ui-base leading-ui-normal mb-5">
        Straight to the couple, whether or not anything is left on the list.
      </p>

      <form onSubmit={(event) => void submit(event)}>
        {/* Where the money goes. Radio-shaped for the same reason the amounts
            are: one choice, heard as a choice. Each fund is its name, its
            picture and the couple's words — the picture is decoration
            (`alt=""`), since the name beside it says what it is. */}
        <Show when={funds().length > 0}>
          <fieldset data-gift-money-funds class="mb-6 border-0 p-0 text-left">
            <legend class="font-body text-text-muted text-ui-sm mb-2">What it’s for</legend>
            <div class="flex flex-col gap-2">
              <label
                class={[
                  "font-body rounded-ui-field focus-within:outline-ui-focus transition-ui-colors flex cursor-pointer items-center gap-3 border px-4 py-3 duration-(--dur-fast) ease-(--ease-out) focus-within:outline-2 focus-within:outline-offset-2",
                  {
                    "border-gold": fundId() === null,
                    "border-border": fundId() !== null,
                  },
                ]}
              >
                <input
                  type="radio"
                  name="gift-fund"
                  class="sr-only"
                  checked={fundId() === null}
                  onChange={() => setFundId(null)}
                />
                <ChoiceMark chosen={fundId() === null} />
                <span class="text-text text-ui-base">Wherever they choose</span>
              </label>
              <For each={funds()}>
                {(fund) => (
                  <label
                    data-gift-money-fund={fund.id}
                    class={[
                      "font-body rounded-ui-field focus-within:outline-ui-focus transition-ui-colors flex cursor-pointer items-start gap-3 border px-4 py-3 duration-(--dur-fast) ease-(--ease-out) focus-within:outline-2 focus-within:outline-offset-2",
                      {
                        "border-gold": fundId() === fund.id,
                        "border-border": fundId() !== fund.id,
                      },
                    ]}
                  >
                    <input
                      type="radio"
                      name="gift-fund"
                      class="sr-only"
                      checked={fundId() === fund.id}
                      onChange={() => setFundId(fund.id)}
                    />
                    <ChoiceMark chosen={fundId() === fund.id} />
                    <Show when={props.fundImageBase?.(fund)}>
                      {(base) => (
                        <img
                          src={variantSrc(base(), "thumb")}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          class="border-border rounded-ui-field aspect-4/3 w-20 shrink-0 border object-cover"
                        />
                      )}
                    </Show>
                    <span class="flex min-w-0 flex-col gap-1">
                      <Show when={fund.groupGift === true}>
                        <span class="text-text-muted text-ui-xs tracking-ui-widest uppercase">
                          Group gift
                        </span>
                      </Show>
                      <span class="font-display text-text text-ui-md leading-ui-snug font-light break-words">
                        {fund.title}
                      </span>
                      <Show when={fund.description}>
                        {(description) => (
                          <span class="text-text-muted text-ui-sm leading-ui-normal break-words whitespace-pre-line">
                            {description()}
                          </span>
                        )}
                      </Show>
                      {/* What a group gift is, said once on the row: money
                          towards one thing, which the couple buy themselves.
                          Never how near it is — that is theirs alone. */}
                      <Show when={fund.groupGift === true}>
                        <span class="text-text-muted text-ui-sm leading-ui-normal">
                          Guests give towards it together, and the couple buy it with what comes in.
                        </span>
                      </Show>
                    </span>
                  </label>
                )}
              </For>
            </div>
          </fieldset>
        </Show>

        {/* The presets are radio-shaped, not buttons: only one amount is being
            given, and a screen reader should hear a choice rather than four
            things to press. */}
        <fieldset class="mb-5 border-0 p-0">
          <legend class="sr-only">How much to give</legend>
          <div class="flex flex-wrap justify-center gap-2">
            <For each={GIFT_AMOUNT_PRESETS_MINOR}>
              {(minor) => (
                <label
                  class={[
                    "font-body text-ui-sm rounded-ui-control focus-within:outline-ui-focus transition-ui-colors cursor-pointer border px-4 py-2 duration-(--dur-fast) ease-(--ease-out) focus-within:outline-2 focus-within:outline-offset-2",
                    {
                      "border-gold text-gold-ink": preset() === minor,
                      "border-border text-text-muted": preset() !== minor,
                    },
                  ]}
                >
                  <input
                    type="radio"
                    name="gift-amount"
                    class="sr-only"
                    checked={preset() === minor}
                    onChange={() => setPreset(minor)}
                  />
                  {/* The tick is the chosen amount's sign that is not a colour. */}
                  <Show when={preset() === minor}>
                    <span data-gift-choice-mark aria-hidden="true" class="mr-1.5">
                      ✓
                    </span>
                  </Show>
                  {priceLabel(minor)}
                </label>
              )}
            </For>
            <label
              class={[
                "font-body text-ui-sm rounded-ui-control focus-within:outline-ui-focus transition-ui-colors cursor-pointer border px-4 py-2 duration-(--dur-fast) ease-(--ease-out) focus-within:outline-2 focus-within:outline-offset-2",
                {
                  "border-gold text-gold-ink": preset() === null,
                  "border-border text-text-muted": preset() !== null,
                },
              ]}
            >
              <input
                type="radio"
                name="gift-amount"
                class="sr-only"
                checked={preset() === null}
                onChange={() => setPreset(null)}
              />
              <Show when={preset() === null}>
                <span data-gift-choice-mark aria-hidden="true" class="mr-1.5">
                  ✓
                </span>
              </Show>
              Another amount
            </label>
          </div>
        </fieldset>

        {/* `Reveal`: "Another amount" grows its field open above the name
            and note rather than shoving them down in one frame; a set amount
            takes it away at once. */}
        <Reveal pace="slow" when={preset() === null}>
          <label class="font-body text-text-muted text-ui-sm mb-5 block">
            <span class="mb-1 block">Amount ({props.currency})</span>
            <Input
              fill="ink"
              size="touch"
              face="amount"
              class="mx-auto w-40"
              data-gift-money-amount
              type="text"
              inputmode="decimal"
              value={customText()}
              onInput={(event) => setCustomText(event.currentTarget.value)}
            />
          </label>
        </Reveal>

        <div class="mx-auto mb-5 flex max-w-104 flex-col gap-3 text-left">
          <label class="font-body text-text-muted text-ui-sm">
            <span class="mb-1 block">Your name (optional)</span>
            <Input
              fill="ink"
              size="touch"
              type="text"
              maxlength="120"
              value={displayName()}
              onInput={(event) => setDisplayName(event.currentTarget.value)}
            />
          </label>
          <label class="font-body text-text-muted text-ui-sm">
            <span class="mb-1 block">A note for them (optional)</span>
            <Textarea
              fill="ink"
              size="touch"
              rows="2"
              maxlength="400"
              value={message()}
              onInput={(event) => setMessage(event.currentTarget.value)}
            />
          </label>
        </div>

        <Button
          type="submit"
          variant="cta"
          size="lg"
          disabled={amountMinor() === null || busy() || props.preview === true}
        >
          {busy() ? "Taking you to pay…" : "Continue to payment"}
        </Button>

        {/* Said before they press, not after: where they are about to go, and
            who sees what they just typed. */}
        <p class="font-body text-text-muted text-ui-xs leading-ui-normal mt-3">
          You’ll pay on Stripe’s own page. Your name and note go to the couple — never to the other
          guests.
        </p>

        <output
          data-gift-money-status
          aria-live="polite"
          class="font-body text-text text-ui-sm leading-ui-normal mt-3 block min-h-5"
        >
          {status()}
        </output>

        <Show when={status() !== "" && props.inviteHref}>
          <Show when={status().includes("invite code")}>
            <a
              href={props.inviteHref}
              // A link standing alone is a pill, at the guest site's 44px
              // touch floor.
              class={`${buttonClass({ variant: "outline", size: "md" })} min-h-11`}
            >
              Open the invitation
            </a>
          </Show>
        </Show>
      </form>
    </section>
  );
}
