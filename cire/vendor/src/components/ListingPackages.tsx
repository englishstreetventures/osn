import { hasHiddenCharacter } from "@cire/dietary";
import { CURRENCY_CODES, currencyOf, type PriceKind, priceWords } from "@cire/places";
import Button from "@cire/ui/button";
import ReorderControls, { reorderRowClass } from "@cire/ui/reorder-controls";
import {
  closestSlot,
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

import { amountText, exampleAmount, readAmount } from "../lib/package-amount";
import { samePackages } from "../lib/same-packages";
import { shortName } from "../lib/short-name";
import { haptic } from "../lib/touch-feedback";
import type { ListingPackage } from "../lib/vendor-store";
import Required from "./Required";

const MAX_PACKAGES = 6;

const KINDS = [
  { value: "from", label: "From" },
  { value: "per_person", label: "Per person" },
  { value: "fixed", label: "Fixed price" },
] as const satisfies readonly { value: PriceKind; label: string }[];

const nameProblem = (name: string): string | null => {
  if (name === "") return "Give this package a name.";
  return hasHiddenCharacter(name)
    ? "This has characters we can't store. Please type it again."
    : null;
};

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

let made = 0;

function draftOf(from: ListingPackage | null, currency: string): Draft {
  const [name, setName] = createSignal(from?.name ?? "");
  const [description, setDescription] = createSignal(from?.description ?? "");
  const [kind, setKind] = createSignal<PriceKind | "">(from?.price?.kind ?? "");
  const [amount, setAmount] = createSignal(
    from?.price?.currency === currency ? amountText(from.price.amountMinor, currency) : "",
  );
  return {
    id: `package-${++made}`,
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

const currencyIn = (packages: readonly ListingPackage[] | undefined) =>
  packages?.find(({ price }) => price !== null)?.price?.currency;

/** A listing's packages as the form holds them, typed and not yet saved. */
export interface PackageDrafts {
  readonly rows: Accessor<readonly Draft[]>;
  readonly currency: Accessor<string>;
  readonly setCurrency: (next: string) => void;
  /** A save was refused with this one in it, so what is missing or wrong says so beside its field. */
  readonly checked: (id: string) => boolean;
  readonly add: () => Draft;
  readonly remove: (id: string) => void;
  readonly move: (from: number, to: number) => void;
  /**
   * The packages as the form holds them: `null` when a name is missing or
   * cannot be stored or an amount cannot be read, and `undefined` while none
   * is written here and the listing is not known to have had any.
   */
  readonly read: () => ListingPackage[] | null | undefined;
  /**
   * Whether these differ from the ones the form knows to be stored: those it
   * opened with, or a save's answer since. A save leaves out packages that do
   * not, so a colleague's change to them stands. While the form does not know,
   * always.
   */
  readonly changed: (packages: readonly ListingPackage[]) => boolean;
  /** Nobody can tell what is stored, until an answer carries packages: a save's answer was lost. */
  readonly forget: () => void;
  /** The next save makes a listing, which holds none yet. */
  readonly startAnew: () => void;
  /**
   * Take the packages a save answered with, unless the form has moved on from
   * what it held as the save went.
   */
  readonly take: (
    answer: readonly ListingPackage[] | undefined,
    held: readonly ListingPackage[] | undefined,
  ) => void;
}

/**
 * A listing's packages as a form's drafts, in one currency: the first the saved
 * ones have. An amount saved in another is left empty, for the vendor to write
 * again.
 */
export function createPackageDrafts(from: readonly ListingPackage[] | undefined): PackageDrafts {
  let base = from;
  let isUnsure = false;
  const first = currencyIn(from) ?? regionsCurrency();
  const [rows, setRows] = createSignal<readonly Draft[]>(
    (from ?? []).map((one) => draftOf(one, first)),
  );
  const [currency, setCurrency] = createSignal(first);
  const [checked, setChecked] = createSignal<ReadonlySet<string>>(new Set());

  const read = (): ListingPackage[] | null | undefined => {
    const all = rows();
    if (base === undefined && !isUnsure && all.length === 0) return undefined;
    const packages: ListingPackage[] = [];
    for (const row of all) {
      const name = row.name().trim();
      const kind = row.kind();
      if (nameProblem(name) !== null) return null;
      let price: ListingPackage["price"] = null;
      if (kind !== "") {
        const amount = readAmount(row.amount(), currency());
        if ("problem" in amount) return null;
        price = { amountMinor: amount.minor, currency: currency(), kind };
      }
      packages.push({ name, description: row.description().trim() || null, price });
    }
    return packages;
  };

  const changed = (packages: readonly ListingPackage[]) =>
    isUnsure || base === undefined || !samePackages(packages, base);

  return {
    rows,
    currency,
    setCurrency,
    changed,
    forget: () => {
      isUnsure = true;
    },
    startAnew: () => {
      base = undefined;
      isUnsure = false;
    },
    checked: (id) => checked().has(id),
    add: () => {
      const row = draftOf(null, currency());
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
      setChecked(new Set(packages === null ? rows().map(({ id }) => id) : []));
      return packages;
    },
    take: (answer, held) => {
      if (answer === undefined) return;
      const sent = changed(held ?? []);
      const now = read();
      const movedOn = now === null || !samePackages(now ?? [], held ?? []);
      if (sent || !movedOn) {
        base = answer;
        isUnsure = false;
      }
      if (movedOn || samePackages(answer, held ?? [])) return;
      const theirs = currencyIn(answer) ?? currency();
      setRows(answer.map((one) => draftOf(one, theirs)));
      setCurrency(theirs);
    },
  };
}

interface NamedCurrency {
  code: string;
  name: string;
}

function nameCurrencies(): NamedCurrency[] {
  const names = new Intl.DisplayNames(["en"], { type: "currency" });
  const printable = new Set(Intl.supportedValuesOf("currency"));
  return CURRENCY_CODES.filter((code) => printable.has(code))
    .map((code) => ({ code, name: names.of(code) ?? code }))
    .toSorted((a, b) => a.name.localeCompare(b.name, "en"));
}

let named: NamedCurrency[] | undefined;
const currencies = () => (named ??= nameCurrencies());

function CurrencyField(props: { drafts: PackageDrafts }) {
  const chosen = () => props.drafts.currency();
  const listed = () =>
    currencies().some(({ code }) => code === chosen())
      ? currencies()
      : [{ code: chosen(), name: chosen() }, ...currencies()];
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
  const nameOr = (id: string | number, without: string) =>
    shortName(drafts.rows()[placeOf(id)]?.name() ?? "", without);
  const nameOf = (id: string | number) => nameOr(id, `package ${placeOf(id) + 1}`);
  const [removed, setRemoved] = createSignal("");

  let section: HTMLDivElement | undefined;
  const reorder = createSortableList({
    ids,
    labelFor: nameOf,
    movedName: (id, from) => nameOr(id, `Package ${from + 1}`),
    noun: "package",
    onMove: (from, to) => {
      setRemoved("");
      drafts.move(from, to);
    },
    onPhase: (phase) => haptic(phase),
  });

  const focusOn = (selector: string) => {
    flush();
    section?.querySelector<HTMLElement>(selector)?.focus();
  };

  const add = () => {
    setRemoved("");
    const { id } = drafts.add();
    focusOn(`[data-package="${id}"] input`);
  };

  const remove = (id: string) => {
    const at = placeOf(id);
    const name = nameOr(id, `Package ${at + 1}`);
    reorder.clearAnnouncement();
    drafts.remove(id);
    flush();
    setRemoved(`${name} removed. ${count() === 0 ? "None" : count()} left.`);
    const next = ids()[Math.min(at, count() - 1)];
    focusOn(next === undefined ? "[data-add]" : `[data-package="${next}"] button`);
  };

  const row = (draft: Draft, index: Accessor<number>) => {
    const sortable = createSortable(draft.id);
    const [dnd] = useDragDropContext()!;
    const item = reorder.item(draft.id, index, count);
    const checked = () => drafts.checked(draft.id);
    const priced = () => draft.kind() !== "";
    const amount = () => readAmount(draft.amount(), drafts.currency());
    const refused = () => {
      const now = amount();
      return checked() && priced() && "problem" in now ? now.problem : null;
    };
    const nameWrong = () => (checked() ? nameProblem(draft.name().trim()) : null);
    const hint = () => {
      const kind = draft.kind();
      if (kind === "") return "Couples see no price.";
      const now = amount();
      if ("problem" in now) return `For example, ${exampleAmount(drafts.currency())}`;
      return `Couples see “${priceWords({ amountMinor: now.minor, currency: drafts.currency(), kind })}”`;
    };
    return (
      <li
        ref={sortable.ref}
        data-package={draft.id}
        style={maybeTransformStyle(sortable.transform())}
        class={`${reorderRowClass({ lifted: sortable.isActiveDraggable(), dragging: dnd.dragging() })} p-3`}
      >
        <fieldset
          aria-label={`Package ${index() + 1} of ${count()}`}
          class="flex min-w-0 flex-col gap-4"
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
            errors={nameWrong() === null ? [] : [nameWrong()!]}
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
        </fieldset>
      </li>
    );
  };

  return (
    <Fieldset legend="Packages">
      <div ref={section} class="flex flex-col gap-3">
        <Show when={count() > 0}>
          <CurrencyField drafts={drafts} />
          <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestSlot}>
            <DragDropSensors />
            <ol class="m-0 flex list-none flex-col gap-2 p-0">
              <SortableProvider ids={ids()}>
                <For each={drafts.rows()}>{row}</For>
              </SortableProvider>
            </ol>
            <p {...reorder.hintProps()}>{reorder.hintText}</p>
          </DragDropProvider>
        </Show>
        <p {...reorder.liveRegionProps()}>{removed() || reorder.announcement()}</p>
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
