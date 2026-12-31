import Button from "@cire/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Textarea } from "@shared/ui/ui/textarea";
import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js";

import {
  type GiftPatch,
  type GiftRefusal,
  MAX_QUANTITY,
  MIN_QUANTITY,
  typedGoal,
  typedPrice,
  typedQuantity,
  typedTarget,
} from "../lib/gift-fields";
import type { LinkPreviews } from "../lib/link-preview";
import { minorToInput } from "../lib/money";
import { isGroupGift, type RegistryItem } from "../lib/registry-store";
import { haptic } from "../lib/touch-feedback";
import GiftNameField from "./GiftNameField";
import RegistryImageField from "./RegistryImageField";

const fieldsOf = (item: RegistryItem, currency: string) => {
  const money = (minor: number | null) => (minor === null ? "" : minorToInput(minor, currency));
  return {
    title: item.title,
    description: item.description ?? "",
    price: money(item.priceMinor),
    quantity: String(item.quantityWanted),
    category: item.category ?? "",
    url: item.externalUrl ?? "",
    target: money(item.targetMinor),
    imageKey: item.imageKey,
  };
};
type Fields = ReturnType<typeof fieldsOf>;

const same = (a: Fields, b: Fields) =>
  Object.entries(a).every(([field, value]) => b[field as keyof Fields] === value);

/**
 * The form that edits a gift, from what the gift held as it opened: a list read
 * again under it changes nothing typed. It stays, with its words, until the
 * gift is saved.
 */
export default function RegistryEditForm(props: {
  weddingId: string;
  /** The gift as it is now. */
  item: RegistryItem;
  currency: string;
  previews: LinkPreviews;
  class?: string;
  /** Writes the gift, and answers with why it could not. */
  onSave: (patch: GiftPatch) => Promise<GiftRefusal | null>;
  onSaved: () => void;
  onCancel: () => void;
  /** Told of a refusal that came once the form had been closed. */
  onMissed: (words: string) => void;
  /** Whether anything is changed here that closing the form would lose. */
  onBegun: (begun: boolean) => void;
}) {
  const [stored, setStored] = createSignal(untrack(() => fieldsOf(props.item, props.currency)));
  const [fields, setFields] = createSignal(untrack(stored));
  const [picturing, setPicturing] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [refusal, setRefusal] = createSignal<string | null>(null);
  let isOpen = true;
  onCleanup(() => (isOpen = false));

  const set = (changed: Partial<Fields>) => setFields((was) => ({ ...was, ...changed }));
  createEffect(
    () => !saving() && (picturing() || !same(fields(), stored())),
    (begun) => {
      props.onBegun(begun);
    },
  );

  const patchOf = (typed: Fields, title: string): GiftPatch | string => {
    const description = typed.description.trim() || null;
    const { imageKey } = typed;
    if (props.item.kind === "cash_fund") {
      const target = (isGroupGift(props.item) ? typedTarget : typedGoal)(
        typed.target,
        props.currency,
      );
      if ("wrong" in target) return target.wrong;
      return { title, description, targetMinor: target.value, imageKey };
    }
    const price = typedPrice(typed.price, props.currency);
    if ("wrong" in price) return price.wrong;
    const quantity = typedQuantity(typed.quantity);
    if ("wrong" in quantity) return quantity.wrong;
    return {
      title,
      description,
      priceMinor: price.value,
      quantityWanted: quantity.value,
      category: typed.category.trim() || null,
      externalUrl: typed.url.trim() || null,
      imageKey,
    };
  };

  const refuse = (words: string) => {
    haptic("reject");
    setRefusal(words);
  };

  const save = async (e: Event) => {
    e.preventDefault();
    const sent = untrack(fields);
    const title = sent.title.trim();
    if (!title) return;
    setRefusal(null);
    const patch = untrack(() => patchOf(sent, title));
    if (typeof patch === "string") return refuse(patch);

    const { onMissed } = props;
    const known = untrack(stored).title;
    setSaving(true);
    const refused = await props.onSave(patch);
    if (!isOpen) {
      if (!refused) return;
      haptic("reject");
      onMissed(`Couldn't save “${known}”.${refused.why ? ` ${refused.why}` : ""}`);
      return;
    }
    setSaving(false);
    if (refused) return refuse(refused.why ?? "Couldn't save that gift.");
    setStored(sent);
    if (same(untrack(fields), sent) && !untrack(picturing)) props.onSaved();
  };

  const lookUpForName = () => {
    if (fields().title.trim() === "") props.previews.lookUp(fields().url);
  };

  const money = (label: string, field: "price" | "target", wide: string) => (
    <Field label={label} class={wide}>
      {(control) => (
        <Input
          {...control}
          size="form-compact"
          type="number"
          min="0"
          step="any"
          value={fields()[field]}
          onInput={(e) => set({ [field]: e.currentTarget.value })}
        />
      )}
    </Field>
  );

  return (
    <form aria-label={`Edit ${props.item.title}`} onSubmit={save} class={props.class}>
      <GiftNameField
        label={
          isGroupGift(props.item) ? "Group gift" : props.item.kind === "cash_fund" ? "Fund" : "Gift"
        }
        compact
        value={fields().title}
        onInput={(title) => set({ title })}
        onLeave={lookUpForName}
        offer={props.previews.nameFor(fields().url)}
      />
      <Show
        when={props.item.kind !== "cash_fund"}
        fallback={money(isGroupGift(props.item) ? "Target" : "Goal", "target", "w-32")}
      >
        {money("Price", "price", "w-28")}
        <Field label="How many" class="w-20">
          {(control) => (
            <Input
              {...control}
              size="form-compact"
              type="number"
              min={MIN_QUANTITY}
              max={MAX_QUANTITY}
              step="1"
              value={fields().quantity}
              onInput={(e) => set({ quantity: e.currentTarget.value })}
            />
          )}
        </Field>
        <Field label="Category" class="w-32">
          {(control) => (
            <Input
              {...control}
              size="form-compact"
              value={fields().category}
              onInput={(e) => set({ category: e.currentTarget.value })}
              placeholder="Kitchen"
            />
          )}
        </Field>
        <Field label="Link" class="min-w-56 flex-1 max-[20rem]:min-w-[min(100%,14rem)]">
          {(control) => (
            <Input
              {...control}
              size="form-compact"
              type="url"
              value={fields().url}
              onInput={(e) => set({ url: e.currentTarget.value })}
              onBlur={lookUpForName}
              placeholder="https://…"
            />
          )}
        </Field>
      </Show>
      <Field label="Description" class="min-w-56 flex-1 max-[20rem]:min-w-[min(100%,14rem)]">
        {(control) => (
          <Textarea
            {...control}
            size="sm"
            rows={2}
            resize="none"
            value={fields().description}
            onInput={(e) => set({ description: e.currentTarget.value })}
          />
        )}
      </Field>
      <div class="w-full">
        <RegistryImageField
          weddingId={props.weddingId}
          imageKey={fields().imageKey}
          onChange={(imageKey) => set({ imageKey })}
          onBegun={setPicturing}
          idPrefix={`registry-edit-${props.item.id}`}
          previews={props.previews}
        />
      </div>
      <div class="flex items-end gap-2 max-[20rem]:flex-wrap">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          aria-disabled={saving() ? "true" : undefined}
        >
          {saving() ? "Saving…" : "Save"}
        </Button>
        <Button variant="quiet" size="sm" type="button" onClick={() => props.onCancel()}>
          Cancel
        </Button>
      </div>
      <Show when={refusal()}>
        <Notice tone="danger" size="sm" alert class="w-full">
          {refusal()}
        </Notice>
      </Show>
    </form>
  );
}
