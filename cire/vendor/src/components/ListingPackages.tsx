import { CURRENCY_CODES, currencyOf } from "@cire/places";
import Button from "@cire/ui/button";
import ReorderControls from "@cire/ui/reorder-controls";
import {
  closestCenter,
  createSortable,
  createSortableList,
  DragDropProvider,
  DragDropSensors,
  maybeTransformStyle,
  SortableProvider,
  useDragDropContext,
} from "@shared/sortable";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import { type Accessor, createSignal, flush, For, Show, untrack } from "solid-js";

import {
  amountText,
  belowSmallestUnitError,
  exampleAmount,
  formatMinor,
  parseMinor,
  tooManyDecimals,
} from "../lib/money";
import { haptic } from "../lib/touch-feedback";
import type { ListingPackage, PriceKind } from "../lib/vendor-store";
import Required from "./Required";

const MAX_PACKAGES = 6;

const MAX_AMOUNT = 9_000_000_000_000;

const KINDS = [
  { value: "from", label: "From" },
  { value: "per_person", label: "Per person" },
  { value: "fixed", label: "Fixed price" },
] as const satisfies readonly { value: PriceKind; label: string }[];

/** A package's price in words: "From A$1,200.00", "A$95.00 per person", or the amount alone. */
export function priceWords(price: NonNullable<ListingPackage["price"]>): string {
  const amount = formatMinor(price.amountMinor, price.currency);
  if (price.kind === "from") return `From ${amount}`;
  return price.kind === "per_person" ? `${amount} per person` : amount;
}

function regionsCurrency(): string {
  try {
    const { region } = new Intl.Locale(navigator.language);
    return (region === undefined ? null : currencyOf(region)) ?? "AUD";
  } catch {
    return "AUD";
  }
}

interface Draft {
  id: string;
  name: Accessor<string>;
  setName: (next: string) => void;
  description: Accessor<string>;
  setDescription: (next: string) => void;
  kind: Accessor<PriceKind | "">;
  setKind: (next: PriceKind | "") => void;
  amount: Accessor<string>;
  setAmount: (next: string) => void;
}

let drafts = 0;

function draftOf(from: ListingPackage | null): Draft {
  const [name, setName] = createSignal(from?.name ?? "");
  const [description, setDescription] = createSignal(from?.description ?? "");
  const [kind, setKind] = createSignal<PriceKind | "">(from?.price?.kind ?? "");
  const [amount, setAmount] = createSignal(
    from?.price ? amountText(from.price.amountMinor, from.price.currency) : "",
  );
  return {
    id: `package-${++drafts}`,
    name,
    setName,
    description,
    setDescription,
    kind,
    setKind,
    amount,
    setAmount,
  };
}

function amountError(text: string, currency: string): string | null {
  if (text.trim() === "") return "Write a price, or choose “No price”.";
  const minor = parseMinor(text, currency);
  if (minor !== null && minor > MAX_AMOUNT) return "That price is too high.";
  if (minor !== null && !tooManyDecimals(text, currency)) return null;
  return (
    belowSmallestUnitError(text, currency) ??
    `Write the price like ${exampleAmount(currency)}, with no commas or symbols.`
  );
}

const same = (a: readonly ListingPackage[], b: readonly ListingPackage[]) => {
  const words = (all: readonly ListingPackage[]) =>
    JSON.stringify(
      all.map(({ name, description, price }) => [
        name,
        description,
        price && [price.amountMinor, price.currency, price.kind],
      ]),
    );
  return words(a) === words(b);
};

/** A listing's packages as the form holds them, typed and not yet saved. */
export interface PackageDrafts {
  readonly rows: Accessor<readonly Draft[]>;
  readonly currency: Accessor<string>;
  readonly setCurrency: (next: string) => void;
  /** A save was asked for, so what is missing or wrong says so beside its field. */
  readonly checked: Accessor<boolean>;
  readonly add: () => Draft;
  readonly remove: (id: string) => void;
  readonly move: (from: number, to: number) => void;
  /**
   * What a save sends: `null` when a name is missing or an amount cannot be
   * read, and `undefined`, which leaves the saved ones alone, while no answer
   * of the API's has carried packages and none has been written here.
   */
  readonly read: () => ListingPackage[] | null | undefined;
  /** Take the packages a save answered with, unless the form has moved on from what was sent. */
  readonly take: (
    answer: readonly ListingPackage[] | undefined,
    sent: readonly ListingPackage[] | undefined,
  ) => void;
}

export function createPackageDrafts(from: readonly ListingPackage[] | undefined): PackageDrafts {
  let known = from !== undefined;
  const saved = from?.find(({ price }) => price !== null)?.price?.currency;
  const [rows, setRows] = createSignal<readonly Draft[]>((from ?? []).map(draftOf));
  const [currency, setCurrency] = createSignal(saved ?? regionsCurrency());
  const [checked, setChecked] = createSignal(false);

  const read = (): ListingPackage[] | null | undefined => {
    const all = rows();
    if (!known && all.length === 0) return undefined;
    const packages: ListingPackage[] = [];
    for (const row of all) {
      const name = row.name().trim();
      const kind = row.kind();
      if (name === "") return null;
      if (kind !== "" && amountError(row.amount(), currency()) !== null) return null;
      packages.push({
        name,
        description: row.description().trim() || null,
        price:
          kind === ""
            ? null
            : { amountMinor: parseMinor(row.amount(), currency())!, currency: currency(), kind },
      });
    }
    return packages;
  };

  return {
    rows,
    currency,
    setCurrency,
    checked,
    add: () => {
      const row = draftOf(null);
      setRows((now) => [...now, row]);
      return row;
    },
    remove: (id) => setRows((now) => now.filter((row) => row.id !== id)),
    move: (at, to) =>
      setRows((now) => {
        const next = [...now];
        next.splice(to, 0, ...next.splice(at, 1));
        return next;
      }),
    read: () => {
      const packages = read();
      setChecked(packages === null);
      return packages;
    },
    take: (answer, sent) => {
      if (answer === undefined) return;
      known = true;
      const now = read();
      if (now === null || !same(now ?? [], sent ?? []) || same(answer, sent ?? [])) return;
      setRows(answer.map(draftOf));
      const theirs = answer.find(({ price }) => price !== null)?.price?.currency;
      if (theirs !== undefined) setCurrency(theirs);
    },
  };
}

const names = new Intl.DisplayNames(["en"], { type: "currency" });
const printable = new Set(Intl.supportedValuesOf("currency"));
const LISTED = CURRENCY_CODES.filter((code) => printable.has(code))
  .map((code) => ({ code, name: names.of(code) ?? code }))
  .toSorted((a, b) => a.name.localeCompare(b.name, "en"));

function CurrencyField(props: { drafts: PackageDrafts }) {
  const chosen = () => props.drafts.currency();
  const listed = () =>
    LISTED.some(({ code }) => code === chosen())
      ? LISTED
      : [{ code: chosen(), name: chosen() }, ...LISTED];
  return (
    <Field label="Prices in" class="mt-1.5 @2xl/frame:max-w-1/2">
      {(field) => (
        <Select
          size="form"
          class="min-w-0"
          {...field}
          onChange={(e) => props.drafts.setCurrency(e.currentTarget.value)}
        >
          <For each={listed()}>
            {({ code, name }) => (
              <option value={code} selected={code === chosen()}>
                {name === code ? code : `${code} ${name}`}
              </option>
            )}
          </For>
        </Select>
      )}
    </Field>
  );
}

/**
 * The packages in the listing's form: up to six, each with a name, what it
 * includes and a price or none, in one currency. They save with the form.
 */
export default function ListingPackages(props: { drafts: PackageDrafts }) {
  const drafts = untrack(() => props.drafts);
  const count = () => drafts.rows().length;
  const ids = () => drafts.rows().map(({ id }) => id);
  const placeOf = (id: string | number) => ids().indexOf(String(id));
  const nameOf = (id: string | number) => {
    const typed = drafts.rows()[placeOf(id)]?.name().trim() ?? "";
    if (typed === "") return `package ${placeOf(id) + 1}`;
    return typed.length > 40 ? `${typed.slice(0, 39).trimEnd()}…` : typed;
  };

  let section: HTMLDivElement | undefined;
  const reorder = createSortableList({
    ids,
    labelFor: nameOf,
    noun: "package",
    onMove: drafts.move,
    onPhase: (phase) => {
      if (phase === "commit") haptic("commit");
    },
  });

  const focusOn = (selector: string) => {
    flush();
    section?.querySelector<HTMLElement>(selector)?.focus();
  };

  const add = () => {
    const { id } = drafts.add();
    focusOn(`[data-package="${id}"] input`);
  };

  const remove = (id: string) => {
    const at = placeOf(id);
    drafts.remove(id);
    flush();
    const next = ids()[Math.min(at, count() - 1)];
    focusOn(next === undefined ? "[data-add]" : `[data-package="${next}"] button`);
  };

  const row = (draft: Draft, index: Accessor<number>) => {
    const sortable = createSortable(draft.id);
    const [dnd] = useDragDropContext()!;
    const item = reorder.item(draft.id, index, count);
    const priced = () => draft.kind() !== "";
    const wrong = () => amountError(draft.amount(), drafts.currency());
    const refused = () => (drafts.checked() && priced() ? wrong() : null);
    const nameWrong = () => drafts.checked() && draft.name().trim() === "";
    const hint = () => {
      const kind = draft.kind();
      if (kind === "") return "Couples see no price.";
      const amountMinor = wrong() === null ? parseMinor(draft.amount(), drafts.currency()) : null;
      if (amountMinor === null) return `For example, ${exampleAmount(drafts.currency())}`;
      return `Couples see “${priceWords({ amountMinor, currency: drafts.currency(), kind })}”`;
    };
    return (
      <li
        ref={sortable.ref}
        data-package={draft.id}
        style={maybeTransformStyle(sortable.transform())}
        class={[
          "relative rounded-sm border p-3",
          sortable.isActiveDraggable()
            ? "border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)"
            : "border-border bg-surface/10",
          {
            "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
              dnd.dragging() && !sortable.isActiveDraggable(),
          },
        ]}
      >
        <div
          role="group"
          aria-label={`Package ${index() + 1} of ${count()}`}
          class="flex flex-col gap-4"
        >
          <div class="flex items-center gap-2">
            <ReorderControls sortable={sortable} item={item} />
            <span class="text-text text-ui-sm leading-ui-normal min-w-0 flex-1">
              Package {index() + 1}
            </span>
            <Button
              type="button"
              variant="bareDanger"
              size="icon"
              aria-label={`Remove ${nameOf(draft.id)}`}
              onClick={() => remove(draft.id)}
            >
              ✕
            </Button>
          </div>
          <Field
            label={
              <>
                Package name
                <Required />
              </>
            }
            errors={nameWrong() ? ["Give this package a name."] : []}
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                value={draft.name()}
                onInput={(e) => draft.setName(e.currentTarget.value)}
                aria-required="true"
                maxlength={100}
                autocomplete="off"
              />
            )}
          </Field>
          <Field label="What's included">
            {(field) => (
              <Textarea
                {...field}
                value={draft.description()}
                onInput={(e) => draft.setDescription(e.currentTarget.value)}
                rows={2}
                maxlength={1000}
                resize="none"
              />
            )}
          </Field>
          <div class="auto-grid [--auto-grid-min:11rem]">
            <Field label="Price">
              {(field) => (
                <Select
                  size="form"
                  {...field}
                  value={draft.kind()}
                  onChange={(e) =>
                    draft.setKind(
                      KINDS.find(({ value }) => value === e.currentTarget.value)?.value ?? "",
                    )
                  }
                >
                  <option value="">No price</option>
                  <For each={KINDS}>
                    {(kind) => <option value={kind.value}>{kind.label}</option>}
                  </For>
                </Select>
              )}
            </Field>
            <Field
              label="Amount"
              hint={refused() === null ? hint() : undefined}
              errors={refused() === null ? [] : [refused()!]}
            >
              {(field) => (
                <Input
                  size="form"
                  {...field}
                  inputmode="decimal"
                  value={draft.amount()}
                  onInput={(e) => draft.setAmount(e.currentTarget.value)}
                  disabled={!priced()}
                  autocomplete="off"
                />
              )}
            </Field>
          </div>
        </div>
      </li>
    );
  };

  return (
    <Fieldset legend="Packages">
      <div ref={section} class="flex flex-col gap-3">
        <Show when={count() > 0}>
          <CurrencyField drafts={drafts} />
          <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestCenter}>
            <DragDropSensors />
            <ol class="m-0 flex list-none flex-col gap-2 p-0" aria-label="Packages">
              <SortableProvider ids={ids()}>
                <For each={drafts.rows()}>{row}</For>
              </SortableProvider>
            </ol>
            <p {...reorder.hintProps()}>{reorder.hintText}</p>
            <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
          </DragDropProvider>
        </Show>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-add=""
            disabled={count() >= MAX_PACKAGES}
            onClick={add}
          >
            Add package
          </Button>
          <p class="text-text-muted text-ui-xs leading-ui-snug m-0">
            {count() >= MAX_PACKAGES
              ? "You can have 6 packages. Remove one to add another."
              : "What you offer, and what it costs. Up to 6."}
          </p>
        </div>
      </div>
    </Fieldset>
  );
}
