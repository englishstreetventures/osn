import { proseLinkClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Loading from "@cire/ui/loading";
import { type Plan, PLANS } from "@cire/ui/plans";
import { LEGAL_ENTITY } from "@shared/legal";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, createSignal, For, Match, Show, Switch, untrack } from "solid-js";

import { BLOCK_CHOSEN, BLOCK_REST } from "../../lib/chosen-block";
import { formatMinor } from "../../lib/money";
import { type PaidTier, type Tier, TIER_LABEL } from "../../lib/tiers";
import UnlockCodeDialog from "../UnlockCodeDialog";
import { createSave, Foot, GoOn, PAGE_CLASS, Question, type SetupPageProps } from "./page-parts";
import type { PlanState } from "./setup-session";

const planOf = (tier: Tier): Plan => PLANS.find((plan) => plan.id === tier)!;
const count = (n: number): string => n.toLocaleString("en-AU");
const LARGEST = PLANS.at(-1)!;

const HOW = {
  payment: "Your payment went through. ",
  code: "Your code was accepted. ",
} as const;

/** Page 6: the plans, and how a payment or a code for one ended. Each state is
 *  a question of its own, so each takes focus as it shows. */
export default function PlanPage(props: SetupPageProps) {
  const plan = createMemo(() => props.session.plan());
  const as = <K extends PlanState["kind"]>(kind: K) => {
    const now = plan();
    return now.kind === kind ? (now as Extract<PlanState, { kind: K }>) : undefined;
  };
  return (
    <Switch>
      <Match when={as("checking")}>
        <div class={PAGE_CLASS}>
          <Question heading="Confirming your payment" />
          <Loading label="Checking with Stripe…" />
        </div>
      </Match>
      <Match when={as("pending")}>
        <Done session={props.session} heading="Your payment is still being confirmed">
          <p>
            This can take a few minutes, and you do not need to wait here. Your wedding moves to the
            plan you chose once the payment is confirmed.
          </p>
        </Done>
      </Match>
      <Match when={as("held")}>
        {(held) => (
          <Done
            session={props.session}
            heading={`Your wedding is on ${TIER_LABEL[held().tier]}`}
            holds={planOf(held().tier).inclusions}
          >
            <p>
              {held().by === null ? "" : HOW[held().by!]}
              You can invite up to {count(planOf(held().tier).guestCap)} guests, and these are ready
              for you:
            </p>
          </Done>
        )}
      </Match>
      <Match when={as("cards")}>
        {(cards) => <Cards session={props.session} note={cards().note} />}
      </Match>
    </Switch>
  );
}

function Done(
  props: SetupPageProps & {
    heading: string;
    holds?: readonly string[];
    children: Parameters<typeof Question>[0]["children"];
  },
) {
  const save = createSave();
  return (
    <form
      class={PAGE_CLASS}
      novalidate
      onSubmit={(event) => {
        event.preventDefault();
        void save.run("go", () => props.session.goOn());
      }}
    >
      <Question heading={props.heading}>{props.children}</Question>
      <Show when={props.holds}>
        {(holds) => (
          <ul class="border-border font-body text-text text-ui-base leading-ui-snug flex flex-col gap-2 border-t pt-5">
            <For each={holds()}>{(line) => <li>{line}</li>}</For>
          </ul>
        )}
      </Show>
      <Foot error={save.error()}>
        <GoOn busy={save.busy() !== null} label="Open your dashboard" />
      </Foot>
    </form>
  );
}

function Note(props: { note: Extract<PlanState, { kind: "cards" }>["note"] }) {
  const contact = LEGAL_ENTITY.supportEmail;
  return (
    <Switch>
      <Match when={props.note === "cancelled" || props.note === "failed"}>
        <Notice tone="info" size="sm" alert>
          The payment was not completed, and nothing was charged.
        </Notice>
      </Match>
      <Match when={props.note === "refunding"}>
        <Notice
          tone="danger"
          size="sm"
          alert
          action={
            <span>
              Questions? Write to us at{" "}
              <a href={`mailto:${contact}`} class={proseLinkClass()}>
                {contact}
              </a>
              .
            </span>
          }
        >
          Your payment could not upgrade this wedding, so we are refunding it in full.
        </Notice>
      </Match>
      <Match when={props.note === "unconfirmed"}>
        <Notice tone="info" size="sm" alert>
          Your previous payment is still not confirmed. You do not need to wait here: your wedding
          moves to the plan you chose once it is.
        </Notice>
      </Match>
      <Match when={props.note === "refunded"}>
        <Notice tone="info" size="sm" alert>
          That purchase was refunded, so it no longer applies to this wedding.
        </Notice>
      </Match>
    </Switch>
  );
}

function Cards(props: SetupPageProps & { note: Extract<PlanState, { kind: "cards" }>["note"] }) {
  const session = untrack(() => props.session);
  const save = createSave();
  const [picked, setPicked] = createSignal<Tier>("ivory");
  const [away, setAway] = createSignal(false);
  const catalogue = session.catalogue;
  const priceOf = (tier: Tier): string | null => {
    if (tier === "ivory") return "Free";
    const plans = catalogue();
    if (typeof plans === "string") return null;
    const entry = plans.upgrades.find((one) => one.tier === tier);
    return entry ? formatMinor(entry.amountMinor, entry.currency) : null;
  };
  const offered = () => PLANS.filter((plan) => priceOf(plan.id) !== null);
  const guests = () => session.profile()?.guestCountEstimate ?? 0;
  const keptBudget = () => {
    const profile = session.profile();
    return picked() === "ivory" && profile && profile.budgetTotalMinor !== null
      ? formatMinor(profile.budgetTotalMinor, profile.currency, { wholeUnits: true })
      : null;
  };

  const buy = async (tier: PaidTier) => {
    const answer = await session.checkout(tier);
    setAway(answer.away);
    return answer.message === null ? null : { message: answer.message };
  };

  return (
    <div class={PAGE_CLASS}>
      <form
        class={PAGE_CLASS}
        novalidate
        onSubmit={(event) => {
          event.preventDefault();
          if (away()) return;
          const tier = picked();
          void save.run("go", () => (tier === "ivory" ? session.goOn() : buy(tier)));
        }}
      >
        <Question heading="Which plan suits you?">
          <p>
            You pay once for the wedding. You can start with Ivory and upgrade later from your
            dashboard.
          </p>
        </Question>
        <Note note={props.note} />
        <fieldset class="flex flex-col gap-4">
          <legend class="sr-only">Plan</legend>
          <For each={offered()}>
            {(plan) => (
              <div
                class={`${cardClass({ padding: "sm", fill: "wash" })} gap-2 transition-[color,background-color,border-color,box-shadow] ${
                  picked() === plan.id ? BLOCK_CHOSEN : BLOCK_REST
                }`}
              >
                <label class="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="radio"
                    name="plan"
                    value={plan.id}
                    checked={picked() === plan.id}
                    aria-describedby={`plan-${plan.id}-holds`}
                    onChange={() => setPicked(plan.id)}
                  />
                  <span class="flex flex-wrap items-center gap-x-2.5">
                    <span class="font-display text-text text-ui-lg font-light">{plan.name}</span>{" "}
                    <span class="font-body text-text text-ui-base tabular-nums">
                      {priceOf(plan.id)}
                      {plan.id === "ivory" ? "" : " paid once"}
                    </span>
                  </span>
                </label>
                <div id={`plan-${plan.id}-holds`} class="flex flex-col gap-2">
                  <p class="font-body text-text text-ui-base">
                    Up to {count(plan.guestCap)} guests
                  </p>
                  <Show when={guests() > plan.guestCap}>
                    <Notice size="inline" tone="warn">
                      You expect {count(guests())} guests. {plan.name} holds {count(plan.guestCap)}.
                    </Notice>
                  </Show>
                  <p class="font-body text-text-muted text-ui-sm leading-ui-snug">
                    {plan.inclusions.join(". ")}.
                  </p>
                </div>
              </div>
            )}
          </For>
        </fieldset>
        <Show when={catalogue() === "reading"}>
          <Loading label="Loading plans…" />
        </Show>
        <Show when={catalogue() === "failed"}>
          <p class="font-body text-text-muted text-ui-sm leading-ui-snug">
            Could not read the prices. Your dashboard offers the other plans.
          </p>
        </Show>
        <Show when={guests() > LARGEST.guestCap}>
          <p class="font-body text-text-muted text-ui-sm leading-ui-snug">
            The largest plan holds {count(LARGEST.guestCap)} guests. For more, write to us at{" "}
            <a href={`mailto:${LEGAL_ENTITY.supportEmail}`} class={proseLinkClass()}>
              {LEGAL_ENTITY.supportEmail}
            </a>
            .
          </p>
        </Show>
        <Show when={keptBudget()}>
          {(budget) => (
            <p class="font-body text-text-muted text-ui-sm leading-ui-snug">
              We’ll keep your budget of {budget()}. The Budget page comes with Gold.
            </p>
          )}
        </Show>
        <Foot
          error={save.error()}
          note={
            <Show when={picked() !== "ivory"}>
              <p class="font-body text-text-muted text-ui-sm leading-ui-snug">
                Payment is handled by Stripe. You will come back here once it is done.
              </p>
            </Show>
          }
        >
          <GoOn
            busy={save.busy() !== null || away()}
            label={picked() === "ivory" ? "Start with Ivory for free" : "Continue to payment"}
            busyLabel={picked() === "ivory" ? undefined : "Opening checkout…"}
          />
        </Foot>
      </form>
      <Show when={session.wedding()}>
        {(wedding) => <UnlockCodeDialog weddingId={wedding().id} onRedeemed={session.redeemed} />}
      </Show>
    </div>
  );
}
