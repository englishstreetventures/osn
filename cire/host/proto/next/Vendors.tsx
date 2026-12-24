import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import { createMemo, createSignal, For, Show } from "solid-js";

import { parseMinor } from "../../src/lib/money";
import { categoryLabel, SERVICE_CATEGORIES } from "../../src/lib/service-categories";
import { type Vendor, vendor as newVendor, type VendorStatus } from "../data";
import { Bench, createPick, Fold, Head, Ledger, LIST, Panel, Row, Split, TopRow } from "./kit";
import {
  agreed,
  daysTo,
  dueSoonest,
  fresh,
  lateBy,
  lines,
  money,
  moneyInput,
  nextPayment,
  paidOn,
  patchLine,
  patchTask,
  patchVendor,
  priceOf,
  setVendors,
  tasks,
  vendors,
  when,
} from "./state";

const STATUSES: [VendorStatus, string][] = [
  ["researching", "Researching"],
  ["contacted", "Contacted"],
  ["quoted", "Quoted"],
  ["booked", "Booked"],
  ["declined", "Declined"],
];
const TASK_FOR = new Map([
  ["photography", "t7"],
  ["florals", "t12"],
]);
const statusWord = (s: VendorStatus) => STATUSES.find(([k]) => k === s)![1];

export default function Vendors(props: { onBrowse: () => void }) {
  const pick = createPick();
  const [service, setService] = createSignal<string>("venue");
  const [shown, setShown] = createSignal<ReadonlySet<string>>(new Set());

  const services = createMemo(() =>
    SERVICE_CATEGORIES.map((c) => {
      const all = vendors().filter((v) => v.category === c.key);
      const booked = all.filter((v) => v.status === "booked");
      const line = lines().find(
        (l) =>
          l.category === c.key && (booked.some((b) => b.id === l.vendorId) || agreed(l) === null),
      );
      return {
        ...c,
        all,
        booked,
        choosing: all.filter((v) => v.status !== "booked" && v.status !== "declined"),
        line,
      };
    }).filter((s) => s.all.length > 0 || (s.line && agreed(s.line) === null)),
  );
  const booked = () => services().filter((s) => s.booked.length > 0);
  const open = () => {
    const rank = (s: ReturnType<typeof services>[number]) =>
      s.choosing.some((v) => v.quotedMinor !== null) ? 0 : s.choosing.length > 0 ? 1 : 2;
    return services()
      .filter((s) => s.booked.length === 0)
      .toSorted((a, b) => rank(a) - rank(b));
  };
  const summary = (s: ReturnType<typeof services>[number]) => {
    const quotes = s.choosing.flatMap((v) => v.quotedMinor ?? []).toSorted((a, b) => a - b);
    if (quotes.length > 1)
      return `${quotes.length} quotes, ${money(quotes[0]!)} to ${money(quotes.at(-1)!)}`;
    if (quotes.length === 1) return "1 quote";
    return s.choosing.length > 0 ? "No quotes yet" : "Nobody yet";
  };

  const book = (v: Vendor) => {
    const was = v.status;
    patchVendor(v.id, { status: "booked" });
    if (pick.id() !== v.id) pick.open(v.id);
    toast.success(`Booked ${v.name}`, {
      action: { label: "Undo", onClick: () => patchVendor(v.id, { status: was }) },
    });
  };
  const add = (key: string) => {
    setService(key);
    if (pick.id() !== "new") pick.open("new");
  };
  const drop = (v: Vendor) => {
    const kept = vendors();
    pick.close();
    setVendors((all) => all.filter((x) => x.id !== v.id));
    toast.success(`Deleted “${v.name}”`, {
      action: { label: "Undo", onClick: () => setVendors(kept) },
    });
  };
  const picked = () => vendors().find((v) => v.id === pick.id());
  const addForm = () => (
    <AddVendor
      service={service()}
      onAdd={(v) => {
        setVendors((all) => [...all, v]);
        pick.open(v.id);
      }}
    />
  );
  const vendorDue = createMemo(() =>
    dueSoonest().flatMap((p) => {
      const line = lines().find((l) => l.id === p.budgetItemId);
      const v = vendors().find((x) => x.id === line?.vendorId);
      return v ? [{ ...p, vendor: v }] : [];
    }),
  );
  const waiting = () => vendors().filter((v) => v.status === "contacted" && v.quotedMinor === null);

  return (
    <Bench
      label="What is due and vendor details"
      side={
        <Show
          when={pick.pane() && pick.id()}
          fallback={
            <Panel title="Coming up">
              <section>
                <h4 class="text-text-muted text-ui-sm font-medium">Payments to vendors</h4>
                <ul>
                  <For each={vendorDue().slice(0, 4)}>
                    {(p) => (
                      <li class="border-border/60 flex items-baseline gap-3 border-t py-2 first:border-t-0">
                        <span class="min-w-0 flex-1">
                          <span class="text-text text-ui-base leading-ui-snug block">
                            {p.vendor.name}
                          </span>
                          <span
                            class={[
                              "text-ui-sm leading-ui-snug block",
                              daysTo(p.dueAt!) < 0 ? "text-error" : "text-text-muted",
                            ]}
                          >
                            {p.label} · {daysTo(p.dueAt!) < 0 ? lateBy(p.dueAt!) : when(p.dueAt!)}
                          </span>
                        </span>
                        <span class="text-text text-ui-base">{money(p.amountMinor)}</span>
                      </li>
                    )}
                  </For>
                </ul>
              </section>
              <Show when={waiting().length > 0}>
                <section>
                  <h4 class="text-text-muted text-ui-sm font-medium">Waiting for a quote</h4>
                  <ul>
                    <For each={waiting()}>
                      {(v) => (
                        <li class="border-border/60 flex items-center gap-3 border-t py-2 first:border-t-0">
                          <span class="text-text text-ui-base min-w-0 flex-1">{v.name}</span>
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            onClick={() => pick.open(v.id, "quote")}
                          >
                            Add quote
                          </Button>
                        </li>
                      )}
                    </For>
                  </ul>
                </section>
              </Show>
            </Panel>
          }
        >
          <Show
            when={picked()}
            fallback={
              <Panel title="Add a vendor" onClose={pick.close}>
                {addForm()}
              </Panel>
            }
          >
            {(v) => (
              <Panel title={v().name} sub={categoryLabel(v().category)} onClose={pick.close}>
                <VendorDetail vendor={v()} onDelete={() => drop(v())} />
              </Panel>
            )}
          </Show>
        </Show>
      }
    >
      <TopRow
        actions={
          <>
            <Button variant="quiet" size="form" type="button" onClick={() => props.onBrowse()}>
              Find vendors
            </Button>
            <Button
              variant="primary"
              size="form"
              type="button"
              data-pick="new"
              onClick={() => add("venue")}
            >
              Add vendor
            </Button>
          </>
        }
      >
        <p class="text-text text-ui-md">
          <span class="font-medium">
            {booked().length} of {services().length}
          </span>{" "}
          services booked
        </p>
      </TopRow>
      <Show when={!pick.pane() && pick.id() === "new"}>
        <div data-open-form class={cardClass({ padding: "md" })}>
          {addForm()}
        </div>
      </Show>

      <Split
        class="@min-[92rem]/panel:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
        second={
          <Show when={booked().length > 0}>
            <section>
              <Head>Booked</Head>
              <div class={LIST}>
                <For each={booked()} keyed={(s) => s.key}>
                  {(s) => (
                    <Ledger name={s().label}>
                      <ul>
                        <For each={s().booked} keyed={(v) => v.id}>
                          {(v) => {
                            const line = () => lines().find((l) => l.vendorId === v().id);
                            const next = () => (line() ? nextPayment(line()!.id) : undefined);
                            return (
                              <Row
                                id={v().id}
                                pick={pick}
                                title={v().name}
                                meta={
                                  line()
                                    ? `${money(paidOn(line()!.id))} of ${money(priceOf(line()!))} paid`
                                    : "Not in your budget yet"
                                }
                                end={
                                  <Show when={next()}>
                                    {(p) => (
                                      <span class="shrink-0 text-right">
                                        <span class="text-text text-ui-base block">
                                          {money(p().amountMinor)}
                                        </span>
                                        <span
                                          class={[
                                            "text-ui-sm block",
                                            daysTo(p().dueAt!) < 0
                                              ? "text-error"
                                              : "text-text-muted",
                                          ]}
                                        >
                                          {daysTo(p().dueAt!) < 0
                                            ? lateBy(p().dueAt!)
                                            : `due ${when(p().dueAt!)}`}
                                        </span>
                                      </span>
                                    )}
                                  </Show>
                                }
                                detail={() => (
                                  <VendorDetail vendor={v()} onDelete={() => drop(v())} />
                                )}
                              />
                            );
                          }}
                        </For>
                      </ul>
                      <Show when={s().choosing.length > 0}>
                        <Fold
                          name="Others"
                          preview={s()
                            .choosing.map((v) => v.name)
                            .join(", ")}
                          count={s().choosing.length}
                          open={shown().has(s().key)}
                          onToggle={() =>
                            setShown((now) => {
                              const next = new Set(now);
                              if (!next.delete(s().key)) next.add(s().key);
                              return next;
                            })
                          }
                        >
                          <ul>
                            <For each={s().choosing} keyed={(v) => v.id}>
                              {(v) => (
                                <Row
                                  id={v().id}
                                  pick={pick}
                                  title={v().name}
                                  meta={
                                    v().quotedMinor === null
                                      ? statusWord(v().status)
                                      : `Quoted ${money(v().quotedMinor!)}`
                                  }
                                  detail={() => (
                                    <VendorDetail vendor={v()} onDelete={() => drop(v())} />
                                  )}
                                />
                              )}
                            </For>
                          </ul>
                        </Fold>
                      </Show>
                    </Ledger>
                  )}
                </For>
              </div>
            </section>
          </Show>
        }
      >
        <Show when={open().length > 0}>
          <section>
            <Head>Still to book</Head>
            <div class={LIST}>
              <For each={open()} keyed={(s) => s.key}>
                {(s) => (
                  <Ledger name={s().label} note={summary(s())}>
                    <Show
                      when={s().choosing.length > 0}
                      fallback={
                        <div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                          <p class="text-text-muted text-ui-base min-w-40 flex-1">
                            <Show when={s().line}>
                              {(l) => <>{money(priceOf(l()))} set aside in your budget</>}
                            </Show>
                          </p>
                          <span class="flex gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              type="button"
                              onClick={() => props.onBrowse()}
                            >
                              Find one
                            </Button>
                            <Button
                              variant="quiet"
                              size="sm"
                              type="button"
                              onClick={() => add(s().key)}
                            >
                              Add your own
                            </Button>
                          </span>
                        </div>
                      }
                    >
                      <ul class="flex flex-wrap overflow-clip">
                        <For
                          each={s().choosing.toSorted(
                            (a, b) => (a.quotedMinor ?? 9e15) - (b.quotedMinor ?? 9e15),
                          )}
                          keyed={(v) => v.id}
                        >
                          {(v) => (
                            <Candidate
                              vendor={v()}
                              against={s().line?.estimateMinor ?? null}
                              on={pick.id() === v().id}
                              onOpen={() => pick.open(v().id)}
                              onBook={() => book(v())}
                              onQuote={() => pick.open(v().id, "quote")}
                            />
                          )}
                        </For>
                      </ul>
                      <Show when={!pick.pane() && s().choosing.find((v) => v.id === pick.id())}>
                        {(v) => (
                          <div data-open-form class="border-border/60 border-t px-4 py-4">
                            <VendorDetail vendor={v()} onDelete={() => drop(v())} />
                          </div>
                        )}
                      </Show>
                    </Show>
                  </Ledger>
                )}
              </For>
            </div>
          </section>
        </Show>
      </Split>
    </Bench>
  );
}

function Candidate(props: {
  vendor: Vendor;
  against: number | null;
  on: boolean;
  onOpen: () => void;
  onBook: () => void;
  onQuote: () => void;
}) {
  const gap = () =>
    props.vendor.quotedMinor === null || props.against === null
      ? null
      : props.vendor.quotedMinor - props.against;
  return (
    <li
      class={[
        "border-border/60 transition-ui-colors relative -mt-px -ml-px flex grow basis-44 flex-col gap-1 border-t border-l px-4 py-3 duration-(--dur-fast)",
        props.on ? "bg-brand-wash" : "hover:bg-surface/60",
      ]}
    >
      <button
        type="button"
        data-pick={props.vendor.id}
        aria-expanded={props.on ? "true" : "false"}
        onClick={() => props.onOpen()}
        class="text-text text-ui-base leading-ui-snug focus-visible:after:outline-focus cursor-pointer self-start text-left outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2"
      >
        {props.vendor.name}
      </button>
      <Show
        when={props.vendor.quotedMinor !== null}
        fallback={
          <p class="text-text-muted text-ui-sm">{statusWord(props.vendor.status)}, no quote yet</p>
        }
      >
        <p class="text-text text-ui-lg leading-ui-tight font-light">
          {money(props.vendor.quotedMinor!)}
        </p>
        <Show when={gap() !== null}>
          <p class="text-text-muted text-ui-sm leading-ui-snug">
            {gap() === 0
              ? "Matches your estimate"
              : `${money(Math.abs(gap()!))} ${gap()! > 0 ? "over" : "under"} your estimate`}
          </p>
        </Show>
      </Show>
      <Show when={props.vendor.notes}>
        <p class="text-text-muted text-ui-sm leading-ui-snug mt-1">{props.vendor.notes}</p>
      </Show>
      <div class="relative z-1 mt-auto self-start pt-2">
        <Show
          when={props.vendor.quotedMinor !== null}
          fallback={
            <Button variant="quiet" size="sm" type="button" onClick={() => props.onQuote()}>
              Add quote
            </Button>
          }
        >
          <Button
            variant="outline"
            size="sm"
            type="button"
            aria-label={`Book ${props.vendor.name}`}
            onClick={() => props.onBook()}
          >
            Book
          </Button>
        </Show>
      </div>
    </li>
  );
}

function VendorDetail(props: { vendor: Vendor; onDelete: () => void }) {
  const v = () => props.vendor;
  const line = () => lines().find((l) => l.vendorId === v().id);
  const free = () =>
    lines().find((l) => l.category === v().category && l.vendorId === null && agreed(l) === null);
  const open = () =>
    tasks().find((t) => t.id === TASK_FOR.get(v().category) && t.status === "open");
  return (
    <div class="flex flex-col gap-4">
      <Show when={v().status === "booked" && (free() || open())}>
        <section class="border-gold-mark/40 bg-brand-wash rounded-ui-md flex flex-col gap-2 border p-3">
          <p class="text-text text-ui-sm font-medium">Finish the booking</p>
          <Show when={free()}>
            {(l) => (
              <Button
                variant="outline"
                size="sm"
                type="button"
                class="self-start"
                onClick={() =>
                  patchLine(l().id, { vendorId: v().id, quotedMinor: v().quotedMinor })
                }
              >
                Put {money(v().quotedMinor ?? 0)} in the budget
              </Button>
            )}
          </Show>
          <Show when={open()}>
            {(t) => (
              <Button
                variant="outline"
                size="sm"
                type="button"
                class="self-start"
                onClick={() => patchTask(t().id, { status: "done" })}
              >
                Tick “{t().title}”
              </Button>
            )}
          </Show>
        </section>
      </Show>
      <div class="grid grid-cols-2 gap-3 *:min-w-0">
        <Field label="Status">
          {(field) => (
            <Select
              size="form"
              class="w-full"
              {...field}
              value={v().status}
              onChange={(e) =>
                patchVendor(v().id, { status: e.currentTarget.value as VendorStatus })
              }
            >
              <For each={STATUSES}>{([key, label]) => <option value={key}>{label}</option>}</For>
            </Select>
          )}
        </Field>
        <div data-field="quote">
          <Field label="Quote (AUD)">
            {(field) => (
              <Input
                size="form"
                class="w-full"
                {...field}
                type="number"
                min="0"
                value={v().quotedMinor === null ? "" : moneyInput(v().quotedMinor!)}
                onChange={(e) => {
                  const quotedMinor = parseMinor(e.currentTarget.value, "AUD");
                  patchVendor(v().id, {
                    quotedMinor,
                    status:
                      quotedMinor !== null && ["researching", "contacted"].includes(v().status)
                        ? "quoted"
                        : v().status,
                  });
                }}
              />
            )}
          </Field>
        </div>
      </div>
      <dl class="text-ui-base flex flex-col gap-1">
        <Show when={v().contactName}>
          <dd class="text-text">{v().contactName}</dd>
        </Show>
        <Show when={v().email}>
          <dd>
            <a
              class="text-gold-ink underline-offset-4 hover:underline"
              href={`mailto:${v().email}`}
            >
              {v().email}
            </a>
          </dd>
        </Show>
        <Show when={v().phone}>
          <dd>
            <a
              class="text-gold-ink underline-offset-4 hover:underline"
              href={`tel:${v().phone!.replace(/ /g, "")}`}
            >
              {v().phone}
            </a>
          </dd>
        </Show>
      </dl>
      <Show when={line()}>
        {(l) => (
          <p class="text-text-muted text-ui-sm border-border/60 border-t pt-3">
            In the budget as {l().name}: {money(paidOn(l().id))} of {money(priceOf(l()))} paid.
          </p>
        )}
      </Show>
      <Field label="Notes">
        {(field) => (
          <Textarea
            size="form"
            class="w-full"
            rows={3}
            {...field}
            value={v().notes ?? ""}
            onChange={(e) => patchVendor(v().id, { notes: e.currentTarget.value.trim() || null })}
          />
        )}
      </Field>
      <div class="flex flex-wrap gap-2">
        <Show when={v().directoryVendorId}>
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={() => toast("Enquiries stay as they are today")}
          >
            Enquire
          </Button>
        </Show>
        <Button
          variant="quiet"
          size="sm"
          type="button"
          onClick={() => toast("Listing in the directory stays as it is today")}
        >
          List in directory
        </Button>
        <Button variant="quietDanger" size="sm" type="button" onClick={() => props.onDelete()}>
          Delete
        </Button>
      </div>
    </div>
  );
}

function AddVendor(props: { service: string; onAdd: (v: Vendor) => void }) {
  return (
    <form
      class="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const name = String(form.get("name")).trim();
        const quote = parseMinor(String(form.get("quote")), "AUD");
        if (name)
          props.onAdd(
            newVendor(
              fresh(),
              name,
              String(form.get("service")),
              quote === null ? "researching" : "quoted",
              quote,
              null,
            ),
          );
      }}
    >
      <Field label="Name">
        {(field) => (
          <Input
            size="form"
            class="w-full"
            {...field}
            name="name"
            placeholder="Florist, photographer…"
          />
        )}
      </Field>
      <div class="grid grid-cols-2 gap-3">
        <Field label="Service">
          {(field) => (
            <Select size="form" class="w-full" {...field} name="service" value={props.service}>
              <For each={SERVICE_CATEGORIES}>{(c) => <option value={c.key}>{c.label}</option>}</For>
            </Select>
          )}
        </Field>
        <Field label="Quote (AUD)">
          {(field) => (
            <Input size="form" class="w-full" {...field} name="quote" type="number" min="0" />
          )}
        </Field>
      </div>
      <p class="text-text-muted text-ui-sm">
        Contact details and notes come next, once the vendor is on your list.
      </p>
      <Button variant="primary" size="form" type="submit" class="self-start">
        Add vendor
      </Button>
    </form>
  );
}
