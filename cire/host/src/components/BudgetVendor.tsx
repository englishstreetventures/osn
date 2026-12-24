import Button from "@cire/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { createMemo, createSignal, flush, For, Match, Show, Switch } from "solid-js";

import type { BudgetItemRow } from "../lib/budget-store";
import { createRefusals } from "../lib/refusals";
import { categoryLabel } from "../lib/service-categories";
import type { VendorRow } from "../lib/vendors-store";
import HollowWait from "./HollowWait";

/**
 * Which vendor a budget line is with: a choice of one, and a Save once it is
 * not the one the line has. It never saves as the choice changes, since the
 * arrow keys step through a closed select one vendor at a time on some systems.
 * A match by category is listed first and never chosen.
 */
export default function BudgetVendor(props: {
  item: BudgetItemRow;
  /** `null` until they are read. */
  vendors: VendorRow[] | null;
  vendorsFailed: boolean;
  linkedTo: string | null;
  /** Answers why the choice was refused, or `null`. */
  onSave: (vendorId: string | null) => Promise<string | null>;
}) {
  const [picked, setPicked] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);
  const refusals = createRefusals<"vendor">();
  let select: HTMLSelectElement | undefined;

  const held = () => props.linkedTo ?? "";
  const chosen = () => picked() ?? held();
  const changed = () => chosen() !== held();
  const alike = createMemo(() =>
    (props.vendors ?? []).filter((v) => v.category === props.item.category),
  );
  const other = createMemo(() =>
    (props.vendors ?? []).filter((v) => v.category !== props.item.category),
  );
  const options = (vendors: () => VendorRow[]) => (
    <For each={vendors()} keyed={(vendor) => vendor.id}>
      {(vendor) => <option value={vendor().id}>{vendor().name}</option>}
    </For>
  );

  const settle = () => {
    setPicked(null);
    refusals.say("vendor", null);
    flush();
    if (document.activeElement === document.body) select?.focus({ preventScroll: true });
  };
  const submit = async (e: Event) => {
    e.preventDefault();
    if (saving() || !changed()) return;
    setSaving(true);
    const refused = await props.onSave(chosen() || null);
    setSaving(false);
    if (refused === null) settle();
    else refusals.say("vendor", refused);
  };

  const vendorField = () => (
    <Field label="Vendor" class="min-w-0 grow basis-48">
      {(field) => (
        <Select
          {...field}
          ref={(el) => (select = el)}
          size="form"
          class="grid-cols-1"
          value={chosen()}
          onChange={(e) => setPicked(e.currentTarget.value)}
        >
          <option value="">No vendor</option>
          <Show when={alike().length > 0}>
            <optgroup label={categoryLabel(props.item.category)}>{options(alike)}</optgroup>
          </Show>
          <Show when={other().length > 0}>
            <optgroup label="Other categories">{options(other)}</optgroup>
          </Show>
        </Select>
      )}
    </Field>
  );

  return (
    <form
      onSubmit={submit}
      aria-label={`Vendor for ${props.item.name}`}
      class="flex flex-col items-start gap-2"
    >
      <Show
        when={props.vendors?.length}
        fallback={
          <Switch
            fallback={
              <div class="w-full">
                <HollowWait says="Loading your vendors…">
                  <div class="flex w-full">{vendorField()}</div>
                </HollowWait>
              </div>
            }
          >
            <Match when={props.vendors !== null}>
              <p class="text-text-muted text-ui-sm">
                No vendors yet. Add them in Vendors, then say here who this is with.
              </p>
            </Match>
            <Match when={props.vendorsFailed}>
              <Notice size="inline" tone="danger" alert>
                Couldn't load your vendors. Refresh to try again.
              </Notice>
            </Match>
          </Switch>
        }
      >
        <div class="flex w-full flex-wrap items-end gap-2">
          {vendorField()}
          <Show when={changed()}>
            <div class="flex gap-2">
              <Button
                type="submit"
                variant="primary"
                size="form"
                aria-disabled={saving() ? "true" : undefined}
              >
                {saving() ? "Saving…" : "Save"}
              </Button>
              <Button type="button" variant="quiet" size="form" onClick={settle}>
                Cancel
              </Button>
            </div>
          </Show>
        </div>
      </Show>
      <Show when={refusals.at("vendor")[0]}>
        {(refusal) => (
          <Notice size="inline" tone="danger" alert>
            {refusal()}
          </Notice>
        )}
      </Show>
    </form>
  );
}
