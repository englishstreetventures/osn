import Button from "@cire/ui/button";
import { type Plan, PLANS } from "@cire/ui/plans";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, createUniqueId, For, Show } from "solid-js";

import { peopleCountLabel } from "../lib/people-limit";
import { grouped, overLimitMessage, type PlanLimits, type PlanUse } from "../lib/plan-use";
import { isPaidTier, type PaidTier, type Tier, TIER_LABEL, tierAtLeast } from "../lib/tiers";
import { Gem } from "./icons";
import { hintClass } from "./MonthField";
import UnlockCodeDialog from "./UnlockCodeDialog";
import UpgradeDialog from "./UpgradeDialog";

type PaidPlan = Plan & { readonly id: PaidTier };

const PAID_PLANS = PLANS.filter((plan): plan is PaidPlan => isPaidTier(plan.id));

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
 * dialogs', which hold the prices.
 */
export default function WeddingPlan(props: WeddingPlanProps) {
  const headingId = createUniqueId();
  const [chosen, setChosen] = createSignal<PaidPlan>(PAID_PLANS[0]!);
  const [offered, setOffered] = createSignal(false);
  const above = () => PAID_PLANS.filter((plan) => !tierAtLeast(props.tier, plan.id));

  return (
    <section
      aria-labelledby={headingId}
      class="border-border @container/plan flex flex-col gap-5 border-t pt-5"
    >
      <div class="flex flex-col gap-2">
        <h3 id={headingId} class="font-display text-text text-ui-md leading-ui-tight font-light">
          Plan
        </h3>
        <p class="font-body text-text text-ui-base leading-ui-snug flex items-center gap-2">
          <Gem class="text-text-muted size-4 shrink-0" />
          This wedding is on {TIER_LABEL[props.tier]}.
        </p>
        <Show when={props.use}>
          {(use) => <Used use={use()} limits={use().limits[props.tier]} />}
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
                  <h4 class="font-display text-text text-ui-md leading-ui-tight font-light">
                    {plan.name}
                  </h4>
                  <Show when={props.use}>
                    {(use) => (
                      <p class="font-body text-text text-ui-sm leading-ui-snug tabular-nums">
                        Up to {grouped(use().limits[plan.id].guests)} guests and{" "}
                        {use().limits[plan.id].people} people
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
            onRedeemed={(tier) => props.onTierRaised?.(tier)}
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

function Used(props: { use: PlanUse; limits: PlanLimits }) {
  const over = () =>
    [
      overLimitMessage("guests", props.use.guests, props.limits.guests),
      overLimitMessage("people", props.use.people, props.limits.people),
    ].filter((message) => message !== null);
  return (
    <>
      <div class="font-body text-text text-ui-sm leading-ui-snug tabular-nums">
        <p>
          {grouped(props.use.guests)} of {grouped(props.limits.guests)} guests
        </p>
        <p>{peopleCountLabel({ used: props.use.people, limit: props.limits.people })}</p>
      </div>
      <p class={hintClass}>The first two owners don&apos;t count as people.</p>
      <For each={over()}>
        {(message) => (
          <Notice size="inline" tone="warn">
            {message}
          </Notice>
        )}
      </For>
    </>
  );
}
