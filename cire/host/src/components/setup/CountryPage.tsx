import { currencyOf } from "@cire/places";
import { optionalLabel } from "@cire/ui/lib/optional-label";
import { createEffect, createSignal, Show, untrack } from "solid-js";

import {
  currencyStays,
  currencyWords,
  guessPlace,
  placeInSentence,
  startCurrency,
} from "../../lib/place-words";
import { CURRENCY_LOCKED } from "../../lib/settings-refusals";
import type { WeddingSettings } from "../../lib/settings-store";
import CountryField from "../CountryField";
import {
  Answers,
  createSave,
  focusField,
  Foot,
  GoOn,
  LINE_CLASS,
  PAGE_CLASS,
  Question,
  type SetupPageProps,
  Skip,
} from "./page-parts";
import { currencyAfterCountry } from "./setup-flow";
import type { SetupAnswers } from "./setup-saves";

/** Page 3: where the couple live, which gives the budget its currency. */
export default function CountryPage(props: SetupPageProps) {
  return (
    <div class={PAGE_CLASS}>
      <Question session={props.session} heading="Where are you based?">
        <p>
          This sets the currency for your budget. You can change the currency when you set the
          budget.
        </p>
      </Question>
      <Answers session={props.session}>
        {(saved) => <CountryForm session={props.session} saved={saved} />}
      </Answers>
    </div>
  );
}

function CountryForm(props: SetupPageProps & { saved: WeddingSettings }) {
  const { session, saved } = untrack(() => ({ session: props.session, saved: props.saved }));
  const firstVisit = untrack(session.isFirstVisit);
  const savedCountry = saved.country ?? null;
  const guess = guessPlace();
  const guessed = firstVisit && savedCountry === null ? guess : null;
  const drafted = session.drafts.country;
  const save = createSave();
  const [country, setCountry] = createSignal(
    drafted === undefined ? (savedCountry ?? guessed?.country ?? null) : drafted,
  );
  createEffect(country, (now) => session.tell({ country: now }));
  const [guessing, setGuessing] = createSignal(guessed !== null && drafted === undefined);
  const [locked, setLocked] = createSignal(false);
  const [unmatched, setUnmatched] = createSignal<string | null>(null);
  const [refused, setRefused] = createSignal(false);
  const longGuess =
    guessed !== null && currencyOf(guessed.country) !== startCurrency(guessed.country);

  const now = () => session.profile() ?? saved;
  const moved = (to: string | null) =>
    currencyAfterCountry({ saved: now(), country: to, guess: guess?.country ?? null, firstVisit });

  const money = () => {
    if (unmatched() !== null) {
      return "Choose a country from the list, or clear this to leave it for now.";
    }
    if (locked()) return currencyStays(now().currency);
    const place = country();
    if (place === null) return "You can leave this empty and choose a currency with your budget.";
    const currency = moved(place) ?? now().currency;
    const own = startCurrency(place);
    if (currency !== own) return `Your budget stays in ${currencyWords(currency)}, as you chose.`;
    if (currencyOf(place) === own) return `Your budget will be in ${currencyWords(own)}.`;
    return `We cannot show the currency of ${placeInSentence(place)} yet, so your budget will start in ${currencyWords(own)}. You can change it with your budget.`;
  };

  const send = async (answers: SetupAnswers, to: string | null) => {
    const currency = moved(to);
    if (currency === null || locked()) return session.saveAny(answers);
    const startingCurrency = { from: now().currency, to: currency };
    const failed = await session.save({ ...answers, startingCurrency });
    if (failed?.code !== CURRENCY_LOCKED) return failed;
    const again = await session.saveAny(answers);
    if (again) return again;
    setLocked(true);
    return "stay";
  };

  const go = (form: HTMLFormElement) => {
    if (unmatched() !== null) {
      setRefused(true);
      focusField(form, "country");
      return;
    }
    const to = country();
    const answers = session.changed({ country: to }, { country: savedCountry });
    void save.run("go", () =>
      session.goOn(async () => {
        await session.rereadLost();
        return send(answers, to);
      }),
    );
  };

  const skip = () =>
    void save.run("skip", () =>
      session.goOn(async () => {
        const failed = await session.putBack({ country: savedCountry, currency: saved.currency });
        if (failed) return failed;
        return firstVisit ? send({}, now().country ?? null) : null;
      }),
    );

  return (
    <form
      class={PAGE_CLASS}
      novalidate
      onSubmit={(event) => {
        event.preventDefault();
        go(event.currentTarget);
      }}
    >
      <div class="flex flex-col gap-3">
        <CountryField
          label={optionalLabel("Country")}
          value={country()}
          describedBy="setup-money"
          onUnmatched={(text) => {
            setUnmatched(text);
            setRefused(false);
          }}
          refused={refused()}
          onChange={(picked) => {
            session.drafts.country = picked;
            setCountry(picked);
            setGuessing(false);
          }}
        />
        <p
          id="setup-money"
          data-country-line={longGuess ? "long" : ""}
          aria-live="polite"
          class={LINE_CLASS}
        >
          <Show when={guessing() && unmatched() === null}>
            We guessed from your device’s {guessed?.from}, so change it if it is wrong.{" "}
          </Show>
          {money()}
        </p>
      </div>
      <Foot error={save.error()}>
        <GoOn busy={save.busy() === "go"} label="Continue" />
        <Skip session={session} busy={save.busy() === "skip"} onPress={skip}>
          Skip for now
        </Skip>
      </Foot>
    </form>
  );
}
