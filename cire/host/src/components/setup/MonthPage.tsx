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

  const answer = (button: string, to: string | null) =>
    void save.run(button, async () => {
      if (to !== null && to !== saved && to < thisMonth()) {
        form.querySelector("select")?.focus();
        return "That month has passed. Choose a later one.";
      }
      return session.goOn(to === saved ? undefined : () => session.save({ weddingMonth: to }));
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
        }}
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
