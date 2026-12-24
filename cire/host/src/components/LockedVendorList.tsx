import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import { createSignal, onCleanup, Show } from "solid-js";

import { VENDOR_LIST_LOCK } from "../lib/module-nav";
import { TIER_LABEL } from "../lib/tiers";
import { LockBlurb, LockHeading } from "./LockWords";
import UpgradeDialog from "./UpgradeDialog";

/**
 * What "My vendors" shows on a plan without the list: the rail's locked card,
 * standing in the page. An owner can buy the plan from it; a co-host reads what
 * the plan adds. When the plan rises while focus is on the card, focus goes to
 * the panel that now holds the list.
 */
export default function LockedVendorList(props: { weddingId: string; canManage: boolean }) {
  const [offered, setOffered] = createSignal(false);
  const tier = TIER_LABEL[VENDOR_LIST_LOCK.tier];
  let card: HTMLDivElement | undefined;
  onCleanup(() => {
    if (card?.contains(document.activeElement))
      card.closest<HTMLElement>('[role="tabpanel"]')?.focus({ preventScroll: true });
  });

  return (
    <div ref={card} class={`${cardClass({ padding: "md" })} max-w-md items-start gap-2`}>
      <Eyebrow>Included with {tier}</Eyebrow>
      <LockHeading>{VENDOR_LIST_LOCK.title}</LockHeading>
      <LockBlurb>{VENDOR_LIST_LOCK.blurb}</LockBlurb>
      <Show when={props.canManage}>
        <Button
          variant="quiet"
          size="sm"
          type="button"
          class="mt-1"
          onClick={() => setOffered(true)}
        >
          Upgrade to {tier}
        </Button>
        <UpgradeDialog
          open={offered()}
          weddingId={props.weddingId}
          tier={VENDOR_LIST_LOCK.tier}
          module="vendors"
          title={tier}
          blurb={VENDOR_LIST_LOCK.blurb}
          onClose={() => setOffered(false)}
        />
      </Show>
    </div>
  );
}
