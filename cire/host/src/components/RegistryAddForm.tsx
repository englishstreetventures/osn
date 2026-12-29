import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import { Textarea } from "@shared/ui/ui/textarea";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, createUniqueId, Show, untrack } from "solid-js";

import {
  type GiftKind,
  type GiftRefusal,
  MAX_QUANTITY,
  MIN_QUANTITY,
  type NewGift,
  typedGoal,
  typedPrice,
  typedQuantity,
  typedTarget,
} from "../lib/gift-fields";
import type { LinkPreviews } from "../lib/link-preview";
import { optionalLabel } from "../lib/optional-label";
import { haptic } from "../lib/touch-feedback";
import GiftNameField from "./GiftNameField";
import RegistryImageField from "./RegistryImageField";

const EMPTY = {
  title: "",
  description: "",
  price: "",
  quantity: String(MIN_QUANTITY),
  url: "",
  target: "",
  imageKey: null as string | null,
};
type Fields = typeof EMPTY;

const isEmpty = (fields: Fields) =>
  Object.entries(EMPTY).every(([field, value]) => fields[field as keyof Fields] === value);

const NOT_ADDED = {
  product: "Couldn't add that gift.",
  group_gift: "Couldn't add that group gift.",
  cash_fund: "Couldn't add that fund.",
} as const satisfies Record<GiftKind, string>;

/** What the form is told when a gift was not added. */
export interface AddRefusal extends GiftRefusal {
  /** The gift is on the list after all, as something else: its words are not given back. */
  landed?: boolean;
}

/**
 * The form that adds a gift. It clears as it is sent, for the next one. A
 * refusal gives the words back, unless the host has typed since; then it names
 * the gift it is about.
 */
export default function RegistryAddForm(props: {
  weddingId: string;
  currency: string;
  previews: LinkPreviews;
  /** Writes the gift, and answers with why it could not. */
  onAdd: (gift: NewGift, kind: GiftKind) => Promise<AddRefusal | null>;
  /** Told of a refusal that came once the form was off the page. */
  onMissed: (words: string) => void;
  /** Whether anything is typed or chosen here that closing the page would lose. */
  onBegun: (begun: boolean) => void;
}) {
  const kindLegendId = createUniqueId();
  const [kind, setKind] = createSignal<GiftKind>("product");
  const [fields, setFields] = createSignal<Fields>(EMPTY);
  const [picturing, setPicturing] = createSignal(false);
  const [refusal, setRefusal] = createSignal<string | null>(null);
  let form!: HTMLFormElement;

  const set = (changed: Partial<Fields>) => setFields((was) => ({ ...was, ...changed }));
  createEffect(
    () => picturing() || !isEmpty(fields()),
    (begun) => {
      props.onBegun(begun);
    },
  );

  const refuse = (words: string) => {
    haptic("reject");
    setRefusal(words);
  };

  const giftOf = (typed: Fields, title: string): NewGift | string => {
    const { imageKey } = typed;
    if (kind() !== "product") {
      const groupGift = kind() === "group_gift";
      const target = (groupGift ? typedTarget : typedGoal)(typed.target, props.currency);
      if ("wrong" in target) return target.wrong;
      return {
        kind: "cash_fund",
        allowPartial: groupGift,
        title,
        description: typed.description.trim() || null,
        targetMinor: target.value,
        imageKey,
      };
    }
    const price = typedPrice(typed.price, props.currency);
    if ("wrong" in price) return price.wrong;
    const quantity = typedQuantity(typed.quantity);
    if ("wrong" in quantity) return quantity.wrong;
    return {
      title,
      priceMinor: price.value,
      quantityWanted: quantity.value,
      externalUrl: typed.url.trim() || null,
      imageKey,
    };
  };

  const add = async (e: Event) => {
    e.preventDefault();
    const typed = untrack(fields);
    const of = untrack(kind);
    const title = typed.title.trim();
    if (!title) return;
    setRefusal(null);
    const gift = untrack(() => giftOf(typed, title));
    if (typeof gift === "string") return refuse(gift);

    setFields(EMPTY);
    const refused = await props.onAdd(gift, of);
    if (!refused) return;
    const named = `Couldn't add “${title}”.${refused.why ? ` ${refused.why}` : ""}`;
    const givenBack = !refused.landed && isEmpty(untrack(fields));
    if (givenBack) {
      setKind(of);
      setFields(typed);
    }
    if (!form.isConnected) {
      haptic("reject");
      props.onMissed(named);
    } else refuse(givenBack || refused.landed ? (refused.why ?? NOT_ADDED[of]) : named);
  };

  const lookUpForName = () => {
    if (fields().title.trim() === "") props.previews.lookUp(fields().url);
  };

  const money = (label: JSX.Element, field: "price" | "target", wide: string) => (
    <Field label={label} class={wide}>
      {(control) => (
        <Input
          size="form"
          {...control}
          type="number"
          min="0"
          step="any"
          value={fields()[field]}
          onInput={(e) => set({ [field]: e.currentTarget.value })}
          placeholder={field === "price" ? "0.00" : undefined}
        />
      )}
    </Field>
  );
  const name = (label: string, placeholder: string) => (
    <Field label={label} class="min-w-48 flex-1 max-[20rem]:min-w-[min(100%,12rem)]">
      {(control) => (
        <Input
          size="form"
          {...control}
          value={fields().title}
          onInput={(e) => set({ title: e.currentTarget.value })}
          placeholder={placeholder}
        />
      )}
    </Field>
  );
  const about = (label: JSX.Element) => (
    <Field label={label} class="w-full">
      {(control) => (
        <Textarea
          {...control}
          rows={2}
          value={fields().description}
          onInput={(e) => set({ description: e.currentTarget.value })}
        />
      )}
    </Field>
  );

  return (
    <form
      ref={(el) => (form = el)}
      aria-label="Add a gift"
      onSubmit={add}
      class="flex flex-row flex-wrap items-start gap-3"
    >
      <div class="flex w-full flex-col gap-1">
        <Eyebrow id={kindLegendId} tone="muted" class="mb-1">
          Add
        </Eyebrow>
        <RadioGroup
          box="native"
          size="sm"
          name="registry-new-kind"
          value={kind()}
          onChange={(value) =>
            setKind(value === "cash_fund" || value === "group_gift" ? value : "product")
          }
          aria-labelledby={kindLegendId}
        >
          <RadioGroupItem value="product" label="A gift to reserve" />
          <RadioGroupItem value="group_gift" label="A group gift" />
          <RadioGroupItem value="cash_fund" label="A cash fund" />
        </RadioGroup>
      </div>
      <Show when={kind() === "group_gift"}>
        {name("Group gift", "An espresso machine, a good sofa…")}
        {money("Target", "target", "w-32")}
        {about(optionalLabel("Description"))}
      </Show>
      <Show when={kind() === "product"}>
        <GiftNameField
          label="Gift"
          value={fields().title}
          onInput={(title) => set({ title })}
          onLeave={lookUpForName}
          offer={props.previews.nameFor(fields().url)}
          placeholder="Copper pan, a good bottle of something…"
        />
        {money(optionalLabel("Price"), "price", "w-28")}
        <Field label="How many" class="w-20">
          {(control) => (
            <Input
              size="form"
              {...control}
              type="number"
              min={MIN_QUANTITY}
              max={MAX_QUANTITY}
              step="1"
              value={fields().quantity}
              onInput={(e) => set({ quantity: e.currentTarget.value })}
            />
          )}
        </Field>
        <Field label={optionalLabel("Link")} class="w-56">
          {(control) => (
            <Input
              size="form"
              {...control}
              type="url"
              value={fields().url}
              onInput={(e) => set({ url: e.currentTarget.value })}
              onBlur={lookUpForName}
              placeholder="https://…"
            />
          )}
        </Field>
      </Show>
      <Show when={kind() === "cash_fund"}>
        {name("Fund", "Honeymoon, a house deposit…")}
        {money(optionalLabel("Goal"), "target", "w-32")}
        {about(optionalLabel("What it’s for"))}
      </Show>
      <div class="w-full">
        <RegistryImageField
          weddingId={props.weddingId}
          imageKey={fields().imageKey}
          onChange={(imageKey) => set({ imageKey })}
          onBegun={setPicturing}
          idPrefix="registry-new"
          previews={props.previews}
        />
      </div>
      <Button type="submit" variant="primary">
        {kind() === "cash_fund"
          ? "Add fund"
          : kind() === "group_gift"
            ? "Add group gift"
            : "Add gift"}
      </Button>
      <Show when={refusal()}>
        <Notice tone="danger" size="sm" alert class="w-full">
          {refusal()}
        </Notice>
      </Show>
    </form>
  );
}
