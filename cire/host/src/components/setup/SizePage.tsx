import { CURRENCY_CODES } from "@cire/places";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Select } from "@shared/ui/ui/select";
import { createSignal, For, untrack } from "solid-js";

import { minorToInput, parseMinor } from "../../lib/money";
import { optionalLabel } from "../../lib/optional-label";
import { currencyWords } from "../../lib/place-words";
import type { WeddingSettings } from "../../lib/settings-store";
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
import { CURRENCY_LOCKED, type SetupAnswers } from "./setup-saves";

const MOST_GUESTS = 10_000;

type SizeField = "guests" | "budget" | "currency";

/** Page 5: rough numbers, which the plans are chosen by. */
export default function SizePage(props: SetupPageProps) {
  return (
    <div class={PAGE_CLASS}>
      <Question heading="How big, and how much?">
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

const inWords = (codes: readonly string[]) =>
  codes.map((code) => ({ code, words: currencyWords(code) }));

function SizeForm(props: SetupPageProps & { saved: WeddingSettings }) {
  const { session, saved } = untrack(() => ({ session: props.session, saved: props.saved }));
  const printable = new Set(Intl.supportedValuesOf("currency"));
  const offered = CURRENCY_CODES.filter((code) => printable.has(code) && code !== saved.currency);
  const currencies = inWords([saved.currency, ...offered]);
  const save = createSave();
  const [typed, setTyped] = createSignal(
    session.drafts.size ?? {
      guests: saved.guestCountEstimate === null ? "" : String(saved.guestCountEstimate),
      budget: amountOf(saved),
      currency: saved.currency,
    },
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
    const answers: SetupAnswers = {};
    if (count !== saved.guestCountEstimate) answers.guestCountEstimate = count;
    if (minor !== saved.budgetTotalMinor) answers.budgetTotalMinor = minor;
    if (currency !== saved.currency) answers.currency = currency;

    void save.run("go", () =>
      session.goOn(async () => {
        if (Object.keys(answers).length === 0) return null;
        const failed = await session.save(answers);
        if (failed?.code !== CURRENCY_LOCKED) return failed;
        type("currency", saved.currency);
        refuse(
          "currency",
          `Your currency stays in ${currencyWords(saved.currency)}, because money gifts are already on.`,
        );
        return "stay";
      }),
    );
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
      <div class="auto-grid items-start gap-4 [--auto-grid-min:12rem] *:min-w-0">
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
            <Select
              size="form"
              {...field}
              name="currency"
              value={typed().currency}
              onChange={(event) => type("currency", event.currentTarget.value)}
            >
              <For each={currencies}>
                {(money) => <option value={money.code}>{money.words}</option>}
              </For>
            </Select>
          )}
        </Field>
      </div>
      <Foot error={save.error()}>
        <GoOn
          busy={save.busy() === "go"}
          label={session.isLast() ? "Open your dashboard" : "Continue"}
        />
        <Skip
          busy={save.busy() === "skip"}
          onPress={() => void save.run("skip", () => session.goOn())}
        >
          Skip for now
        </Skip>
      </Foot>
    </form>
  );
}
