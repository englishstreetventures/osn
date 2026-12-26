import Button, { buttonClass } from "@cire/ui/button";
import { cardBoxClass } from "@cire/ui/card";
import Reveal from "@cire/ui/reveal";
import type { JSX } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";

import { budgetFigures, dueGroups } from "../lib/budget-figures";
import { type BudgetItemRow, type BudgetSnapshot, paymentsByLine } from "../lib/budget-store";
import { dueWords } from "../lib/due-dates";
import { followInApp, type InAppLink } from "../lib/link-click";
import { estimateFor, quoteWords, type VendorService } from "../lib/vendor-services";
import { statusWord } from "../lib/vendor-words";
import { vendorKey } from "../lib/vendor-writes";
import type { VendorRow } from "../lib/vendors-store";
import { PickedHere, PickRow, type PickState } from "./Bench";
import Fold from "./Fold";
import VendorTile, { BookButton, isBookable } from "./VendorTile";

/** What the lists of services read, and what they ask the page to do. */
export interface ServiceDesk {
  pick: PickState;
  /** The vendor as they are now. A list may hold the open one where they were. */
  now: (vendor: VendorRow) => VendorRow;
  /** `null` until it is read, or where it could not be. */
  budget: BudgetSnapshot | null;
  linesOf: (vendorId: string) => readonly BudgetItemRow[];
  /** An amount in the wedding's currency; `null` until it is read. */
  money: ((minor: number) => string) | null;
  nowMs: number;
  canEdit?: boolean;
  isUnfolded: (service: string) => boolean;
  onFold: (service: string) => void;
  onBook: (vendor: VendorRow, click: MouseEvent) => void;
  onQuote: (vendor: VendorRow) => void;
}

const LIST = `${cardBoxClass()} @container/list overflow-clip`;

function Head(props: { children: JSX.Element }) {
  return <h3 class="text-text text-ui-md mb-2 font-medium">{props.children}</h3>;
}

function Ledger(props: { name: string; note?: string; children: JSX.Element }) {
  return (
    <section class="bench-group border-border/60 border-t first:border-t-0">
      <div class="px-4 pt-3 pb-1 @lg/list:py-3">
        <h4 class="text-text text-ui-sm leading-ui-snug font-medium">{props.name}</h4>
        <Show when={props.note}>
          <p class="text-text-muted text-ui-sm leading-ui-snug">{props.note}</p>
        </Show>
      </div>
      <div class="min-w-0">{props.children}</div>
    </section>
  );
}

const namesOf = (vendors: readonly VendorRow[]) => vendors.map(({ name }) => name).join(", ");

function Folded(props: {
  service: VendorService;
  name: string;
  vendors: VendorRow[];
  desk: ServiceDesk;
}) {
  const row = (listed: () => VendorRow) => {
    const vendor = () => props.desk.now(listed());
    const quote = () => {
      const { quotedMinor } = vendor();
      return quotedMinor === null || !props.desk.money ? null : props.desk.money(quotedMinor);
    };
    const meta = () => {
      const { status } = vendor();
      const amount = quote();
      if (amount === null) return statusWord(status);
      return status === "quoted" ? `Quoted ${amount}` : `${statusWord(status)} · quoted ${amount}`;
    };
    return (
      <PickRow
        id={vendor().id}
        pick={props.desk.pick}
        name={vendor().name}
        undoKey={vendorKey(vendor().id)}
        meta={meta()}
        end={
          props.desk.canEdit && props.desk.money && isBookable(vendor()) ? (
            <span class="relative z-1 shrink-0" data-vendor={vendor().id}>
              <BookButton
                vendor={vendor()}
                onBook={(click) => props.desk.onBook(vendor(), click)}
              />
            </span>
          ) : undefined
        }
      />
    );
  };
  return (
    <Show when={props.vendors.length > 0}>
      <Fold
        id={props.service.key}
        as="h5"
        name={props.name}
        preview={namesOf(props.vendors)}
        count={props.vendors.length}
        counts={props.vendors.length === 1 ? "vendor" : "vendors"}
        open={props.desk.isUnfolded(props.service.key)}
        onToggle={() => props.desk.onFold(props.service.key)}
      >
        <ul>
          <For each={props.vendors} keyed={(vendor) => vendor.id}>
            {(vendor) => row(vendor)}
          </For>
        </ul>
      </Fold>
    </Show>
  );
}

function NobodyYet(props: {
  service: VendorService;
  setAside: string | null;
  canEdit?: boolean;
  browse?: InAppLink;
  onAdd: () => void;
}) {
  const words = () => {
    if (props.setAside) return `${props.setAside} set aside in your budget`;
    return props.service.free.length > 0 ? "In your budget, with no price yet" : "";
  };
  return (
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <Show when={words()}>{(said) => <p class="text-text-muted text-ui-base">{said()}</p>}</Show>
      <Show when={props.canEdit}>
        <span class="flex flex-wrap gap-2 @lg/list:ml-auto">
          <Show when={props.browse}>
            {(browse) => (
              <a
                href={browse().href}
                class={buttonClass({ variant: "outline", size: "sm" })}
                onClick={(e) => followInApp(browse())(e)}
              >
                Find one
                <span class="sr-only"> for {props.service.label}</span>
              </a>
            )}
          </Show>
          <Button variant="quiet" size="sm" type="button" onClick={() => props.onAdd()}>
            Add your own
            <span class="sr-only"> for {props.service.label}</span>
          </Button>
        </span>
      </Show>
    </div>
  );
}

/** The services with nobody booked, each with its candidates side by side. */
export function StillToBook(props: {
  services: VendorService[];
  /** The same service as its vendors are now, for the words beside its name. */
  serviceNow: (key: string) => VendorService | undefined;
  desk: ServiceDesk;
  browse?: InAppLink;
  /** Add a vendor of this service. */
  onAdd: (service: string) => void;
}) {
  const note = (service: VendorService) => {
    const now = props.serviceNow(service.key);
    if (now && now.booked.length > 0) return "Booked";
    return quoteWords(now ?? { choosing: [] }, (minor) => props.desk.money?.(minor) ?? "");
  };
  const setAside = (service: VendorService) => {
    const { budget, money } = props.desk;
    if (!budget || !money) return null;
    const { lines } = budgetFigures(budget, () => false);
    const sum = service.free.reduce((total, { id }) => total + (lines.get(id)?.cost ?? 0), 0);
    return sum === 0 ? null : money(sum);
  };
  const openIn = (service: VendorService) => {
    if (props.desk.pick.pane()) return undefined;
    const open = service.choosing.find(({ id }) => id === props.desk.pick.id());
    return open && props.desk.now(open);
  };
  return (
    <section class="min-w-0" data-testid="vendors-open">
      <Head>Still to book</Head>
      <div class={LIST}>
        <For each={props.services} keyed={(service) => service.key}>
          {(service) => (
            <Ledger name={service().label} note={note(service())}>
              <Show
                when={service().choosing.length > 0}
                fallback={
                  <NobodyYet
                    service={service()}
                    setAside={setAside(service())}
                    canEdit={props.desk.canEdit}
                    browse={props.browse}
                    onAdd={() => props.onAdd(service().key)}
                  />
                }
              >
                <ul class="flex flex-wrap overflow-clip">
                  <For each={service().choosing} keyed={(vendor) => vendor.id}>
                    {(listed) => {
                      const vendor = () => props.desk.now(listed());
                      return (
                        <VendorTile
                          vendor={vendor()}
                          pick={props.desk.pick}
                          estimateMinor={estimateFor(vendor(), props.desk.budget)}
                          money={props.desk.money}
                          canEdit={props.desk.canEdit}
                          onBook={(click) => props.desk.onBook(vendor(), click)}
                          onQuote={() => props.desk.onQuote(vendor())}
                        />
                      );
                    }}
                  </For>
                </ul>
                <div class="px-4">
                  <Reveal when={openIn(service()) !== undefined}>
                    <div class="border-border/60 flex flex-col gap-3 border-t py-4">
                      <Show when={service().choosing.length > 1 && openIn(service())}>
                        {(vendor) => (
                          <h5
                            dir="auto"
                            class="font-display text-text text-ui-lg leading-ui-tight text-left font-light wrap-anywhere"
                          >
                            {vendor().name}
                          </h5>
                        )}
                      </Show>
                      <PickedHere pick={props.desk.pick} />
                    </div>
                  </Reveal>
                </div>
              </Show>
              <Folded
                service={service()}
                name="Declined"
                vendors={service().declined}
                desk={props.desk}
              />
            </Ledger>
          )}
        </For>
      </div>
    </section>
  );
}

/** The services with a vendor booked: what each has been paid, and what is due next. */
export function BookedServices(props: { services: VendorService[]; desk: ServiceDesk }) {
  const figures = createMemo(
    () => props.desk.budget && budgetFigures(props.desk.budget, () => true).lines,
  );
  const payments = createMemo(() => paymentsByLine(props.desk.budget?.payments ?? []));

  const paidWords = (vendor: VendorRow) => {
    const { money } = props.desk;
    const lines = props.desk.linesOf(vendor.id).flatMap(({ id }) => figures()?.get(id) ?? []);
    if (vendor.status !== "booked") return statusWord(vendor.status);
    if (!figures() || !money) return undefined;
    if (lines.length === 0) return "Not in your budget yet";
    const cost = lines.reduce((sum, line) => sum + line.cost, 0);
    const paid = lines.reduce((sum, line) => sum + line.paid, 0);
    if (cost === 0) return "In your budget, with no price yet";
    return paid >= cost ? `${money(cost)}, paid in full` : `${money(paid)} of ${money(cost)} paid`;
  };
  const nextOf = (vendor: VendorRow) => {
    const { money, nowMs } = props.desk;
    const theirs = props.desk.linesOf(vendor.id).flatMap(({ id }) => payments().get(id) ?? []);
    const next = dueGroups(theirs, nowMs)[0]?.payments[0];
    if (!next || !money) return undefined;
    const due = dueWords(next.dueAt, nowMs);
    const when = due.text === null ? "no date" : due.late ? due.text : `due ${due.text}`;
    return { amount: money(next.amountMinor), when, late: due.late };
  };

  return (
    <section class="min-w-0" data-testid="vendors-booked">
      <Head>Booked</Head>
      <div class={LIST}>
        <For each={props.services} keyed={(service) => service.key}>
          {(service) => (
            <Ledger name={service().label}>
              <ul>
                <For each={service().booked} keyed={(vendor) => vendor.id}>
                  {(listed) => {
                    const vendor = () => props.desk.now(listed());
                    return (
                      <PickRow
                        id={vendor().id}
                        pick={props.desk.pick}
                        name={vendor().name}
                        undoKey={vendorKey(vendor().id)}
                        meta={paidWords(vendor())}
                        end={
                          <Show when={nextOf(vendor())}>
                            {(next) => (
                              <span class="shrink-0 text-right">
                                <span class="text-text text-ui-base block">{next().amount}</span>
                                <span
                                  class={[
                                    "text-ui-sm block",
                                    next().late ? "text-error" : "text-text-muted",
                                  ]}
                                >
                                  {next().when}
                                </span>
                              </span>
                            )}
                          </Show>
                        }
                      />
                    );
                  }}
                </For>
              </ul>
              <Folded
                service={service()}
                name="Others"
                vendors={[...service().choosing, ...service().declined]}
                desk={props.desk}
              />
            </Ledger>
          )}
        </For>
      </div>
    </section>
  );
}
