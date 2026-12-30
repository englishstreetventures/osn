import Button from "@cire/ui/button";
import Reveal from "@cire/ui/reveal";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, flush, For, Show } from "solid-js";

import type { LineFigures } from "../lib/budget-figures";
import {
  type BudgetEvent,
  type BudgetItemRow,
  lineEstimate,
  type PaymentRow,
} from "../lib/budget-store";
import type { LinePatch } from "../lib/budget-writes";
import { dueWords } from "../lib/due-dates";
import { formatMinor, moneyField, readMoney } from "../lib/money";
import { optionalLabel } from "../lib/optional-label";
import { createRefusals } from "../lib/refusals";
import { SERVICE_CATEGORIES } from "../lib/service-categories";
import { ExtraQuestions, EXTRAS_TITLE } from "./BudgetExtras";
import { type PerHeadChange, PerHeadPanel, PerHeadSummary } from "./BudgetPerHead";
import DatePicker from "./DatePicker";

const AMOUNTS = [
  { key: "estimateMinor", label: "Estimate" },
  { key: "quotedMinor", label: "Quote" },
  { key: "actualMinor", label: "Final price" },
] as const;

type AmountKey = (typeof AMOUNTS)[number]["key"];

/** A payment as the form under an item sends it. */
export interface NewPayment {
  label: string;
  amountMinor: number;
  dueAt: string | null;
}

/** An item as the add form sends it. */
export interface NewLine {
  category: string;
  name: string;
  estimateMinor: number | null;
}

const NAME_MAX = 200;
const PAYMENT_LABEL_MAX = 80;
const NOTES_MAX = 2000;

/**
 * One item's details: its three amounts, who it is with, what is to be paid and
 * when, and notes. Each amount and the notes save as the field is left. The
 * writes are the page's; each answers why it was refused, or `null`.
 */
export default function BudgetLine(props: {
  item: BudgetItemRow;
  figures: LineFigures | undefined;
  payments: readonly PaymentRow[];
  /** `undefined` where the API cannot price an item per head. */
  events: readonly BudgetEvent[] | undefined;
  rsvpsClosed: boolean;
  currency: string;
  nowMs: number;
  canEdit?: boolean;
  /** What to ask about its quote. */
  asks: readonly string[];
  /** Who the item is with, and the choice of it. */
  vendor: JSX.Element;
  onSave: (patch: LinePatch, failed: string) => Promise<string | null>;
  onAddPayment: (payment: NewPayment) => Promise<string | null>;
  onPaid: (payment: PaymentRow, paid: boolean) => void;
  onDeletePayment: (payment: PaymentRow) => Promise<string | null>;
  onDelete: (click: MouseEvent) => void;
}) {
  const money = (minor: number) => formatMinor(minor, props.currency, { wholeUnits: "exact" });
  const refusals = createRefusals<AmountKey | "notes" | "perHead">();
  const perHead = () => props.item.unitPriceMinor != null;
  const amountOf = (key: AmountKey) =>
    key === "estimateMinor" ? lineEstimate(props.item, props.rsvpsClosed) : props.item[key];
  const amountFixed = (key: AmountKey) => !props.canEdit || (key === "estimateMinor" && perHead());

  const storedText = (key: AmountKey) =>
    props.item[key] === null ? "" : moneyField(props.item[key], props.currency);
  const saveAmount = async (key: AmountKey, input: HTMLInputElement) => {
    const typed = readMoney(input, props.currency);
    if (!typed.ok) return refusals.say(key, typed.refused);
    refusals.say(key, null);
    if (typed.minor !== null) input.value = moneyField(typed.minor, props.currency);
    if (typed.minor === props.item[key]) return;
    refusals.say(key, await props.onSave({ [key]: typed.minor }, "Couldn't save that amount."));
  };

  const [typedNotes, setTypedNotes] = createSignal<string | null>(null);
  const saveNotes = async (text: string) => {
    const notes = text.trim() || null;
    if (notes === props.item.notes) return;
    const refused = await props.onSave({ notes }, "Couldn't save those notes.");
    refusals.say("notes", refused);
    if (refused === null && typedNotes() === text) setTypedNotes(null);
  };

  const [pricing, setPricing] = createSignal(false);
  let pricer: HTMLButtonElement | undefined;
  const closePricing = () => {
    setPricing(false);
    flush();
    if (document.activeElement === document.body) pricer?.focus({ preventScroll: true });
  };
  const savePerHead = async (patch: LinePatch, failed: string) => {
    const refused = await props.onSave(patch, failed);
    refusals.say("perHead", refused);
    if (refused === null) closePricing();
  };

  return (
    <div class="flex flex-col gap-5">
      <div>
        <div class="auto-grid items-start [--auto-grid-gap:0.75rem] [--auto-grid-min:7rem] *:min-w-0">
          <For each={AMOUNTS}>
            {({ key, label }) => (
              <Show
                when={!amountFixed(key)}
                fallback={
                  <div class="flex flex-col gap-1.5">
                    <span class="text-text-muted text-ui-xs tracking-ui-wider uppercase">
                      {label}
                    </span>
                    <span class="text-text text-ui-base wrap-anywhere">
                      {amountOf(key) === null ? "None" : money(amountOf(key)!)}
                    </span>
                  </div>
                }
              >
                <Field label={label} errors={refusals.at(key)}>
                  {(field) => {
                    let input!: HTMLInputElement;
                    createEffect(
                      () => storedText(key),
                      (text) => {
                        input.value = text;
                      },
                    );
                    return (
                      <Input
                        size="form"
                        class="w-full"
                        {...field}
                        ref={(el) => (input = el)}
                        data-amount={key}
                        type="number"
                        min="0"
                        step="any"
                        onChange={(e) => void saveAmount(key, e.currentTarget)}
                        onBlur={(e) => {
                          if (e.currentTarget.validity.badInput)
                            void saveAmount(key, e.currentTarget);
                        }}
                      />
                    );
                  }}
                </Field>
              </Show>
            )}
          </For>
        </div>
        <ExtraQuestions asks={props.asks} />
      </div>

      <Show when={perHead() || (props.canEdit && props.events)}>
        <div class="flex flex-col items-start">
          <Show when={perHead()}>
            <PerHeadSummary
              item={props.item}
              events={props.events ?? []}
              currency={props.currency}
              rsvpsClosed={props.rsvpsClosed}
            />
          </Show>
          <Show when={props.canEdit && props.events}>
            <Button
              ref={(el) => (pricer = el)}
              variant="link"
              type="button"
              class={perHead() ? "mt-2" : undefined}
              aria-expanded={pricing() ? "true" : "false"}
              onClick={() => (pricing() ? closePricing() : setPricing(true))}
            >
              {perHead() ? "Change the price per head" : "Price it per head"}
            </Button>
            <Reveal when={pricing()}>
              <div class="pt-2">
                <PerHeadPanel
                  item={props.item}
                  events={props.events ?? []}
                  currency={props.currency}
                  onSave={(change: PerHeadChange) =>
                    void savePerHead({ perHead: change }, "Couldn't save the price per head.")
                  }
                  onUseFixed={() =>
                    void savePerHead(
                      {
                        perHead: null,
                        estimateMinor: lineEstimate(props.item, props.rsvpsClosed),
                      },
                      "Couldn't switch that item to a fixed amount.",
                    )
                  }
                  onCancel={closePricing}
                />
              </div>
            </Reveal>
          </Show>
          <Show when={refusals.at("perHead")[0]}>
            {(refusal) => (
              <Notice size="inline" tone="danger" alert class="mt-2">
                {refusal()}
              </Notice>
            )}
          </Show>
        </div>
      </Show>

      {props.vendor}

      <Payments
        payments={props.payments}
        undated={props.figures?.undated ?? 0}
        currency={props.currency}
        nowMs={props.nowMs}
        canEdit={props.canEdit}
        onAdd={props.onAddPayment}
        onPaid={props.onPaid}
        onDelete={props.onDeletePayment}
      />

      <Show
        when={props.canEdit}
        fallback={
          <Show when={props.item.notes}>
            <p class="text-text text-ui-base wrap-anywhere whitespace-pre-wrap">
              {props.item.notes}
            </p>
          </Show>
        }
      >
        <Field label="Notes" errors={refusals.at("notes")}>
          {(field) => (
            <Textarea
              size="form"
              resize="none"
              class="field-sizing-content max-h-60 w-full wrap-anywhere"
              {...field}
              rows={2}
              maxlength={NOTES_MAX}
              value={typedNotes() ?? props.item.notes ?? ""}
              onInput={(e) => setTypedNotes(e.currentTarget.value)}
              onChange={(e) => void saveNotes(e.currentTarget.value)}
            />
          )}
        </Field>
        <Button
          variant="quietDanger"
          size="sm"
          type="button"
          class="self-start"
          onClick={(e) => props.onDelete(e)}
        >
          Delete item
        </Button>
      </Show>
    </div>
  );
}

function Payments(props: {
  payments: readonly PaymentRow[];
  undated: number;
  currency: string;
  nowMs: number;
  canEdit?: boolean;
  onAdd: (payment: NewPayment) => Promise<string | null>;
  onPaid: (payment: PaymentRow, paid: boolean) => void;
  onDelete: (payment: PaymentRow) => Promise<string | null>;
}) {
  const money = (minor: number) => formatMinor(minor, props.currency, { wholeUnits: "exact" });
  const [label, setLabel] = createSignal("");
  const [due, setDue] = createSignal<string | null>(null);
  const refusals = createRefusals<"label" | "amount" | "sent">();
  let labelField: HTMLInputElement | undefined;
  let amountField!: HTMLInputElement;

  const fill = (to: { label: string; amount: string; due: string | null }) => {
    setLabel(to.label);
    amountField.value = to.amount;
    setDue(to.due);
  };
  const add = async (e: Event) => {
    e.preventDefault();
    const typed = { label: label(), amount: amountField.value, due: due() };
    const parsed = readMoney(amountField, props.currency);
    refusals.say("sent", null);
    refusals.say("label", typed.label.trim() ? null : "Give it a name, such as Deposit.");
    refusals.say(
      "amount",
      parsed.ok ? (parsed.minor === null ? "Enter an amount." : null) : parsed.refused,
    );
    if (!typed.label.trim() || !parsed.ok || parsed.minor === null) return;
    fill({ label: "", amount: "", due: null });
    const refused = await props.onAdd({
      label: typed.label.trim(),
      amountMinor: parsed.minor,
      dueAt: typed.due,
    });
    refusals.say("sent", refused);
    if (refused !== null && !label() && !amountField.value && !due()) fill(typed);
  };

  const remove = async (payment: PaymentRow, cross: HTMLElement) => {
    const row = cross.closest("[data-payment]");
    if (row?.contains(document.activeElement)) {
      const next =
        row.nextElementSibling?.querySelector<HTMLInputElement>('input[type="checkbox"]');
      (next ?? labelField)?.focus();
    }
    refusals.say("sent", await props.onDelete(payment));
  };

  const stateOf = (payment: PaymentRow) => {
    if (payment.paidAt !== null) return { late: false, text: "Paid" };
    const { late, text } = dueWords(payment.dueAt, props.nowMs);
    if (text === null) return { late, text: "No date" };
    return { late, text: late ? text : `Due ${text}` };
  };

  return (
    <section aria-label="Payments" class="flex flex-col gap-2">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3">
        <h4 class="text-text text-ui-md font-medium">Payments</h4>
        <Show when={props.payments.length > 0 && props.undated !== 0}>
          <span class="text-text-muted text-ui-sm text-right">
            {props.undated > 0
              ? `${money(props.undated)} not scheduled`
              : `${money(-props.undated)} more than the price`}
          </span>
        </Show>
      </div>
      <Show when={props.payments.length === 0 && !props.canEdit}>
        <p class="text-text-muted text-ui-sm">None scheduled.</p>
      </Show>
      <ul>
        <For each={props.payments} keyed={(payment) => payment.id}>
          {(payment) => (
            <li
              data-payment
              class="border-border/60 flex items-center gap-3 border-t py-2 first:border-t-0 max-[20rem]:flex-wrap"
            >
              <Show when={props.canEdit}>
                <Checkbox
                  box="native"
                  aria-label={`${payment().label} paid`}
                  checked={payment().paidAt !== null}
                  onChange={(paid) => props.onPaid(payment(), paid)}
                />
              </Show>
              <span class="min-w-0 flex-1 max-[20rem]:basis-20">
                <span
                  dir="auto"
                  class="text-text text-ui-base leading-ui-snug block text-left wrap-anywhere"
                >
                  {payment().label}
                </span>
                <span
                  class={[
                    "text-ui-sm block",
                    stateOf(payment()).late ? "text-error" : "text-text-muted",
                  ]}
                >
                  {stateOf(payment()).text}
                </span>
              </span>
              <span class="flex max-w-full shrink-0 items-center gap-3 max-[20rem]:ml-auto">
                <span class="text-text text-ui-base min-w-0">{money(payment().amountMinor)}</span>
                <Show when={props.canEdit}>
                  <Button
                    variant="bareDanger"
                    size="icon"
                    type="button"
                    aria-label={`Delete payment: ${payment().label}`}
                    onClick={(e) => void remove(payment(), e.currentTarget)}
                  >
                    ✕
                  </Button>
                </Show>
              </span>
            </li>
          )}
        </For>
      </ul>
      <Show when={props.canEdit}>
        <form onSubmit={add} novalidate class="flex flex-wrap items-start gap-2">
          <Field label="Payment" class="min-w-24 flex-1" errors={refusals.at("label")}>
            {(field) => (
              <Input
                {...field}
                ref={(el) => (labelField = el)}
                size="form"
                class="w-full"
                maxlength={PAYMENT_LABEL_MAX}
                value={label()}
                onInput={(e) => setLabel(e.currentTarget.value)}
                placeholder="Deposit"
              />
            )}
          </Field>
          <Field label="Amount" class="w-28 max-w-full" errors={refusals.at("amount")}>
            {(field) => (
              <Input
                {...field}
                size="form"
                class="w-full"
                ref={(el) => (amountField = el)}
                type="number"
                min="0"
                step="any"
              />
            )}
          </Field>
          <div class="w-36 max-w-full">
            <DatePicker label="Due" optional words="short" value={due()} onChange={setDue} />
          </div>
          <Button type="submit" variant="outline" size="form" class="self-end">
            Add payment
          </Button>
        </form>
        <Show when={refusals.at("sent")[0]}>
          {(refusal) => (
            <Notice size="inline" tone="danger" alert>
              {refusal()}
            </Notice>
          )}
        </Show>
      </Show>
    </section>
  );
}

/** The form that adds an item: what it is for, its name, and a first guess at
 *  the price. Everything else is in the item's details, which open next. */
export function AddBudgetLine(props: {
  currency: string;
  /** Answers why the item was refused, or `null`. */
  onAdd: (line: NewLine) => Promise<string | null>;
  /** Open the costs couples often miss. Absent where there are none to offer. */
  onExtras?: () => void;
}) {
  const refusals = createRefusals<"name" | "estimate" | "sent">();
  const [category, setCategory] = createSignal<string>(SERVICE_CATEGORIES[0].key);
  const [name, setName] = createSignal("");
  const [sending, setSending] = createSignal(false);
  let estimateField!: HTMLInputElement;

  const submit = async (e: Event) => {
    e.preventDefault();
    if (sending()) return;
    const typed = readMoney(estimateField, props.currency);
    refusals.say("name", name().trim() ? null : "Say what it is.");
    refusals.say("estimate", typed.ok ? null : typed.refused);
    refusals.say("sent", null);
    if (!name().trim() || !typed.ok) return;
    setSending(true);
    const refused = await props.onAdd({
      category: category(),
      name: name().trim(),
      estimateMinor: typed.minor,
    });
    setSending(false);
    refusals.say("sent", refused);
  };

  return (
    <form class="flex flex-col gap-3" novalidate onSubmit={submit}>
      <Field label="Item" errors={refusals.at("name")}>
        {(field) => (
          <Input
            size="form"
            class="w-full"
            {...field}
            data-new-line
            maxlength={NAME_MAX}
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
            placeholder="Caterer, venue, band…"
          />
        )}
      </Field>
      <div class="grid grid-cols-2 items-start gap-3 *:min-w-0">
        <Field label="Service">
          {(field) => (
            <Select
              size="form"
              class="w-full grid-cols-1"
              {...field}
              value={category()}
              onChange={(e) => setCategory(e.currentTarget.value)}
            >
              <For each={SERVICE_CATEGORIES}>
                {(service) => <option value={service.key}>{service.label}</option>}
              </For>
            </Select>
          )}
        </Field>
        <Field label={optionalLabel("Estimate")} errors={refusals.at("estimate")}>
          {(field) => (
            <Input
              size="form"
              class="w-full"
              {...field}
              ref={(el) => (estimateField = el)}
              type="number"
              min="0"
              step="any"
            />
          )}
        </Field>
      </div>
      <Button
        variant="primary"
        size="form"
        type="submit"
        class="self-start"
        aria-disabled={sending() ? "true" : undefined}
      >
        {sending() ? "Adding…" : "Add to budget"}
      </Button>
      <Show when={refusals.at("sent")[0]}>
        {(refusal) => (
          <Notice size="inline" tone="danger" alert>
            {refusal()}
          </Notice>
        )}
      </Show>
      <Show when={props.onExtras}>
        <Button
          variant="link"
          size="form"
          type="button"
          class="self-start"
          onClick={() => props.onExtras?.()}
        >
          {EXTRAS_TITLE}
        </Button>
      </Show>
    </form>
  );
}
