import { optionalLabel } from "@cire/ui/lib/optional-label";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import { For } from "solid-js";

import type { QuoteEntry } from "../lib/quote-entry";
import { SERVICE_CATEGORIES } from "../lib/service-categories";
import type { VendorWords } from "../lib/vendor-words";

interface VendorFieldsProps {
  words: VendorWords;
  onType: (change: Partial<VendorWords>) => void;
  quote: QuoteEntry;
  /** The wedding's currency, `null` until it is read: the quote waits for it. */
  currency: string | null;
  /** A save is out: nothing can be typed. */
  saving?: boolean;
  /** The email the vendor was stored with, let through whatever it is. */
  storedEmail?: string;
}

/** A vendor's details, one field each, for the form that edits them. */
export default function VendorFields(props: VendorFieldsProps) {
  return (
    <>
      <Field label="Vendor name" class="min-w-48 flex-1 max-[20rem]:min-w-[min(100%,12rem)]">
        {(field) => (
          <Input
            size="form-compact"
            {...field}
            readonly={props.saving}
            value={props.words.name}
            onInput={(e) => props.onType({ name: e.currentTarget.value })}
            autocomplete="off"
          />
        )}
      </Field>
      <Field label="Service" class="grow @lg/panel:grow-0">
        {(field) => (
          <Select
            size="form-compact"
            {...field}
            disabled={props.saving}
            value={props.words.category}
            onChange={(e) => props.onType({ category: e.currentTarget.value })}
          >
            <For each={SERVICE_CATEGORIES}>{(c) => <option value={c.key}>{c.label}</option>}</For>
          </Select>
        )}
      </Field>
      <Field
        label={optionalLabel("Contact")}
        class="min-w-36 flex-1 max-[20rem]:min-w-[min(100%,9rem)]"
      >
        {(field) => (
          <Input
            size="form-compact"
            {...field}
            readonly={props.saving}
            value={props.words.contactName}
            onInput={(e) => props.onType({ contactName: e.currentTarget.value })}
            autocomplete="off"
          />
        )}
      </Field>
      <Field
        label={optionalLabel("Email")}
        class="min-w-48 flex-1 max-[20rem]:min-w-[min(100%,12rem)]"
      >
        {(field) => (
          <Input
            size="form-compact"
            {...field}
            type="email"
            data-stored={props.storedEmail}
            readonly={props.saving}
            value={props.words.email}
            onInput={(e) => props.onType({ email: e.currentTarget.value })}
            autocomplete="off"
          />
        )}
      </Field>
      <Field
        label={optionalLabel("Phone")}
        class="min-w-36 flex-1 max-[20rem]:min-w-[min(100%,9rem)]"
      >
        {(field) => (
          <Input
            size="form-compact"
            {...field}
            type="tel"
            autocomplete="off"
            readonly={props.saving}
            value={props.words.phone}
            onInput={(e) => props.onType({ phone: e.currentTarget.value })}
          />
        )}
      </Field>
      <Field
        label={optionalLabel(props.currency ? `Quote (${props.currency})` : "Quote")}
        class="min-w-38 flex-1 max-[20rem]:min-w-[min(100%,9.5rem)]"
      >
        {(field) => (
          <Input
            size="form-compact"
            {...field}
            data-vendor-quote
            type="number"
            min="0"
            step="any"
            readonly={props.saving}
            value={props.quote.text()}
            onInput={(e) => props.quote.type(e.currentTarget.value)}
            disabled={props.currency === null}
          />
        )}
      </Field>
      <Field
        label={optionalLabel("Notes")}
        class="min-w-56 grow basis-96 max-[20rem]:min-w-[min(100%,14rem)]"
      >
        {(field) => (
          <Textarea
            size="form-compact"
            {...field}
            rows={2}
            resize="none"
            class="field-sizing-content max-h-60"
            readonly={props.saving}
            value={props.words.notes}
            onInput={(e) => props.onType({ notes: e.currentTarget.value })}
          />
        )}
      </Field>
    </>
  );
}
