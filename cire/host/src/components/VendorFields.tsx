import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import type { JSX } from "@solidjs/web";
import { For } from "solid-js";

import { optionalLabel } from "../lib/optional-label";
import type { QuoteEntry } from "../lib/quote-entry";
import { SERVICE_CATEGORIES } from "../lib/service-categories";
import type { VendorWords } from "../lib/vendor-words";

interface VendorFieldsProps {
  words: VendorWords;
  onType: (change: Partial<VendorWords>) => void;
  quote: QuoteEntry;
  /** The wedding's currency, `null` until it is read: the quote waits for it. */
  currency: string | null;
  /** In a row: the compact box. */
  compact?: boolean;
  /** A save is out: nothing can be typed. */
  held?: boolean;
  /** The email the vendor was stored with, let through whatever it is. */
  storedEmail?: string;
  /** A field that sits after the category. */
  afterCategory?: JSX.Element;
}

/** A vendor's details, one field each, for the form that adds a vendor and the one that edits it. */
export default function VendorFields(props: VendorFieldsProps) {
  return (
    <>
      <Field label="Vendor name" class="min-w-48 flex-1">
        {(field) => (
          <Input
            size={props.compact ? "form-compact" : "form"}
            {...field}
            readonly={props.held}
            value={props.words.name}
            onInput={(e) => props.onType({ name: e.currentTarget.value })}
            placeholder="Florist, photographer…"
          />
        )}
      </Field>
      <Field label="Category" class="grow sm:grow-0">
        {(field) => (
          <Select
            size={props.compact ? "form-compact" : "form"}
            {...field}
            disabled={props.held}
            value={props.words.category}
            onChange={(e) => props.onType({ category: e.currentTarget.value })}
          >
            <For each={SERVICE_CATEGORIES}>{(c) => <option value={c.key}>{c.label}</option>}</For>
          </Select>
        )}
      </Field>
      {props.afterCategory}
      <Field label={optionalLabel("Contact")} class="min-w-36 flex-1">
        {(field) => (
          <Input
            size={props.compact ? "form-compact" : "form"}
            {...field}
            readonly={props.held}
            value={props.words.contactName}
            onInput={(e) => props.onType({ contactName: e.currentTarget.value })}
            placeholder="Jane Smith"
          />
        )}
      </Field>
      <Field label={optionalLabel("Email")} class="min-w-48 flex-1">
        {(field) => (
          <Input
            size={props.compact ? "form-compact" : "form"}
            {...field}
            type="email"
            data-stored={props.storedEmail}
            readonly={props.held}
            value={props.words.email}
            onInput={(e) => props.onType({ email: e.currentTarget.value })}
            placeholder="vendor@example.com"
          />
        )}
      </Field>
      <Field label={optionalLabel("Phone")} class="min-w-36 flex-1">
        {(field) => (
          <Input
            size={props.compact ? "form-compact" : "form"}
            {...field}
            type="tel"
            readonly={props.held}
            value={props.words.phone}
            onInput={(e) => props.onType({ phone: e.currentTarget.value })}
          />
        )}
      </Field>
      <Field
        label={optionalLabel(props.currency ? `Quote (${props.currency})` : "Quote")}
        class="min-w-36 flex-1"
      >
        {(field) => (
          <Input
            size={props.compact ? "form-compact" : "form"}
            {...field}
            type="number"
            min="0"
            step="any"
            readonly={props.held}
            value={props.quote.text()}
            onInput={(e) => props.quote.type(e.currentTarget.value)}
            disabled={props.currency === null}
          />
        )}
      </Field>
      <Field label={optionalLabel("Notes")} class="min-w-56 grow basis-96">
        {(field) => (
          <Textarea
            size={props.compact ? "form-compact" : "form"}
            {...field}
            rows={2}
            readonly={props.held}
            value={props.words.notes}
            onInput={(e) => props.onType({ notes: e.currentTarget.value })}
          />
        )}
      </Field>
    </>
  );
}
