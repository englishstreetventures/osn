import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import EventLoss from "../../src/components/EventLoss";
import type { ScheduleQuestion } from "../../src/lib/schedule-editor";
import { EMPTY_PLAN } from "../test-support/event-server";

afterEach(cleanup);

function ask(preview: Partial<ScheduleQuestion["preview"]>, name = "Ceremony") {
  const question = {
    kind: "save",
    name,
    preview: { changeId: "chg", plan: EMPTY_PLAN, warnings: [], clears: null, ...preview },
  } as ScheduleQuestion;
  render(() => <EventLoss question={question} photo={false} only={false} onAnswer={() => {}} />);
  return screen.getByRole("dialog");
}

describe("the question before a save", () => {
  it.each([
    [{ loses: true, warnings: ["The dress code goes."] }, "Saving takes away something you had:"],
    [{ warnings: ["The dress code goes."] }, "Saving may take away something you had:"],
    [{}, "Saving may take away something you had."],
  ])("for %j says %s", (preview, says) => {
    expect(ask(preview).querySelector("h2 + p")!.textContent).toBe(says);
  });

  it("sets the event's name apart from its own words", () => {
    ask({ loses: true }, "ערב חינה");
    expect(document.querySelector("h2")!.textContent).toBe("Save \u2068ערב חינה\u2069?");
  });
});
