import { createSignal, untrack } from "solid-js";

import type { WeddingSettings } from "../../lib/settings-store";
import { monthOf } from "../../lib/wedding-month";
import MonthField from "../MonthField";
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
import { MONTH_PASSED, MONTH_PASSED_WORDS } from "./setup-saves";

function thisMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/** Page 4: the month the wedding starts in. "Not decided" is an answer. */
export default function MonthPage(props: SetupPageProps) {
  return (
    <div class={PAGE_CLASS}>
      <Question heading="When is it?">
        <p>A month is enough. Each event gets its own date when you add it.</p>
      </Question>
      <Answers session={props.session}>
        {(saved) => <MonthForm session={props.session} saved={saved} />}
      </Answers>
    </div>
  );
}

function MonthForm(props: SetupPageProps & { saved: WeddingSettings }) {
  const session = untrack(() => props.session);
  const saved = untrack(() => monthOf(props.saved));
  const save = createSave();
  let form!: HTMLFormElement;
  const drafted = session.drafts.month;
  const [month, setMonth] = createSignal(drafted === undefined ? saved : drafted);

  const [passed, setPassed] = createSignal(false);

  const refuse = () => {
    setPassed(true);
    form.querySelector("select")?.focus();
  };

  const answer = (button: string, to: string | null) =>
    void save.run(button, async () => {
      setPassed(false);
      const held = monthOf(session.profile() ?? props.saved);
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
        answer("go", month());
      }}
    >
      <MonthField
        label="Wedding month"
        value={month()}
        onChange={(to) => {
          session.drafts.month = to;
          setMonth(to);
          setPassed(false);
        }}
        errors={passed() ? [MONTH_PASSED_WORDS] : undefined}
        hint="If your events fall in different months, choose the first one."
      />
      <Foot error={save.error()}>
        <GoOn busy={save.busy() === "go"} label="Continue" />
        <Skip busy={save.busy() === "none"} onPress={() => answer("none", null)}>
          We haven’t decided
        </Skip>
      </Foot>
    </form>
  );
}
