import Button from "@cire/ui/button";
import Reveal from "@cire/ui/reveal";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, flush, For, Show } from "solid-js";

import { type DueGroup, dueGroups } from "../lib/budget-figures";
import type { PaymentRow } from "../lib/budget-store";
import { dueWords } from "../lib/due-dates";
import { formatMinor } from "../lib/money";
import { SidePanel } from "./Bench";

/** A payment not made yet, in a list of them: who it is to, what for, when and how much. */
export function PaymentToGo(props: {
  payment: PaymentRow;
  name: string;
  money: (minor: number) => string;
  nowMs: number;
  /** Colour the date once it has passed. For a list that does not set late ones apart. */
  markLate?: boolean;
  /** The colour of the rule over it. */
  class: string;
  children?: JSX.Element;
}) {
  const due = () => dueWords(props.payment.dueAt, props.nowMs);
  return (
    <li
      class={[
        "flex flex-wrap items-center gap-x-3 gap-y-2 border-t py-2 first:border-t-0",
        props.class,
      ]}
    >
      <span class="flex min-w-32 flex-1 flex-wrap items-center gap-x-3 gap-y-1 max-[20rem]:min-w-[min(100%,8rem)]">
        <span class="min-w-32 grow basis-0 max-[20rem]:min-w-[min(100%,8rem)]">
          <span
            dir="auto"
            class="text-text text-ui-base leading-ui-snug block text-left wrap-anywhere"
          >
            {props.name}
          </span>
          <span class="text-text-muted text-ui-sm leading-ui-snug block wrap-anywhere">
            <bdi>{props.payment.label}</bdi> ·{" "}
            <span
              class={["whitespace-nowrap", { "text-error": props.markLate === true && due().late }]}
            >
              {due().text ?? "no date"}
            </span>
          </span>
        </span>
        <span class="text-text text-ui-base">{props.money(props.payment.amountMinor)}</span>
      </span>
      {props.children}
    </li>
  );
}

/**
 * The payments still to go out, soonest first: overdue, the next 30 days, and
 * later. One that is due is marked paid from here.
 */
export default function BudgetDue(props: {
  payments: readonly PaymentRow[];
  nameOf: (budgetItemId: string) => string;
  currency: string;
  nowMs: number;
  /** It has a column to itself, so nothing is folded away. */
  roomy: boolean;
  canEdit?: boolean;
  /** The budget has an item to schedule a payment under. */
  hasItems: boolean;
  /** Mark a payment paid. The list must be redrawn when it returns. */
  onPaid: (payment: PaymentRow) => void;
}) {
  const money = (minor: number) => formatMinor(minor, props.currency, { wholeUnits: "exact" });
  const groups = createMemo(() => dueGroups(props.payments, props.nowMs));
  const sum = () => groups().reduce((total, group) => total + group.sum, 0);
  const [allShown, setAllShown] = createSignal(false);
  let root!: HTMLElement;
  let heading!: HTMLHeadingElement;

  const buttons = () => [...root.querySelectorAll<HTMLElement>("[data-mark-paid]")];
  const mark = (payment: PaymentRow, button: HTMLElement) => {
    const at = buttons().indexOf(button);
    props.onPaid(payment);
    const left = buttons();
    (left[at] ?? left[at - 1] ?? heading).focus({ preventScroll: true });
  };
  const standing = () => {
    if (groups().length > 0) return `${money(sum())} still to go out`;
    if (props.payments.length > 0) return "Everything scheduled is paid.";
    return props.canEdit && props.hasItems
      ? "None yet. Open an item to schedule its deposit or balance."
      : "None yet.";
  };
  const showAll = (button: HTMLElement) => {
    const group = button.closest("section");
    setAllShown(true);
    flush();
    group?.querySelector("h4")?.focus({ preventScroll: true });
  };
  const shut = (group: DueGroup) => group.key === "later" && !props.roomy && !allShown();

  const row = (payment: () => PaymentRow, group: () => DueGroup) => {
    const due = () => dueWords(payment().dueAt, props.nowMs);
    return (
      <PaymentToGo
        payment={payment()}
        name={props.nameOf(payment().budgetItemId)}
        money={money}
        nowMs={props.nowMs}
        class={group().key === "overdue" ? "border-error/20" : "border-border/60"}
      >
        <Show when={props.canEdit && (group().key !== "later" || due().text === null)}>
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-mark-paid
            aria-label={`Mark paid: ${payment().label}, ${props.nameOf(payment().budgetItemId)}`}
            onClick={(e) => mark(payment(), e.currentTarget)}
          >
            Mark paid
          </Button>
        </Show>
      </PaymentToGo>
    );
  };

  return (
    <Show when={props.payments.length > 0 || props.roomy}>
      <section ref={(el) => (root = el)} aria-label="Payments due">
        <SidePanel title="Payments due" sub={standing()} heading={(el) => (heading = el)}>
          <For each={groups()} keyed={(group) => group.key}>
            {(group) => (
              <section
                class={
                  group().key === "overdue"
                    ? "bg-error/10 rounded-ui-md -mx-3 px-3 py-2.5"
                    : undefined
                }
              >
                <h4
                  tabindex="-1"
                  class={[
                    "text-ui-sm rounded-ui-sm flex justify-between gap-3 font-medium",
                    group().key === "overdue" ? "text-error" : "text-text-muted",
                  ]}
                >
                  {group().label}
                  <span>{money(group().sum)}</span>
                </h4>
                <Show when={shut(group())}>
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    class="mt-2"
                    onClick={(e) => showAll(e.currentTarget)}
                  >
                    Show {group().payments.length} more
                  </Button>
                </Show>
                <Reveal when={!shut(group())}>
                  <ul>
                    <For each={group().payments} keyed={(payment) => payment.id}>
                      {(payment) => row(payment, group)}
                    </For>
                  </ul>
                </Reveal>
              </section>
            )}
          </For>
        </SidePanel>
      </section>
    </Show>
  );
}
