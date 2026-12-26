import Button from "@cire/ui/button";
import { createMemo, For, Show } from "solid-js";

import { dueGroups } from "../lib/budget-figures";
import type { BudgetSnapshot, PaymentRow } from "../lib/budget-store";
import type { VendorRow } from "../lib/vendors-store";
import { SidePanel } from "./Bench";
import { PaymentToGo } from "./BudgetDue";

const SHOWN = 4;

/**
 * What to do about the vendors next, at rest beside their lists: the next
 * payments to them, then those asked for a quote who have not sent one.
 */
export default function VendorsDue(props: {
  vendors: readonly VendorRow[];
  budget: BudgetSnapshot | null;
  /** An amount in the wedding's currency; `null` until it is read. */
  money: ((minor: number) => string) | null;
  nowMs: number;
  canEdit?: boolean;
  onQuote: (vendor: VendorRow) => void;
}) {
  const due = createMemo(() => {
    const byId = new Map(props.vendors.map((vendor) => [vendor.id, vendor]));
    const payee = new Map(
      (props.budget?.items ?? []).map((item) => [item.id, byId.get(item.vendorId ?? "")]),
    );
    return dueGroups(props.budget?.payments ?? [], props.nowMs)
      .flatMap((group) => group.payments)
      .flatMap((payment): { payment: PaymentRow; vendor: VendorRow }[] => {
        const vendor = payee.get(payment.budgetItemId);
        return vendor ? [{ payment, vendor }] : [];
      })
      .slice(0, SHOWN);
  });
  const waiting = createMemo(() =>
    props.vendors.filter(
      ({ status, quotedMinor }) => status === "contacted" && quotedMinor === null,
    ),
  );
  return (
    <SidePanel
      title="Coming up"
      sub={
        due().length + waiting().length === 0
          ? "No payments due, and no quotes to wait for."
          : undefined
      }
    >
      <Show when={due().length > 0 && props.money}>
        {(money) => (
          <section>
            <h4 class="text-text-muted text-ui-sm font-medium">Payments to vendors</h4>
            <ul>
              <For each={due()} keyed={({ payment }) => payment.id}>
                {(row) => (
                  <PaymentToGo
                    payment={row().payment}
                    name={row().vendor.name}
                    money={money()}
                    nowMs={props.nowMs}
                    markLate
                    class="border-border/60"
                  />
                )}
              </For>
            </ul>
          </section>
        )}
      </Show>
      <Show when={waiting().length > 0}>
        <section>
          <h4 class="text-text-muted text-ui-sm font-medium">Waiting for a quote</h4>
          <ul>
            <For each={waiting()} keyed={(vendor) => vendor.id}>
              {(vendor) => (
                <li class="border-border/60 flex items-center gap-3 border-t py-2 first:border-t-0">
                  <span
                    dir="auto"
                    class="text-text text-ui-base min-w-0 flex-1 text-left wrap-anywhere"
                  >
                    {vendor().name}
                  </span>
                  <Show when={props.canEdit}>
                    <Button
                      variant="quiet"
                      size="sm"
                      type="button"
                      aria-label={`Add quote from ${vendor().name}`}
                      onClick={() => props.onQuote(vendor())}
                    >
                      Add quote
                    </Button>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </section>
      </Show>
    </SidePanel>
  );
}
