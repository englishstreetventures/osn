import Button from "@cire/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { createMemo, For, Match, Show, Switch } from "solid-js";

import type { BudgetItemRow } from "../lib/budget-store";
import { ROW_FORM_CLASS } from "../lib/form-field";
import { categoryLabel } from "../lib/service-categories";
import type { VendorRow } from "../lib/vendors-store";
import HollowWait from "./HollowWait";

/**
 * Which vendor a budget line is with. It opens on the vendor the line has, or
 * on nobody: a match by name or category is listed first and never chosen. Save
 * sends only a choice that was made, since "No vendor" also stands for a vendor
 * this page cannot name. The view holds the choice, above rows it draws again.
 */
export default function BudgetVendor(props: {
  item: BudgetItemRow;
  /** `null` until they are read. */
  vendors: VendorRow[] | null;
  vendorsFailed: boolean;
  linkedTo: string | null;
  /** What has been chosen since it opened: a vendor's id, `""` for nobody. */
  picked: string | null;
  onPick: (vendorId: string) => void;
  /** A write is out: nothing here can be sent. */
  busy: boolean;
  /** That write is this form's. */
  saving: boolean;
  refusal: string | null;
  onSave: (vendorId: string | null) => void;
  onCancel: () => void;
}) {
  const held = () => props.linkedTo ?? "";
  const chosen = () => props.picked ?? held();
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
    if (props.busy) return;
    if (chosen() === held()) return props.onCancel();
    props.onSave(chosen() || null);
  };
  const vendorField = () => (
    <Field label="Vendor" class="w-56">
      {(field) => (
        <Select
          {...field}
          size="form-compact"
          class="grid-cols-1"
          value={chosen()}
          onChange={(e) => props.onPick(e.currentTarget.value)}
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
  );
  return (
    <form onSubmit={submit} aria-label={`Vendor for ${props.item.name}`} class={ROW_FORM_CLASS}>
      <Show
        when={props.vendors?.length}
        fallback={
          <Switch fallback={<HollowWait says="Loading your vendors…">{vendorField()}</HollowWait>}>
            <Match when={props.vendors !== null}>
              <p class="text-text-muted text-ui-sm w-full">
                No vendors yet. Add them in Vendors, then link this line.
              </p>
            </Match>
            <Match when={props.vendorsFailed}>
              <Notice size="inline" tone="danger" alert class="w-full">
                Couldn't load your vendors. Refresh to try again.
              </Notice>
            </Match>
          </Switch>
        }
      >
        {vendorField()}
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
            aria-disabled={props.busy ? "true" : undefined}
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
