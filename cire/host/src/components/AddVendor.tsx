import Button from "@cire/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { createSignal, For, Show } from "solid-js";

import { optionalLabel } from "../lib/optional-label";
import type { QuoteEntry } from "../lib/quote-entry";
import { createRefusals } from "../lib/refusals";
import { SERVICE_CATEGORIES } from "../lib/service-categories";

const NAME_MAX = 200;

/** A vendor as the add form takes them. The rest goes in their details. */
export interface NewVendor {
  name: string;
  category: string;
  quotedMinor: number | null;
}

/** What an add came to: the vendor's id, or why not, `null` when the page is leaving for sign-in. */
export type Added = { id: string } | { refused: string | null };

/**
 * A vendor's name, service and quote. What is typed while an add is out stays,
 * for the next vendor.
 */
export default function AddVendor(props: {
  /** The service it is for, held by the page: a service with nobody sets it. */
  service: string;
  onService: (key: string) => void;
  quote: QuoteEntry;
  /** The wedding's currency, `null` until it is read: the quote waits for it. */
  currency: string | null;
  onAdd: (vendor: NewVendor) => Promise<Added>;
  /** They are in, and nothing was typed since: the form is done with. */
  onDone: (vendorId: string) => void;
}) {
  const refusals = createRefusals<"name" | "quote" | "sent">();
  const [name, setName] = createSignal("");
  const [sending, setSending] = createSignal(false);

  const add = async (): Promise<void> => {
    refusals.say("name", name().trim() ? null : "Say who it is.");
    refusals.say("quote", null);
    refusals.say("sent", null);
    if (!name().trim()) return;
    const words = { name: name(), quote: props.quote.text() };
    const typed = { name: words.name.trim(), category: props.service };
    const read = await props.quote.read("add the vendor");
    if ("refused" in read) return refusals.say("quote", read.refused);
    const added = await props.onAdd({ ...typed, quotedMinor: read.minor });
    if ("refused" in added) return refusals.say("sent", added.refused);
    const retyped = { name: name() !== words.name, quote: props.quote.text() !== words.quote };
    if (!retyped.name && !retyped.quote) return props.onDone(added.id);
    if (!retyped.name) setName("");
    if (!retyped.quote) props.quote.type("");
  };
  const submit = async (e: Event) => {
    e.preventDefault();
    if (sending()) return;
    setSending(true);
    await add();
    setSending(false);
  };

  return (
    <form class="flex flex-col gap-3" novalidate onSubmit={submit}>
      <Field label="Vendor name" errors={refusals.at("name")}>
        {(field) => (
          <Input
            size="form"
            class="w-full"
            {...field}
            data-new-vendor
            maxlength={NAME_MAX}
            autocomplete="off"
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
            placeholder="Florist, photographer…"
          />
        )}
      </Field>
      <div class="flex flex-wrap items-start gap-3 *:min-w-0 *:grow *:basis-48">
        <Field label="Service">
          {(field) => (
            <Select
              size="form"
              class="w-full min-w-0"
              {...field}
              value={props.service}
              onChange={(e) => props.onService(e.currentTarget.value)}
            >
              <For each={SERVICE_CATEGORIES}>
                {(service) => <option value={service.key}>{service.label}</option>}
              </For>
            </Select>
          )}
        </Field>
        <Field
          label={optionalLabel(props.currency ? `Quote (${props.currency})` : "Quote")}
          errors={refusals.at("quote")}
        >
          {(field) => (
            <Input
              size="form"
              class="w-full"
              {...field}
              type="number"
              min="0"
              step="any"
              value={props.quote.text()}
              onInput={(e) => props.quote.type(e.currentTarget.value)}
              disabled={props.currency === null}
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
        {sending() ? "Adding…" : "Add to your vendors"}
      </Button>
      <Show when={refusals.at("sent")[0]}>
        {(refusal) => (
          <Notice size="inline" tone="danger" alert>
            {refusal()}
          </Notice>
        )}
      </Show>
    </form>
  );
}
