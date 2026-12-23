import { currencyOf } from "@cire/places";
import { Field } from "@shared/ui/ui/field";
import { Select } from "@shared/ui/ui/select";
import { createSignal, For, Show, untrack } from "solid-js";

import {
  currencyWords,
  guessPlace,
  placeInSentence,
  searchPlaces,
  startCurrency,
} from "../../lib/place-words";
import type { WeddingSettings } from "../../lib/settings-store";
import {
  Answers,
  createSave,
  Foot,
  GoOn,
  PAGE_CLASS,
  Question,
  type SetupPageProps,
  Skip,
} from "./page-parts";
import { currencyAfterCountry } from "./setup-flow";
import { CURRENCY_LOCKED, type SetupAnswers } from "./setup-saves";

/** Page 3: where the couple live, which gives the budget its currency. */
export default function CountryPage(props: SetupPageProps) {
  return (
    <div class={PAGE_CLASS}>
      <Question heading="Where are you based?">
        <p>This sets the currency for your budget. You can change it there too.</p>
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
  const [guessing, setGuessing] = createSignal(guessed !== null && drafted === undefined);
  const [locked, setLocked] = createSignal(false);

  const moved = (to: string | null) =>
    currencyAfterCountry({ saved, country: to, guess: guess?.country ?? null, firstVisit });

  const money = () => {
    if (locked()) {
      return `Money gifts are already on, so your budget stays in ${currencyWords(saved.currency)}.`;
    }
    const place = country();
    if (place === null) return "You can leave this empty and choose a currency with your budget.";
    const currency = moved(place) ?? saved.currency;
    const own = startCurrency(place);
    if (currency !== own) return `Your budget stays in ${currencyWords(currency)}, as you chose.`;
    if (currencyOf(place) === own) return `Your budget will be in ${currencyWords(own)}.`;
    return `We cannot show the currency of ${placeInSentence(place)} yet, so your budget will start in ${currencyWords(own)}. You can change it with your budget.`;
  };

  const saveAny = async (answers: SetupAnswers) =>
    Object.keys(answers).length > 0 ? session.save(answers) : null;

  const answer = (button: string, answers: SetupAnswers, currency: string | null) =>
    void save.run(button, () =>
      session.goOn(async () => {
        if (currency === null || locked()) return saveAny(answers);
        const failed = await session.save({ ...answers, currency });
        if (failed?.code !== CURRENCY_LOCKED) return failed;
        const again = await saveAny(answers);
        if (again) return again;
        setLocked(true);
        return "stay";
      }),
    );

  return (
    <form
      class={PAGE_CLASS}
      novalidate
      onSubmit={(event) => {
        event.preventDefault();
        const to = country();
        answer("go", to === savedCountry ? {} : { country: to }, moved(to));
      }}
    >
      <Field label="Country">
        {(field) => (
          <Select
            size="form"
            {...field}
            name="country"
            autocomplete="country"
            value={country() ?? ""}
            onChange={(event) => {
              const picked = event.currentTarget.value || null;
              session.drafts.country = picked;
              setCountry(picked);
              setGuessing(false);
            }}
          >
            <option value="">Not chosen</option>
            <For each={searchPlaces("")}>
              {(place) => <option value={place.code}>{place.name}</option>}
            </For>
          </Select>
        )}
      </Field>
      <p aria-live="polite" class="font-body text-text-muted text-ui-sm leading-ui-snug">
        <Show when={guessing()}>
          We guessed from your device’s {guessed?.from}, so change it if it is wrong.{" "}
        </Show>
        {money()}
      </p>
      <Foot error={save.error()}>
        <GoOn busy={save.busy() === "go"} label="Continue" />
        <Skip
          busy={save.busy() === "skip"}
          onPress={() => answer("skip", {}, firstVisit ? moved(savedCountry) : null)}
        >
          Skip for now
        </Skip>
      </Foot>
    </form>
  );
}
