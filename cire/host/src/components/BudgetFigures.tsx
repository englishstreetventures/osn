import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import LateIn from "@cire/ui/late-in";
import Skeleton from "@cire/ui/skeleton";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, flush, For, Show, untrack } from "solid-js";

import type { BudgetFigures as Figures } from "../lib/budget-figures";
import { formatMinor, moneyField, readMoney } from "../lib/money";
import { createRefusals } from "../lib/refusals";

const PARTS = [
  { key: "paid", label: "Paid", note: "gone from your account", look: "split-paid" },
  { key: "agreed", label: "Agreed", note: "still to pay", look: "split-agreed" },
  { key: "estimated", label: "Estimated", note: "not agreed yet", look: "split-estimated" },
] as const;

/**
 * The top of the Budget: what is left of the total, and what has gone, what is
 * agreed and what is still a guess, as three figures and as a bar of the total.
 */
export default function BudgetFigures(props: {
  figures: Figures;
  total: number | null;
  currency: string;
  /** Who is booked is not known yet, so neither is what is agreed. */
  waiting: boolean;
  /** The vendors could not be read, and a quote depends on one. */
  vendorsUnread: boolean;
  canManage?: boolean;
  /** Answers why the total was refused, or `null`. */
  onSaveTotal: (minor: number | null) => Promise<string | null>;
}) {
  const money = (minor: number) => formatMinor(minor, props.currency, { wholeUnits: "exact" });
  const [editing, setEditing] = createSignal(false);
  const refusals = createRefusals<"total">();
  let opener: HTMLButtonElement | undefined;
  let totalField!: HTMLInputElement;

  const left = () => props.figures.left ?? 0;
  const span = () => Math.max(props.total ?? 0, props.figures.cost, 1);
  const endOf = (part: (typeof PARTS)[number]["key"]) => {
    const { paid, agreed, estimated } = props.figures;
    const ends = { paid, agreed: paid + agreed, estimated: paid + agreed + estimated };
    return ends[part] / span();
  };

  const openedAt = () =>
    untrack(() => (props.total === null ? "" : moneyField(props.total, props.currency)));
  const close = () => {
    setEditing(false);
    refusals.say("total", null);
    flush();
    opener?.focus();
  };
  const save = async (e: Event) => {
    e.preventDefault();
    const typed = readMoney(totalField, props.currency);
    if (!typed.ok) return refusals.say("total", typed.refused);
    close();
    refusals.say("total", await props.onSaveTotal(typed.minor));
  };

  return (
    <section
      aria-label="Budget so far"
      class={`${cardClass({ padding: "md" })} gap-3 @lg/panel:gap-4`}
    >
      <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <p class="text-text text-ui-base @lg/panel:text-ui-md">
          <Show when={props.total !== null} fallback="No total set">
            <Show
              when={left() >= 0}
              fallback={
                <span class="text-error font-medium">
                  <span data-testid="budget-left">{money(-left())}</span> over your{" "}
                  {money(props.total ?? 0)}
                </span>
              }
            >
              <span class="font-medium" data-testid="budget-left">
                {money(left())}
              </span>{" "}
              left of your {money(props.total ?? 0)}
            </Show>
          </Show>
        </p>
        <Show when={props.canManage}>
          <Show
            when={editing()}
            fallback={
              <Button
                ref={(el) => (opener = el)}
                variant="link"
                type="button"
                onClick={() => setEditing(true)}
              >
                <Show when={props.total !== null} fallback="Set a budget">
                  Change<span class="sr-only"> the total</span>
                </Show>
              </Button>
            }
          >
            <form class="flex flex-wrap items-end gap-2" novalidate onSubmit={save}>
              <Field
                label={`Total budget (${props.currency})`}
                class="w-36"
                errors={refusals.at("total")}
              >
                {(field) => (
                  <Input
                    size="form"
                    {...field}
                    ref={(el) => {
                      totalField = el;
                      el.value = openedAt();
                      queueMicrotask(() => el.focus());
                    }}
                    type="number"
                    min="0"
                    step="any"
                  />
                )}
              </Field>
              <Button variant="primary" size="form" type="submit">
                Save
              </Button>
              <Button variant="quiet" size="form" type="button" onClick={close}>
                Cancel
              </Button>
            </form>
          </Show>
        </Show>
      </div>
      <Show when={!editing() && refusals.at("total")[0]}>
        {(refusal) => (
          <Notice size="inline" tone="danger" alert>
            {refusal()}
          </Notice>
        )}
      </Show>
      <Show when={props.total !== null}>
        <div
          aria-hidden="true"
          data-testid="budget-bar"
          class="border-border-strong bg-surface-sunk rounded-ui-pill relative h-3 overflow-clip border @lg/panel:h-4"
        >
          <Show when={!props.waiting}>
            <For each={PARTS.toReversed()}>
              {(part) => (
                <div
                  data-part={part.key}
                  class={`${part.look} border-border-strong absolute inset-0 border-r transition-transform duration-(--dur-slow) ease-(--ease-in-out)`}
                  style={{ transform: `translateX(${(endOf(part.key) - 1) * 100}%)` }}
                />
              )}
            </For>
          </Show>
        </div>
      </Show>
      <Show when={props.waiting}>
        <output class="sr-only">Adding up your budget…</output>
      </Show>
      <dl
        class="flex flex-wrap justify-between gap-x-3 gap-y-2 @lg/panel:grid @lg/panel:grid-cols-3 @lg/panel:gap-x-6"
        aria-busy={props.waiting ? "true" : undefined}
      >
        <For each={PARTS}>
          {(part) => (
            <div class="min-w-0">
              <dt class="text-text text-ui-sm flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  class={`${part.look} border-border-strong rounded-hair size-3 shrink-0 border`}
                />
                {part.label}
              </dt>
              <Show
                when={!props.waiting}
                fallback={
                  <dd>
                    <LateIn>
                      <Skeleton standsFor="row" class="h-5 w-20 @lg/panel:h-8.5" />
                    </LateIn>
                  </dd>
                }
              >
                <dd
                  data-testid={`budget-${part.key}`}
                  class="text-text text-ui-md @lg/panel:text-ui-xl leading-ui-tight font-light wrap-anywhere"
                >
                  {money(props.figures[part.key])}
                </dd>
              </Show>
              <dd class="text-text-muted text-ui-sm hidden @lg/panel:block">{part.note}</dd>
            </div>
          )}
        </For>
      </dl>
      <Show when={props.vendorsUnread}>
        <p class="text-text-muted text-ui-sm">
          Your vendors didn't load, so all quotes count as estimated. Refresh to try again.
        </p>
      </Show>
    </section>
  );
}
