import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Select } from "@shared/ui/ui/select";
import { createMemo, createSignal, For, Show } from "solid-js";

import { parseMinor } from "../../src/lib/money";
import { categoryLabel, SERVICE_CATEGORIES } from "../../src/lib/service-categories";
import { type Line, line as newLine, type Payment, rsvps } from "../data";
import { Bench, createPick, FieldSlot, Head, Ledger, LIST, Panel, Row, TopRow } from "./kit";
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
  patchPayment,
  paymentsOf,
  priceOf,
  setLines,
  setPayments,
  setTotal,
  total,
  vendors,
  when,
} from "./state";

const HATCH = {
  "background-image":
    "repeating-linear-gradient(135deg, var(--gold-mark) 0 2px, transparent 2px 6px)",
};
const DOTS = {
  "background-image": "radial-gradient(var(--gold-mark) 1px, transparent 1.2px)",
  "background-size": "5px 5px",
};

export default function Budget() {
  const pick = createPick();
  const sums = createMemo(() => {
    let paid = 0;
    let toPay = 0;
    let guess = 0;
    for (const l of lines()) {
      const done = paidOn(l.id);
      const price = agreed(l);
      paid += done;
      if (price === null) guess += Math.max(0, (l.estimateMinor ?? 0) - done);
      else toPay += Math.max(0, price - done);
    }
    return { paid, toPay, guess, left: total() - paid - toPay - guess };
  });
  const span = () => Math.max(total(), sums().paid + sums().toPay + sums().guess);
  const groups = createMemo(() =>
    SERVICE_CATEGORIES.map((c) => ({
      ...c,
      lines: lines().filter((l) => l.category === c.key),
    })).filter((g) => g.lines.length > 0),
  );
  const halves = createMemo(() => {
    const all = groups();
    const rows = all.reduce((n, g) => n + g.lines.length, 0);
    let seen = 0;
    const cut = all.findIndex((g) => (seen += g.lines.length) >= rows / 2) + 1;
    return [all.slice(0, cut), all.slice(cut)].filter((half) => half.length > 0);
  });
  const markPaid = (p: Payment) => {
    patchPayment(p.id, { paidAt: Date.now() });
    toast.success(`${money(p.amountMinor)} marked paid`, {
      action: { label: "Undo", onClick: () => patchPayment(p.id, { paidAt: null }) },
    });
  };
  const lineOf = (id: string) => lines().find((l) => l.id === id);
  const due = createMemo(() => {
    const all = dueSoonest();
    return [
      { key: "late", label: "Overdue", rows: all.filter((p) => p.dueAt && daysTo(p.dueAt) < 0) },
      {
        key: "soon",
        label: "Next 30 days",
        rows: all.filter((p) => p.dueAt && daysTo(p.dueAt) >= 0 && daysTo(p.dueAt) <= 30),
      },
      { key: "later", label: "Later", rows: all.filter((p) => !p.dueAt || daysTo(p.dueAt) > 30) },
    ].filter((g) => g.rows.length > 0);
  });
  const sumOf = (rows: Payment[]) => rows.reduce((s, p) => s + p.amountMinor, 0);
  const [editing, setEditing] = createSignal(false);
  const [later, setLater] = createSignal(false);

  const FIGURES = [
    {
      label: "Paid",
      value: () => sums().paid,
      note: "gone from your account",
      style: { "background-color": "var(--gold-mark)" },
    },
    {
      label: "Agreed",
      value: () => sums().toPay,
      note: "quoted or final, still to pay",
      style: HATCH,
    },
    {
      label: "Estimated",
      value: () => sums().guess,
      note: "your guess, no quote yet",
      style: DOTS,
    },
  ];

  const detail = (l: () => Line) => (
    <LineDetail
      line={l()}
      onDelete={() => {
        const kept = lines();
        const name = l().name;
        pick.close();
        setLines((all) => all.filter((x) => x.id !== l().id));
        toast.success(`Deleted “${name}”`, {
          action: { label: "Undo", onClick: () => setLines(kept) },
        });
      }}
    />
  );
  const dueRow = (p: Payment) => (
    <li class="border-border/60 flex items-center gap-3 border-t py-2 first:border-t-0">
      <span class="min-w-0 flex-1">
        <span class="text-text text-ui-base leading-ui-snug block">
          {lineOf(p.budgetItemId)?.name}
        </span>
        <span class="text-text-muted text-ui-sm leading-ui-snug block">
          {p.label} ·{" "}
          {p.dueAt ? (daysTo(p.dueAt) < 0 ? lateBy(p.dueAt) : when(p.dueAt)) : "no date"}
        </span>
      </span>
      <span class="text-text text-ui-base">{money(p.amountMinor)}</span>
      <Show when={!p.dueAt || daysTo(p.dueAt) <= 30}>
        <Button
          variant="outline"
          size="sm"
          type="button"
          aria-label={`Mark ${p.label} for ${lineOf(p.budgetItemId)?.name} paid`}
          onClick={() => markPaid(p)}
        >
          Mark paid
        </Button>
      </Show>
    </li>
  );
  const picked = () => lineOf(pick.id() ?? "");
  const addForm = () => (
    <AddLine
      onAdd={(l) => {
        setLines((all) => [...all, l]);
        pick.open(l.id);
      }}
    />
  );

  return (
    <div class="short:gap-4 flex flex-col gap-8">
      <section aria-label="Budget so far" class={`${cardClass({ padding: "md" })} gap-4`}>
        <div class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <p class="text-text text-ui-md">
            <Show
              when={sums().left >= 0}
              fallback={
                <span class="text-error font-medium">
                  {money(-sums().left)} over your {money(total())}
                </span>
              }
            >
              <span class="font-medium">{money(sums().left)}</span> left of your{" "}
              <span>{money(total())}</span>
            </Show>
          </p>
          <Show
            when={editing()}
            fallback={
              <Button variant="link" type="button" onClick={() => setEditing(true)}>
                Change the total
              </Button>
            }
          >
            <form
              class="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const minor = parseMinor(String(new FormData(e.currentTarget).get("total")), "AUD");
                if (minor !== null) setTotal(minor);
                setEditing(false);
              }}
            >
              <Field label="Total budget (AUD)" class="w-36">
                {(field) => (
                  <Input
                    size="form"
                    {...field}
                    name="total"
                    type="number"
                    min="0"
                    value={moneyInput(total())}
                  />
                )}
              </Field>
              <Button variant="primary" size="form" type="submit">
                Save
              </Button>
            </form>
          </Show>
        </div>
        <div
          class="border-border-strong bg-surface-sunk rounded-ui-pill flex h-4 overflow-clip border"
          role="img"
          aria-label={`Paid ${money(sums().paid)}, agreed ${money(sums().toPay)}, estimated ${money(sums().guess)} of ${money(total())}`}
        >
          <For each={FIGURES}>
            {(f) => (
              <div
                class="border-border-strong h-full border-r transition-[width] duration-(--dur-slow) ease-(--ease-in-out)"
                style={{ width: `${(f.value() / span()) * 100}%`, ...f.style }}
              />
            )}
          </For>
        </div>
        <dl class="grid grid-cols-1 gap-x-6 gap-y-3 @md/panel:grid-cols-3">
          <For each={FIGURES}>
            {(f) => (
              <div class="flex items-baseline justify-between gap-3 @md/panel:block">
                <dt class="text-text text-ui-sm flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    class="border-border-strong rounded-hair size-3 shrink-0 border"
                    style={f.style}
                  />
                  {f.label}
                </dt>
                <dd>
                  <span class="text-text text-ui-lg @md/panel:text-ui-xl leading-ui-tight font-light">
                    {money(f.value())}
                  </span>
                  <span class="text-text-muted text-ui-sm short:hidden hidden @md/panel:block">
                    {f.note}
                  </span>
                </dd>
              </div>
            )}
          </For>
        </dl>
      </section>

      <Bench
        lead
        label="Payments and details"
        side={
          <Show
            when={pick.pane() && pick.id()}
            fallback={
              <Panel title="Payments due" sub={`${money(sumOf(dueSoonest()))} still to go out`}>
                <For each={due()}>
                  {(g) => (
                    <section
                      class={g.key === "late" ? "bg-error/10 rounded-ui-md -mx-3 px-3 py-2.5" : ""}
                    >
                      <h4
                        class={[
                          "text-ui-sm flex justify-between gap-3 font-medium",
                          g.key === "late" ? "text-error" : "text-text-muted",
                        ]}
                      >
                        {g.label}
                        <span>{money(sumOf(g.rows))}</span>
                      </h4>
                      <Show
                        when={g.key !== "later" || pick.pane() || later()}
                        fallback={
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            class="mt-2"
                            onClick={() => setLater(true)}
                          >
                            Show {g.rows.length} more
                          </Button>
                        }
                      >
                        <ul>
                          <For each={g.rows}>{dueRow}</For>
                        </ul>
                      </Show>
                    </section>
                  )}
                </For>
              </Panel>
            }
          >
            <Show
              when={picked()}
              fallback={
                <Panel title="Add an item" onClose={pick.close}>
                  {addForm()}
                </Panel>
              }
            >
              {(l) => (
                <Panel title={l().name} sub={categoryLabel(l().category)} onClose={pick.close}>
                  {detail(l)}
                </Panel>
              )}
            </Show>
          </Show>
        }
      >
        <div>
          <TopRow
            actions={
              <Button
                variant="primary"
                size="form"
                type="button"
                data-pick="new"
                onClick={() => pick.open("new")}
              >
                Add item
              </Button>
            }
          >
            <h3 class="text-text text-ui-md font-medium">Where it goes</h3>
          </TopRow>
          <Show when={!pick.pane() && pick.id() === "new"}>
            <div data-open-form class={`${cardClass({ padding: "md" })} mt-3`}>
              {addForm()}
            </div>
          </Show>
          <div class={`${LIST} mt-3 grid @min-[92rem]/panel:grid-cols-2`}>
            <For each={halves()} keyed={false}>
              {(half) => (
                <div class="border-border/60 @container/list min-w-0 not-first:border-t @min-[92rem]/panel:not-first:border-t-0 @min-[92rem]/panel:not-first:border-l">
                  <For each={half()} keyed={(g) => g.key}>
                    {(g) => (
                      <Ledger
                        name={g().label}
                        note={
                          g().lines.length > 1
                            ? money(g().lines.reduce((s, l) => s + priceOf(l), 0))
                            : undefined
                        }
                      >
                        <ul>
                          <For each={g().lines} keyed={(l) => l.id}>
                            {(l) => {
                              const next = () => nextPayment(l().id);
                              const vendor = () => vendors().find((v) => v.id === l().vendorId);
                              const settled = () =>
                                agreed(l()) !== null && paidOn(l().id) >= priceOf(l());
                              const meta = () =>
                                [
                                  vendor()?.name,
                                  settled()
                                    ? "Paid in full"
                                    : next()
                                      ? `${money(next()!.amountMinor)} ${next()!.dueAt && daysTo(next()!.dueAt!) < 0 ? lateBy(next()!.dueAt!) : `due ${when(next()!.dueAt!)}`}`
                                      : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ");
                              return (
                                <Row
                                  id={l().id}
                                  pick={pick}
                                  title={l().name}
                                  meta={meta() || undefined}
                                  end={
                                    <span class="shrink-0 text-right">
                                      <span
                                        class={[
                                          "text-ui-base block",
                                          agreed(l()) === null ? "text-text-muted" : "text-text",
                                        ]}
                                      >
                                        {money(priceOf(l()))}
                                      </span>
                                      <span class="text-text-muted text-ui-sm block">
                                        {l().actualMinor !== null
                                          ? "final"
                                          : l().quotedMinor !== null
                                            ? "quote"
                                            : "estimate"}
                                      </span>
                                    </span>
                                  }
                                  detail={() => detail(l)}
                                />
                              );
                            }}
                          </For>
                        </ul>
                      </Ledger>
                    )}
                  </For>
                </div>
              )}
            </For>
          </div>
        </div>
      </Bench>
    </div>
  );
}

function LineDetail(props: { line: Line; onDelete: () => void }) {
  const save =
    (field: "estimateMinor" | "quotedMinor" | "actualMinor") =>
    (e: Event & { currentTarget: HTMLInputElement }) => {
      const raw = e.currentTarget.value;
      patchLine(props.line.id, { [field]: raw.trim() === "" ? null : parseMinor(raw, "AUD") });
    };
  const mine = () => paymentsOf(props.line.id);
  const unscheduled = () => priceOf(props.line) - mine().reduce((s, p) => s + p.amountMinor, 0);
  const heads = () => {
    const r = rsvps.events.find((e) => e.id === "evt_reception")!;
    return { expected: r.invited - r.declined, confirmed: r.attending };
  };
  const perHead = (unitPriceMinor: number | null) =>
    patchLine(props.line.id, {
      unitPriceMinor,
      estimateMinor:
        unitPriceMinor === null ? props.line.estimateMinor : unitPriceMinor * heads().expected,
    });
  const MONEY = [
    ["estimateMinor", "Estimate"],
    ["quotedMinor", "Quote"],
    ["actualMinor", "Final price"],
  ] as const;
  return (
    <div class="flex flex-col gap-5">
      <div class="grid grid-cols-3 gap-3 *:min-w-0">
        <For each={MONEY}>
          {([key, label]) => (
            <Field label={label}>
              {(field) => (
                <Input
                  size="form"
                  class="w-full"
                  {...field}
                  type="number"
                  min="0"
                  value={props.line[key] === null ? "" : moneyInput(props.line[key]!)}
                  onChange={save(key)}
                />
              )}
            </Field>
          )}
        </For>
      </div>
      <div class="flex flex-col gap-3">
        <Checkbox
          box="native"
          label="Priced per head"
          checked={props.line.unitPriceMinor !== null}
          onChange={() =>
            perHead(
              props.line.unitPriceMinor === null
                ? Math.round((props.line.estimateMinor ?? 0) / heads().expected / 100) * 100
                : null,
            )
          }
        />
        <Show when={props.line.unitPriceMinor !== null}>
          <div class="flex items-end gap-3">
            <Field label="Each" class="w-24">
              {(field) => (
                <Input
                  size="form"
                  class="w-full"
                  {...field}
                  type="number"
                  min="0"
                  value={moneyInput(props.line.unitPriceMinor ?? 0)}
                  onChange={(e) => perHead(parseMinor(e.currentTarget.value, "AUD") ?? 0)}
                />
              )}
            </Field>
            <p class="text-text-muted text-ui-sm leading-ui-snug pb-1">
              for {heads().expected} guests at the reception, {heads().confirmed} of them confirmed
            </p>
          </div>
        </Show>
      </div>
      <Field label="Vendor">
        {(field) => (
          <Select
            size="form"
            class="w-full"
            {...field}
            value={props.line.vendorId ?? ""}
            onChange={(e) => patchLine(props.line.id, { vendorId: e.currentTarget.value || null })}
          >
            <option value="">No vendor</option>
            <For each={vendors()}>{(v) => <option value={v.id}>{v.name}</option>}</For>
          </Select>
        )}
      </Field>
      <section class="flex flex-col gap-2">
        <Head end={unscheduled() > 0 ? `${money(unscheduled())} has no date` : undefined}>
          Payments
        </Head>
        <ul>
          <For each={mine()}>
            {(p) => (
              <li class="border-border/60 flex items-center gap-3 border-t py-2 first:border-t-0">
                <Checkbox
                  box="native"
                  aria-label={`${p.label} paid`}
                  checked={p.paidAt !== null}
                  onChange={() => patchPayment(p.id, { paidAt: p.paidAt ? null : Date.now() })}
                />
                <span class="text-text text-ui-base leading-ui-snug min-w-0 flex-1">
                  {p.label}
                  <span
                    class={[
                      "text-ui-sm block",
                      !p.paidAt && p.dueAt && daysTo(p.dueAt) < 0
                        ? "text-error"
                        : "text-text-muted",
                    ]}
                  >
                    {p.paidAt
                      ? "Paid"
                      : p.dueAt
                        ? daysTo(p.dueAt) < 0
                          ? lateBy(p.dueAt)
                          : `Due ${when(p.dueAt)}`
                        : "No date"}
                  </span>
                </span>
                <span class="text-text text-ui-base">{money(p.amountMinor)}</span>
                <Button
                  variant="bareDanger"
                  type="button"
                  aria-label={`Delete ${p.label}`}
                  onClick={() => setPayments((all) => all.filter((x) => x.id !== p.id))}
                >
                  ✕
                </Button>
              </li>
            )}
          </For>
        </ul>
        <form
          class="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const amountMinor = parseMinor(String(form.get("amount")), "AUD");
            const label = String(form.get("label")).trim();
            if (!label || amountMinor === null) return;
            setPayments((all) => [
              ...all,
              {
                id: fresh(),
                budgetItemId: props.line.id,
                label,
                amountMinor,
                dueAt: String(form.get("due")) || null,
                paidAt: null,
                createdAt: 1,
              },
            ]);
            e.currentTarget.reset();
          }}
        >
          <Field label="Payment" class="min-w-24 flex-1">
            {(field) => (
              <Input size="form" class="w-full" {...field} name="label" placeholder="Balance" />
            )}
          </Field>
          <Field label="Amount" class="w-24">
            {(field) => (
              <Input size="form" class="w-full" {...field} name="amount" type="number" min="0" />
            )}
          </Field>
          <Field label="Due" class="w-36">
            {(field) => <Input size="form" class="w-full" {...field} name="due" type="date" />}
          </Field>
          <Button variant="outline" size="form" type="submit">
            Add
          </Button>
        </form>
      </section>
      <Button
        variant="quietDanger"
        size="sm"
        type="button"
        class="self-start"
        onClick={() => props.onDelete()}
      >
        Delete item
      </Button>
    </div>
  );
}

function AddLine(props: { onAdd: (l: Line) => void }) {
  return (
    <form
      class="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const name = String(form.get("name")).trim();
        if (name)
          props.onAdd(
            newLine(
              fresh(),
              String(form.get("category")),
              name,
              parseMinor(String(form.get("estimate")), "AUD"),
            ),
          );
      }}
    >
      <FieldSlot name="new-line">
        <Field label="Item">
          {(field) => (
            <Input
              size="form"
              class="w-full"
              {...field}
              name="name"
              placeholder="Caterer, venue, band…"
            />
          )}
        </Field>
      </FieldSlot>
      <div class="grid grid-cols-2 gap-3">
        <Field label="Service">
          {(field) => (
            <Select size="form" class="w-full" {...field} name="category">
              <For each={SERVICE_CATEGORIES}>{(c) => <option value={c.key}>{c.label}</option>}</For>
            </Select>
          )}
        </Field>
        <Field label="Estimate">
          {(field) => (
            <Input size="form" class="w-full" {...field} name="estimate" type="number" min="0" />
          )}
        </Field>
      </div>
      <Button variant="primary" size="form" type="submit" class="self-start">
        Add item
      </Button>
    </form>
  );
}
