import Button from "@cire/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { createMemo, createSignal, For, Show } from "solid-js";

import type { BudgetItemRow } from "../lib/budget-store";
import { ROW_FORM_CLASS } from "../lib/form-field";
import { categoryLabel } from "../lib/service-categories";
import type { VendorRow } from "../lib/vendors-store";

/**
 * Which vendor a budget line is with. It opens on the vendor the line has, or
 * on nobody: a match by name or category is listed first and never chosen.
 */
export default function BudgetVendor(props: {
  item: BudgetItemRow;
  /** `null` until they are read. */
  vendors: VendorRow[] | null;
  vendorsFailed: boolean;
  linkedTo: string | null;
  saving: boolean;
  refusal: string | null;
  onSave: (vendorId: string | null) => void;
  onCancel: () => void;
}) {
  const [picked, setPicked] = createSignal<string | null>(null);
  const chosen = () => picked() ?? props.linkedTo ?? "";
  const alike = createMemo(() =>
    (props.vendors ?? []).filter((v) => v.category === props.item.category),
  );
  const other = createMemo(() =>
    (props.vendors ?? []).filter((v) => v.category !== props.item.category),
  );
  const options = (vendors: VendorRow[]) => (
    <For each={vendors}>{(vendor) => <option value={vendor.id}>{vendor.name}</option>}</For>
  );
  const submit = (e: Event) => {
    e.preventDefault();
    if (!props.saving) props.onSave(chosen() || null);
  };
  return (
    <form onSubmit={submit} aria-label={`Vendor for ${props.item.name}`} class={ROW_FORM_CLASS}>
      <Show
        when={props.vendors?.length}
        fallback={
          <p class="text-text-muted text-ui-sm w-full">
            {props.vendors !== null
              ? "No vendors yet. Add them in Vendors, then link this line."
              : props.vendorsFailed
                ? "Couldn't load your vendors. Refresh to try again."
                : "Loading your vendors…"}
          </p>
        }
      >
        <Field label="Vendor" class="w-56">
          {(field) => (
            <Select
              {...field}
              size="form-compact"
              class="grid-cols-1"
              value={chosen()}
              onChange={(e) => setPicked(e.currentTarget.value)}
            >
              <option value="">No vendor</option>
              <Show when={alike().length > 0}>
                <optgroup label={categoryLabel(props.item.category)}>{options(alike())}</optgroup>
              </Show>
              <Show when={other().length > 0}>
                <optgroup label="Other categories">{options(other())}</optgroup>
              </Show>
            </Select>
          )}
        </Field>
      </Show>
      <Show when={props.refusal}>
        {(refusal) => (
          <Notice size="inline" tone="danger" alert class="w-full">
            {refusal()}
          </Notice>
        )}
      </Show>
      <div class="flex w-full items-center gap-2">
        <Show when={props.vendors?.length}>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            aria-disabled={props.saving ? "true" : undefined}
          >
            {props.saving ? "Saving…" : "Save"}
          </Button>
        </Show>
        <Button type="button" variant="quiet" size="sm" onClick={() => props.onCancel()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
