import Button from "@cire/ui/button";
import Card, { cardBoxClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import Loading from "@cire/ui/loading";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import { useAuth } from "@shared/rp-auth/solid";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { Chip, type ChipTone } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { Stat } from "@shared/ui/ui/stat";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, For, Match, Show, Switch } from "solid-js";

import { redirectToLogin } from "../lib/api";
import { lockedCurrency, openPortal, startCheckout } from "../lib/billing-checkout";
import {
  type BillingPlan,
  type BillingState,
  billingError,
  billingState,
} from "../lib/billing-store";
import { formatPrice } from "../lib/money";
import type { OrgBilling } from "../lib/org-billing";
import { haptic } from "../lib/touch-feedback";
import HollowWait from "./HollowWait";
import { PANE_HEADING } from "./PaneParts";

const CHIP = {
  free: { tone: "neutral", word: "free" },
  trial: { tone: "accent", word: "trial" },
  active: { tone: "success", word: "vendor pro" },
  cancelling: { tone: "pending", word: "ending" },
  past_due: { tone: "pending", word: "payment due" },
  needs_portal: { tone: "danger", word: "on hold" },
  lapsed: { tone: "neutral", word: "ended" },
  granted: { tone: "success", word: "vendor pro" },
} as const satisfies Record<BillingState["kind"], { tone: ChipTone; word: string }>;

const OFFERS_PLANS: ReadonlySet<BillingState["kind"]> = new Set(["free", "lapsed", "granted"]);

const NEEDS_ACTION: ReadonlySet<BillingState["kind"]> = new Set(["past_due", "needs_portal"]);

const SUBSCRIBED: ReadonlySet<BillingState["kind"]> = new Set(["trial", "active", "cancelling"]);

const DAY = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric" });

function Day(props: { date: number }) {
  return <time datetime={epochMillisecondsToIso(props.date)}>{DAY.format(props.date)}</time>;
}

const perInterval = (interval: string | null) =>
  interval === "month" ? "a month" : interval === "year" ? "a year" : null;

function taxWords(currency: string, taxBehavior: string | null): string {
  const tax = currency === "AUD" ? "GST" : "tax";
  if (taxBehavior === "inclusive") return `${tax} included`;
  return currency === "AUD" ? "+ GST" : "+ tax where applicable";
}

function offeredCurrencies(plans: readonly BillingPlan[]): string[] {
  const seen: string[] = [];
  for (const plan of plans) {
    if (!plan.available) continue;
    for (const price of plan.prices) {
      if (price.unitAmount !== null && !seen.includes(price.currency)) seen.push(price.currency);
    }
  }
  return seen;
}

interface PlanCard {
  plan: BillingPlan;
  price: string;
  hint: string;
}

function Standing(props: { state: BillingState; enforced: boolean }) {
  const line = (children: JSX.Element) => (
    <p class="text-text text-ui-base leading-ui-normal">{children}</p>
  );
  const aside = (children: JSX.Element) => (
    <p class="text-text-muted text-ui-sm leading-ui-snug">{children}</p>
  );
  const offer = () => (
    <>
      {props.enforced
        ? line(
            "Couples' enquiries reach you by email. With Vendor Pro they arrive as conversations here, where you reply and send quotes.",
          )
        : line(
            "With Vendor Pro, couples' enquiries arrive as conversations here, where you reply and send quotes.",
          )}
      {aside("Your listing stays in the directory whether or not you subscribe.")}
    </>
  );
  return (
    <div class="flex flex-col gap-1">
      <Switch>
        <Match when={props.state.kind === "free"}>{offer()}</Match>
        <Match when={props.state.kind === "lapsed"}>
          {line("Your Vendor Pro subscription has ended.")}
          {offer()}
        </Match>
        <Match when={props.state.kind === "trial" && props.state}>
          {(s) => (
            <>
              {line(
                <Show when={s().ends} fallback="Your Vendor Pro trial is running.">
                  {(ends) => (
                    <>
                      Your Vendor Pro trial runs until <Day date={ends()} />.
                    </>
                  )}
                </Show>,
              )}
              {aside(
                s().interval === "year" || s().interval === "month"
                  ? `${s().ends === null ? "After the trial" : "Then"} it renews ${s().interval === "year" ? "yearly" : "monthly"}. Cancel any time in Manage billing.`
                  : "Cancel any time in Manage billing.",
              )}
            </>
          )}
        </Match>
        <Match when={props.state.kind === "active" && props.state}>
          {(s) => (
            <>
              {line(
                <Show when={s().renews} fallback="Vendor Pro is on.">
                  {(renews) => (
                    <>
                      Vendor Pro renews on <Day date={renews()} />.
                    </>
                  )}
                </Show>,
              )}
              {aside(
                `${s().interval === "year" ? "Billed yearly. " : s().interval === "month" ? "Billed monthly. " : ""}Change the plan, payment details or invoices in Manage billing.`,
              )}
            </>
          )}
        </Match>
        <Match when={props.state.kind === "cancelling" && props.state}>
          {(s) => (
            <>
              {line(
                <Show when={s().ends} fallback="Vendor Pro won't renew.">
                  {(ends) => (
                    <>
                      Vendor Pro ends on <Day date={ends()} /> and won't renew.
                    </>
                  )}
                </Show>,
              )}
              {aside(
                s().ends === null
                  ? "To keep it, renew it in Manage billing."
                  : "To keep it, renew it in Manage billing before then.",
              )}
            </>
          )}
        </Match>
        <Match when={props.state.kind === "past_due" && props.state}>
          {(s) => (
            <Notice tone="warn">
              Your last payment didn't go through.{" "}
              <Show when={s().graceEnds} fallback="Update your payment details in Manage billing.">
                {(ends) => (
                  <>
                    Vendor Pro stays on until <Day date={ends()} />: update your payment details in
                    Manage billing to keep it.
                  </>
                )}
              </Show>
            </Notice>
          )}
        </Match>
        <Match when={props.state.kind === "needs_portal" && props.state}>
          {(s) => <Notice tone="danger">{onHoldWords(s().status)}</Notice>}
        </Match>
        <Match when={props.state.kind === "granted" && props.state}>
          {(s) => (
            <>
              {line(
                <Show when={s().until} fallback="Cire has given this organisation Vendor Pro.">
                  {(until) => (
                    <>
                      Cire has given this organisation Vendor Pro until <Day date={until()} />.
                    </>
                  )}
                </Show>,
              )}
              <Show when={s().until}>{aside("Subscribe to keep it after that.")}</Show>
            </>
          )}
        </Match>
      </Switch>
    </div>
  );
}

function onHoldWords(status: string): string {
  switch (status) {
    case "unpaid":
      return "Vendor Pro is off: a payment is overdue. Pay it in Manage billing to turn Vendor Pro back on.";
    case "paused":
      return "Vendor Pro is paused. Resume it in Manage billing.";
    case "incomplete":
      return "Your first payment hasn't gone through. Finish it in Manage billing.";
    case "past_due":
      return "Vendor Pro is off: your last payment didn't go through. Update your payment details in Manage billing.";
    default:
      return "Vendor Pro is off until the subscription is sorted out in Manage billing.";
  }
}

const PLAN_LIST = "auto-grid list-none p-0 [--auto-grid-min:13rem]";

function PlanTile(props: {
  name: string;
  price: string;
  hint: string;
  opening: boolean;
  disabled: boolean;
  onSubscribe: () => void;
}) {
  return (
    <li
      class={`${cardBoxClass({ fill: "none", nested: true })} flex flex-col items-start gap-4 p-4`}
    >
      <Stat value={props.price} label={props.name} hint={props.hint} />
      <Button
        variant="outline"
        disabled={props.disabled}
        aria-busy={props.opening ? "true" : undefined}
        onClick={() => props.onSubscribe()}
      >
        {props.opening ? "Opening Stripe…" : "Subscribe"}
        <span class="sr-only"> to {props.name}</span>
      </Button>
    </li>
  );
}

const SAMPLE_PLANS = [
  { name: "Vendor Pro, monthly", price: "A$49", hint: "a month + GST" },
  { name: "Vendor Pro, annual", price: "A$490", hint: "a year + GST" },
] as const;

function BillingOutline() {
  return (
    <div class="flex flex-col gap-3">
      <Standing state={{ kind: "free" }} enforced={false} />
      <div class="flex flex-col gap-3 pt-2">
        <Eyebrow as="h3" tone="muted">
          Plans
        </Eyebrow>
        <ul class={PLAN_LIST}>
          <For each={SAMPLE_PLANS}>
            {(plan) => (
              <PlanTile {...plan} opening={false} disabled={false} onSubscribe={() => {}} />
            )}
          </For>
        </ul>
      </div>
    </div>
  );
}

/**
 * An organisation's Cire Vendor Pro billing: the plan it is on, its trial or
 * renewal, the plans it can subscribe to, and the way into Stripe's portal.
 *
 * It draws the org view's shared read (`OrgBilling`) and sends only Checkout
 * and the portal itself. Plans are offered only while no subscription is held
 * — free, lapsed, or on a grant — because cire-api refuses a second Checkout
 * while one is; a held one, whatever its state, is managed in Stripe's
 * portal. A member who is not an admin sees the same screen with every button
 * off. In its own chunk: only the billing view draws it.
 */
export default function BillingPanel(props: {
  orgId: string;
  orgName: string;
  billing: OrgBilling;
}) {
  const { authFetch } = useAuth();
  const plansId = createUniqueId();

  const [pending, setPending] = createSignal<string | null>(null);
  const [actionError, setActionError] = createSignal<string | null>(null);
  const [chosenCurrency, setChosenCurrency] = createSignal<string | null>(null);

  const read = () => props.billing.read();
  const state = createMemo(() => {
    const value = read();
    return value ? billingState(value, epochMilliseconds()) : null;
  });
  const canManage = () => read()?.canManage === true;
  const busy = () => pending() !== null;

  const confirming = () => {
    const poll = props.billing.poll();
    return poll === "polling" || poll === "processing" || poll === "rate_limited";
  };

  const locked = () => {
    const value = read();
    return value ? lockedCurrency(value) : null;
  };
  const currencies = createMemo(() => offeredCurrencies(read()?.plans ?? []));
  const currency = createMemo(() => {
    const held = locked();
    if (held !== null) return held;
    const offered = currencies();
    const chosen = chosenCurrency();
    if (chosen !== null && offered.includes(chosen)) return chosen;
    const first = read()?.plans.find((plan) => plan.available)?.defaultCurrency;
    return first && offered.includes(first) ? first : (offered[0] ?? null);
  });

  const cards = createMemo((): PlanCard[] => {
    const code = currency();
    if (code === null) return [];
    return (read()?.plans ?? []).flatMap((plan) => {
      if (!plan.available) return [];
      const amount = plan.prices.find((price) => price.currency === code)?.unitAmount;
      if (amount === null || amount === undefined) return [];
      const per = perInterval(plan.interval);
      const tax = taxWords(code, plan.taxBehavior);
      return [{ plan, price: formatPrice(amount, code), hint: per ? `${per} ${tax}` : tax }];
    });
  });

  const offersPlans = () => {
    const s = state();
    return s !== null && OFFERS_PLANS.has(s.kind) && !confirming();
  };

  async function leave(what: string, go: () => Promise<void>) {
    if (busy() || !canManage()) return;
    setPending(what);
    setActionError(null);
    try {
      await go();
    } catch (err) {
      const problem = billingError(err);
      setPending(null);
      if (problem.kind === "auth") return redirectToLogin();
      haptic("reject");
      setActionError(problem.message);
    }
  }

  const subscribe = (plan: BillingPlan) => {
    const code = currency();
    if (code === null) return;
    void leave(plan.planId, () => startCheckout(authFetch, props.orgId, plan.planId, code));
  };

  const manage = () => void leave("portal", () => openPortal(authFetch, props.orgId));

  const manageVariant = () => {
    const s = state();
    if (s !== null && NEEDS_ACTION.has(s.kind)) return "primary" as const;
    return offersPlans() ? ("quiet" as const) : ("outline" as const);
  };

  return (
    <Card>
      <div class="flex items-start justify-between gap-4 max-[20rem]:flex-wrap">
        <h2 class={`${PANE_HEADING} max-[20rem]:basis-full max-[20rem]:wrap-anywhere`}>
          {props.orgName}
        </h2>
        <Show when={!confirming() && state()}>
          {(s) => <Chip tone={CHIP[s().kind].tone}>{CHIP[s().kind].word}</Chip>}
        </Show>
      </div>

      <Show when={!read()}>
        <Switch>
          <Match when={props.billing.loading()}>
            <HollowWait says="Loading billing…">
              <BillingOutline />
            </HollowWait>
          </Match>
          <Match when={props.billing.poll() === "polling"}>
            <Loading label="Confirming your subscription…" />
          </Match>
          <Match when={props.billing.problem()}>
            {(problem) => (
              <Show
                when={problem().kind !== "not_mounted"}
                fallback={<Notice tone="info">Billing isn't available here yet.</Notice>}
              >
                <Notice
                  tone={problem().kind === "rate_limited" ? "warn" : "danger"}
                  alert
                  action={
                    <NoticeAction onClick={() => props.billing.refresh()}>Try again</NoticeAction>
                  }
                >
                  {problem().message}
                </Notice>
              </Show>
            )}
          </Match>
        </Switch>
      </Show>

      <Show when={read() && state()}>
        {(s) => (
          <>
            <Show when={props.billing.returning() !== null}>
              {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- `<output>` means the result of a calculation and is form-associated; this is a region whose words change as Stripe answers. */}
              <div role="status">
                <Switch>
                  <Match when={props.billing.poll() === "polling"}>
                    <Loading label="Confirming your subscription…" />
                  </Match>
                  <Match when={props.billing.poll() === "processing"}>
                    <Notice tone="info">
                      Stripe is still confirming your subscription. It can take a minute to show
                      here.{" "}
                      {/* oxlint-disable-next-line house/no-control-in-live-region -- cire/vendor renders no Dialog or Modal, so no open dialog leaves this control pressable behind it */}
                      <NoticeAction onClick={() => props.billing.refresh()}>
                        Check again
                      </NoticeAction>
                    </Notice>
                  </Match>
                  <Match when={props.billing.poll() === "rate_limited"}>
                    <Notice tone="warn">
                      Too many billing requests. Try again in a minute.{" "}
                      {/* oxlint-disable-next-line house/no-control-in-live-region -- cire/vendor renders no Dialog or Modal, so no open dialog leaves this control pressable behind it */}
                      <NoticeAction onClick={() => props.billing.refresh()}>
                        Check again
                      </NoticeAction>
                    </Notice>
                  </Match>
                  <Match when={props.billing.poll() === "active" && SUBSCRIBED.has(s().kind)}>
                    <Notice tone="success">You're subscribed to Vendor Pro.</Notice>
                  </Match>
                  <Match when={props.billing.returning() === "cancelled"}>
                    <Notice tone="info" size="sm">
                      Checkout closed. Nothing was charged.
                    </Notice>
                  </Match>
                  <Match when={props.billing.returning() === "return"}>
                    <Notice tone="info" size="sm">
                      Changes made in Stripe can take a minute to show here.{" "}
                      {/* oxlint-disable-next-line house/no-control-in-live-region -- cire/vendor renders no Dialog or Modal, so no open dialog leaves this control pressable behind it */}
                      <NoticeAction onClick={() => props.billing.refresh()}>Refresh</NoticeAction>
                    </Notice>
                  </Match>
                </Switch>
              </div>
            </Show>

            <Show when={!confirming()}>
              <Standing state={s()} enforced={read()!.enforced} />
            </Show>

            <Show when={props.billing.problem()}>
              {(problem) => (
                <Notice tone="danger" alert size="sm">
                  {problem().message}
                </Notice>
              )}
            </Show>

            <Show when={offersPlans()}>
              <div class="flex flex-col gap-3 pt-2">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <Eyebrow as="h3" tone="muted" id={plansId}>
                    Plans
                  </Eyebrow>
                  <Show when={locked() === null && currencies().length > 1 && currency()}>
                    {(code) => (
                      <SegmentedTabs
                        items={currencies().map((value) => ({ value, label: value }))}
                        value={code()}
                        onChange={setChosenCurrency}
                        label="Currency"
                        semantics="radio"
                      />
                    )}
                  </Show>
                </div>
                <Show when={locked()}>
                  {(code) => (
                    <p class="text-text-muted text-ui-sm leading-ui-snug">
                      Prices are in {code()}: one billing account holds one currency.
                    </p>
                  )}
                </Show>
                <Show
                  when={cards().length > 0}
                  fallback={
                    <EmptyState
                      title="No plans on offer"
                      description={
                        currency() ? `None is on offer in ${currency()} right now.` : undefined
                      }
                    />
                  }
                >
                  <ul aria-labelledby={plansId} class={PLAN_LIST}>
                    <For each={cards()} keyed={false}>
                      {(card) => (
                        <PlanTile
                          name={card().plan.name}
                          price={card().price}
                          hint={card().hint}
                          opening={pending() === card().plan.planId}
                          disabled={busy() || !canManage()}
                          onSubscribe={() => subscribe(card().plan)}
                        />
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
            </Show>

            <Show when={actionError()}>
              {(message) => (
                <Notice tone="danger" alert size="sm">
                  {message()}
                </Notice>
              )}
            </Show>

            <Show when={read()!.status.subscriptions.length > 0}>
              <Button
                variant={manageVariant()}
                class="self-start"
                disabled={busy() || !canManage()}
                aria-busy={pending() === "portal" ? "true" : undefined}
                onClick={manage}
              >
                {pending() === "portal" ? "Opening Stripe…" : "Manage billing"}
              </Button>
            </Show>

            <Show when={!canManage()}>
              <p class="text-text-muted text-ui-sm leading-ui-snug">
                An organisation admin manages billing.
              </p>
            </Show>
          </>
        )}
      </Show>
    </Card>
  );
}
