import { optionalLabel } from "@cire/ui/lib/optional-label";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { createEffect, createSignal, untrack } from "solid-js";

import { minorToInput, parseMinor } from "../../lib/money";
import { currencyStays } from "../../lib/place-words";
import { CURRENCY_LOCKED } from "../../lib/settings-refusals";
import type { WeddingSettings } from "../../lib/settings-store";
import CurrencySelect from "../CurrencySelect";
import {
  Answers,
  createSave,
  focusField,
  Foot,
  GoOn,
  PAGE_CLASS,
  Question,
  type SetupPageProps,
  Skip,
} from "./page-parts";

const MOST_GUESTS = 10_000;

type SizeField = "guests" | "budget" | "currency";

/** Page 5: rough numbers, which the plans are chosen by. */
export default function SizePage(props: SetupPageProps) {
  return (
    <div class={PAGE_CLASS}>
      <Question session={props.session} heading="How big, and how much?">
        <p>
          Rough numbers are fine.
          {props.session.isLast()
            ? ""
            : " The number of guests helps you choose a plan on the next page."}
        </p>
      </Question>
      <Answers session={props.session}>
        {(saved) => <SizeForm session={props.session} saved={saved} />}
      </Answers>
    </div>
  );
}

const amountOf = (saved: WeddingSettings): string =>
  saved.budgetTotalMinor === null
    ? ""
    : minorToInput(saved.budgetTotalMinor, saved.currency).replace(/\.0+$/, "");

function SizeForm(props: SetupPageProps & { saved: WeddingSettings }) {
  const { session, saved } = untrack(() => ({ session: props.session, saved: props.saved }));
  const save = createSave();
  const [typed, setTyped] = createSignal(
    session.drafts.size ?? {
      guests: saved.guestCountEstimate === null ? "" : String(saved.guestCountEstimate),
      budget: amountOf(saved),
      currency: saved.currency,
    },
  );
  createEffect(
    () => Number(typed().guests) || 0,
    (guests) => session.tell({ guests }),
  );
  const [wrong, setWrong] = createSignal<{ field: SizeField; words: string } | null>(null);
  const errorsAt = (field: SizeField) => {
    const now = wrong();
    return now?.field === field ? [now.words] : undefined;
  };

  const type = (field: SizeField, value: string) => {
    session.drafts.size = { ...typed(), [field]: value };
    setTyped(session.drafts.size);
    setWrong(null);
  };

  const unreadable = (form: HTMLFormElement, field: SizeField) =>
    form.querySelector<HTMLInputElement>(`[name="${field}"]`)?.validity.badInput === true;

  function submit(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
    event.preventDefault();
    const form = event.currentTarget;
    const refuse = (field: SizeField, words: string) => {
      setWrong({ field, words });
      focusField(form, field);
    };
    setWrong(null);
    const { guests, budget, currency } = typed();
    const count = guests.trim() === "" ? null : Number(guests);
    const countable =
      count === null || (Number.isInteger(count) && count >= 1 && count <= MOST_GUESTS);
    if (!countable || unreadable(form, "guests")) {
      return refuse("guests", "Enter a whole number between 1 and 10,000.");
    }
    const minor = parseMinor(budget, currency);
    if ((minor === null && budget.trim() !== "") || unreadable(form, "budget")) {
      return refuse("budget", "Enter an amount, like 40000.");
    }
    const changed = session.changed(
      { guestCountEstimate: count, budgetTotalMinor: minor, currency },
      saved,
    );
    const answers =
      typeof changed.budgetTotalMinor === "number" ? { ...changed, currency } : changed;

    void save.run("go", () =>
      session.goOn(async () => {
        const failed = await session.saveAny(answers);
        if (failed?.code !== CURRENCY_LOCKED) return failed;
        await session.reread();
        const { currency: held } = session.profile() ?? saved;
        type("currency", held);
        refuse("currency", currencyStays(held));
        return "stay";
      }),
    );
  }

  function skip() {
    const { guestCountEstimate, budgetTotalMinor, currency } = saved;
    const drawn = { guestCountEstimate, budgetTotalMinor, currency };
    void save.run("skip", () => session.goOn(() => session.putBack(drawn)));
  }

  return (
    <form class={PAGE_CLASS} novalidate onSubmit={submit}>
      <Field label={optionalLabel("Guests expected")} errors={errorsAt("guests")}>
        {(field) => (
          <Input
            size="form"
            {...field}
            name="guests"
            type="number"
            inputmode="numeric"
            min="1"
            max={MOST_GUESTS}
            step="1"
            value={typed().guests}
            onInput={(event) => type("guests", event.currentTarget.value)}
          />
        )}
      </Field>
      <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-4">
        <Field label={optionalLabel("Budget")} errors={errorsAt("budget")}>
          {(field) => (
            <Input
              size="form"
              {...field}
              name="budget"
              type="number"
              inputmode="decimal"
              min="0"
              step="any"
              value={typed().budget}
              onInput={(event) => type("budget", event.currentTarget.value)}
            />
          )}
        </Field>
        <Field label="Currency" errors={errorsAt("currency")}>
          {(field) => (
            <CurrencySelect
              field={field}
              value={typed().currency}
              onChange={(currency) => type("currency", currency)}
              saved={saved.currency}
              country={saved.country ?? null}
            />
          )}
        </Field>
      </div>
      <Foot error={save.error()}>
        <GoOn
          busy={save.busy() === "go"}
          label={session.isLast() ? "Open your dashboard" : "Continue"}
        />
        <Skip session={session} busy={save.busy() === "skip"} onPress={skip}>
          Skip for now
        </Skip>
      </Foot>
    </form>
  );
}
