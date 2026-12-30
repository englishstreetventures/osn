import { createEffect, createSignal, untrack } from "solid-js";

import { MONTH_PASSED, MONTH_PASSED_WORDS } from "../../lib/settings-refusals";
import type { WeddingSettings } from "../../lib/settings-store";
import { thisMonth } from "../../lib/wedding-month";
import {
  Answers,
  createSave,
  Foot,
  GoOn,
  PAGE_CLASS,
  Question,
  type SetupPageProps,
} from "./page-parts";
import { createThisMonth } from "./scene/clock";
import LightPicker from "./scene/LightPicker";
import { createMonthChoice } from "./scene/month-choice";

/** Page 4: the month the wedding starts in. "Not decided" is an answer. */
export default function MonthPage(props: SetupPageProps) {
  return (
    <div class={PAGE_CLASS}>
      <Question session={props.session} heading="When is it?">
        <p>
          A month is enough. Each event gets its own date when you add it. If your events fall in
          different months, choose the first one.
        </p>
      </Question>
      <Answers session={props.session}>
        {(saved) => <MonthForm session={props.session} saved={saved} />}
      </Answers>
    </div>
  );
}

function MonthForm(props: SetupPageProps & { saved: WeddingSettings }) {
  const session = untrack(() => props.session);
  const saved = untrack(() => props.saved.weddingMonth);
  const save = createSave();
  let form!: HTMLFormElement;
  const drafted = session.drafts.month;
  const [passed, setPassed] = createSignal(false);
  const now = createThisMonth();
  const choice = createMonthChoice({
    start: drafted === undefined ? saved : drafted,
    saved,
    now,
    isRefused: passed,
    onChange: (to) => {
      session.drafts.month = to;
      setPassed(false);
    },
  });
  createEffect(choice.value, (month) => session.tell({ month }));

  const refuse = () => {
    setPassed(true);
    form.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
  };

  const answer = (to: string | null) =>
    void save.run("go", async () => {
      setPassed(false);
      const held = (session.profile() ?? props.saved).weddingMonth;
      if (to !== null && to !== held && to < thisMonth()) {
        refuse();
        return { message: null };
      }
      const answers = session.changed({ weddingMonth: to }, { weddingMonth: saved });
      return session.goOn(async () => {
        const failed = await session.saveAny(answers);
        if (failed?.code !== MONTH_PASSED) return failed;
        refuse();
        return "stay";
      });
    });

  return (
    <form
      ref={form}
      class={PAGE_CLASS}
      novalidate
      onSubmit={(event) => {
        event.preventDefault();
        answer(choice.value());
      }}
    >
      <LightPicker
        choice={choice}
        country={session.profile()?.country ?? null}
        now={now}
        onPoint={(pointedAt) => session.tell({ pointedAt })}
        error={passed() ? MONTH_PASSED_WORDS : undefined}
      />
      <Foot error={save.error()}>
        <GoOn busy={save.busy() !== null} label="Continue" />
      </Foot>
    </form>
  );
}
