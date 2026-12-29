import Button from "@cire/ui/button";
import Card from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import { createSignal, Show } from "solid-js";

import { VENDOR_LIST_LOCK } from "../lib/module-nav";
import { TIER_LABEL } from "../lib/tiers";
import { LockBlurb, LockHeading } from "./LockWords";
import UpgradeDialog from "./UpgradeDialog";

/**
 * What "My vendors" shows on a plan without the list: the rail's locked card,
 * standing in the page. An owner can buy the plan from it; a co-host reads what
 * the plan adds.
 */
export default function LockedVendorList(props: { weddingId: string; canManage: boolean }) {
  const [offered, setOffered] = createSignal(false);
  const tier = TIER_LABEL[VENDOR_LIST_LOCK.tier];

  return (
    <Card class="max-w-md items-start gap-2">
      <Eyebrow>Included with {tier}</Eyebrow>
      <LockHeading>{VENDOR_LIST_LOCK.title}</LockHeading>
      <LockBlurb>{VENDOR_LIST_LOCK.blurb}</LockBlurb>
      <Show
        when={props.canManage}
        fallback={<LockBlurb>An owner can upgrade this wedding.</LockBlurb>}
      >
        <Button
          variant="primary"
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
    </Card>
  );
}
