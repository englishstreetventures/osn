import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { type Plan, PLANS } from "@cire/ui/plans";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createSignal, createUniqueId, For, Show } from "solid-js";

import { hintClass } from "../lib/form-field";
import { grouped } from "../lib/grouped";
import { peopleCountLabel } from "../lib/people-limit";
import { overLimitMessage, type PlanLimits, type PlanUse } from "../lib/plan-use";
import { isPaidTier, type PaidTier, type Tier, TIER_LABEL, tierAtLeast } from "../lib/tiers";
import { sideHeadingClass } from "./Bench";
import { PlanFullHelp } from "./HelpWithPage";
import { Gem } from "./icons";
import UnlockCodeDialog from "./UnlockCodeDialog";
import UpgradeDialog from "./UpgradeDialog";

type PaidPlan = Plan & { readonly id: PaidTier };

const PAID_PLANS = PLANS.filter((plan): plan is PaidPlan => isPaidTier(plan.id));
const plansAbove = (tier: Tier) => PAID_PLANS.filter((plan) => !tierAtLeast(tier, plan.id));

interface WeddingPlanProps {
  weddingId: string;
  /** The tier the portal locks by. */
  tier: Tier;
  /** What the wedding holds and every plan's limits, or `null` when the API did
   *  not say: the plan then stands without a number. */
  use: PlanUse | null;
  /** Only an owner is offered a higher plan, or a code for one. */
  canManage: boolean;
  onTierRaised?: (tier: PaidTier) => void;
}

/**
 * The wedding's plan in Settings: its name, what is used of its limits, and,
 * for an owner, the plans above it. It makes no request of its own but the
 * dialogs', which hold the prices. A code that takes the wedding to the top
 * plan takes away the button it was opened from, so the heading takes the focus.
 */
export default function WeddingPlan(props: WeddingPlanProps) {
  const headingId = createUniqueId();
  const [chosen, setChosen] = createSignal<PaidPlan>(PAID_PLANS[0]!);
  const [offered, setOffered] = createSignal(false);
  const above = () => plansAbove(props.tier);

  let headingEl!: HTMLHeadingElement;
  let isTopByCode = false;
  createEffect(
    () => above().length > 0,
    (isOffering) => {
      if (isOffering || !isTopByCode) return;
      isTopByCode = false;
      headingEl.focus();
    },
  );

  return (
    <section aria-labelledby={headingId} class={`${cardClass()} @container/plan gap-5`}>
      <div class="flex flex-col gap-2">
        <h3
          ref={(el) => (headingEl = el)}
          id={headingId}
          tabindex="-1"
          class={`${sideHeadingClass} rounded-ui-sm mb-1 self-start`}
        >
          Plan
        </h3>
        <p class="font-body text-text text-ui-base leading-ui-snug flex items-start gap-2">
          <span class="flex h-lh shrink-0 items-center">
            <Gem class="text-text-muted size-4" />
          </span>
          This wedding is on {TIER_LABEL[props.tier]}.
        </p>
        <Show when={props.use}>
          {(use) => <PlanCounts use={use()} limits={use().limits[props.tier]} />}
        </Show>
      </div>

      <Show when={above().length > 0}>
        <Show
          when={props.canManage}
          fallback={<p class={hintClass}>An owner can upgrade this wedding.</p>}
        >
          <div class="grid gap-x-6 gap-y-5 @md/plan:auto-cols-fr @md/plan:grid-flow-col">
            <For each={above()}>
              {(plan) => (
                <div class="flex min-w-0 flex-col gap-2">
                  <h4 class="font-body text-text text-ui-base leading-ui-snug font-medium">
                    {plan.name}
                  </h4>
                  <Show when={props.use}>
                    {(use) => (
                      <p class="font-body text-text text-ui-sm leading-ui-snug">
                        Up to {grouped(use().limits[plan.id].guests)} guests and{" "}
                        {grouped(use().limits[plan.id].people)} people
                      </p>
                    )}
                  </Show>
                  <ul class={`${hintClass} flex list-disc flex-col gap-1 pl-5`}>
                    <For each={plan.inclusions}>{(line) => <li>{line}</li>}</For>
                  </ul>
                  <div class="mt-auto pt-1">
                    <Button
                      variant="quiet"
                      size="sm"
                      type="button"
                      onClick={() => {
                        setChosen(plan);
                        setOffered(true);
                      }}
                    >
                      Upgrade to {plan.name}
                    </Button>
                  </div>
                </div>
              )}
            </For>
          </div>
          <UnlockCodeDialog
            weddingId={props.weddingId}
            onRedeemed={(tier) => {
              isTopByCode = plansAbove(tier).length === 0;
              props.onTierRaised?.(tier);
            }}
          />
          <UpgradeDialog
            open={offered()}
            weddingId={props.weddingId}
            tier={chosen().id}
            module="settings"
            title={chosen().name}
            blurb={chosen().description}
            onClose={() => setOffered(false)}
          />
        </Show>
      </Show>
    </section>
  );
}

function PlanCounts(props: { use: PlanUse; limits: PlanLimits }) {
  const over = () =>
    [
      overLimitMessage("guests", props.use.guests, props.limits.guests),
      overLimitMessage("people", props.use.people, props.limits.people),
    ].filter((message) => message !== null);
  return (
    <>
      <div class="font-body text-text text-ui-sm leading-ui-snug">
        <p>
          {grouped(props.use.guests)} of {grouped(props.limits.guests)} guests
        </p>
        <p>{peopleCountLabel({ used: props.use.people, limit: props.limits.people })}</p>
      </div>
      <p class={hintClass}>The first two owners don&apos;t count as people.</p>
      <For each={over()}>
        {(message, index) => (
          <Notice
            size="inline"
            tone="warn"
            class="max-w-prose"
            action={
              <Show when={index() === over().length - 1}>
                <PlanFullHelp look="line" />
              </Show>
            }
          >
            {message}
          </Notice>
        )}
      </For>
    </>
  );
}
