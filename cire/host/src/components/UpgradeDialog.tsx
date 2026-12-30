import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Modal } from "@shared/ui/ui/modal";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { createEffect, createSignal, Match, Show, Switch } from "solid-js";

import { navigateTo, redirectToLogin } from "../lib/api";
import type { Module } from "../lib/dashboard-route";
import { formatMinor } from "../lib/money";
import { type PaidTier, TIER_LABEL, tierAtLeast } from "../lib/tiers";
import { haptic } from "../lib/touch-feedback";
import {
  type CatalogueEntry,
  fetchCatalogue,
  startUpgrade,
  UpgradeApiError,
} from "../lib/upgrade-api";
import { catalogueAccessor, setCatalogue } from "../lib/upgrade-store";
import HollowWait from "./HollowWait";

/**
 * Buying the tier that opens a locked module.
 *
 * NOTHING HERE UNLOCKS ANYTHING. Pressing the button asks the API for a Stripe
 * page and sends the organiser to it; only the API's settle of what the
 * billing Worker reports raises the wedding's tier. The portal finds out when
 * it comes back and polls.
 *
 * An empty catalogue is not an error. A deployment that sells no tier — no
 * billing Worker, or upgrades switched off — lists nothing or has no upgrade
 * routes at all, and the honest thing to show there is "not available" rather
 * than a button that 404s. The same goes for a tier the catalogue does not
 * offer this wedding, whose product the billing Worker does not sell now.
 *
 * A `Modal` — the platform `<dialog>` — so focus moves in when it opens, Tab
 * stays inside, Escape and a backdrop click close it, and the page behind is
 * inert. Focus opens on Cancel: a held Enter that opened this dialog must not
 * carry on into a checkout. The page behind being inert is also why a failed
 * checkout is said inside the dialog rather than in a toast, which would be
 * painted over it and announced by nothing.
 */
interface UpgradeDialogProps {
  open: boolean;
  weddingId: string;
  /** The tier this dialog sells. From a locked row's card, the lowest one that
   *  includes that module; from the rail footer's Upgrade, the plan above the
   *  wedding's. */
  tier: PaidTier;
  /** The module to come back to: the locked row's, or the one open when the
   *  footer's Upgrade was pressed. Stripe sends the organiser back to it. */
  module: Module;
  /** Fallback copy, shown until the catalogue lands: the locked row's, or for
   *  the footer the modules the tier opens. */
  title: string;
  blurb: string;
  onClose: () => void;
}

export default function UpgradeDialog(props: UpgradeDialogProps) {
  const { authFetch } = useAuth();
  const [loading, setLoading] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  let reading = false;
  const [submitting, setSubmitting] = createSignal(false);
  const [checkoutFailed, setCheckoutFailed] = createSignal(false);
  const catalogue = () => catalogueAccessor(props.weddingId)();

  const entry = (): CatalogueEntry | null =>
    catalogue()?.upgrades.find((e) => e.tier === props.tier) ?? null;

  const held = (): boolean => {
    const current = catalogue()?.tier;
    return current != null && tierAtLeast(current, props.tier);
  };

  const eyebrow = (): string => {
    const from = entry()?.fromTier;
    return from && from !== "ivory" ? `Upgrade from ${TIER_LABEL[from]}` : "Upgrade";
  };

  createEffect(
    () => props.open,
    (open) => {
      if (!open) return;
      setFailed(false);
      setCheckoutFailed(false);
    },
  );

  const readPrice = () => {
    if (reading) return;
    reading = true;
    setLoading(true);
    setFailed(false);
    void fetchCatalogue(authFetch, props.weddingId)
      .then((found) => setCatalogue(props.weddingId, found))
      .catch((err: unknown) => {
        if (err instanceof UpgradeApiError && err.status === 401) {
          redirectToLogin();
          return;
        }
        setFailed(true);
      })
      .finally(() => {
        reading = false;
        setLoading(false);
      });
  };

  createEffect(
    () => props.open && catalogue() === null,
    (wanted) => {
      if (wanted) readPrice();
    },
  );

  let cancelEl!: HTMLButtonElement;
  const readAgain = () => {
    cancelEl.focus();
    readPrice();
  };

  const dismiss = () => {
    if (!props.open) return;
    haptic("dismiss");
    props.onClose();
  };

  const handleBuy = async () => {
    if (submitting()) return;
    setSubmitting(true);
    setCheckoutFailed(false);
    try {
      const { url } = await startUpgrade(authFetch, props.weddingId, props.tier, props.module);
      haptic("commit");
      navigateTo(url);
    } catch (err) {
      haptic("reject");
      if (err instanceof UpgradeApiError && err.status === 401) {
        redirectToLogin();
      } else if (err instanceof UpgradeApiError && err.code === "processing") {
        props.onClose();
        toast.info("Your previous payment is still being confirmed. This can take a moment.");
      } else if (err instanceof UpgradeApiError && err.code === "already_held") {
        props.onClose();
        toast.success(`This wedding is already on ${TIER_LABEL[props.tier]}. Refresh to see it.`);
      } else {
        setCheckoutFailed(true);
      }
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={props.open}
      onClose={dismiss}
      label={`Upgrade: ${entry()?.title ?? props.title}`}
      class="w-full max-w-md"
    >
      <div class="flex flex-col gap-4">
        <header class="flex flex-col gap-1">
          <Eyebrow>{eyebrow()}</Eyebrow>
          <h3 class="font-display text-text text-ui-lg font-light">
            {entry()?.title ?? props.title}
          </h3>
          <p class="text-text-muted text-ui-sm leading-ui-snug">{entry()?.blurb ?? props.blurb}</p>
        </header>

        <Switch>
          <Match when={loading()}>
            <HollowWait says="Checking the price…">
              <Price amountMinor={4900} currency="aud" />
            </HollowWait>
          </Match>
          <Match when={failed()}>
            <Notice
              size="inline"
              tone="danger"
              alert
              action={<NoticeAction onClick={readAgain}>Try again</NoticeAction>}
            >
              Could not load the price just now.
            </Notice>
          </Match>
          <Match when={held()}>
            <p class="text-text-muted text-ui-sm">
              This wedding is already on {TIER_LABEL[props.tier]}. Refresh to open it.
            </p>
          </Match>
          <Match when={entry()}>
            {(priced) => <Price amountMinor={priced().amountMinor} currency={priced().currency} />}
          </Match>
          <Match when={catalogue() !== null}>
            <p class="text-text-muted text-ui-sm">Upgrades are not available on this site yet.</p>
          </Match>
        </Switch>

        <Show when={checkoutFailed()}>
          <Notice size="inline" tone="danger" alert>
            Could not start checkout. Please try again.
          </Notice>
        </Show>

        <Show when={entry() !== null && !held()}>
          <p class="text-text text-ui-sm">One payment for this wedding. No subscription.</p>
        </Show>

        <div class="flex items-center gap-3 max-[20rem]:flex-wrap">
          <Button
            variant="primary"
            type="button"
            disabled={submitting() || entry() === null || held()}
            onClick={() => void handleBuy()}
          >
            {submitting() ? "Opening checkout…" : "Continue to payment"}
          </Button>
          <Button
            ref={(el: HTMLButtonElement) => (cancelEl = el)}
            variant="subtle"
            type="button"
            autofocus
            onClick={dismiss}
          >
            Cancel
          </Button>
        </div>

        <p class="text-text-muted text-ui-xs leading-ui-snug">
          Payment is handled by Stripe. You will come back here once it is done.
        </p>
      </div>
    </Modal>
  );
}

function Price(props: { amountMinor: number; currency: string }) {
  return (
    <p class="font-body text-text text-ui-xl font-light tabular-nums">
      {formatMinor(props.amountMinor, props.currency)}{" "}
      <span class="text-text-muted text-ui-sm ml-1 font-normal">paid once</span>
    </p>
  );
}
