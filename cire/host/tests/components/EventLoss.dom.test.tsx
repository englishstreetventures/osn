import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import EventLoss from "../../src/components/EventLoss";
import type { ScheduleQuestion } from "../../src/lib/schedule-editor";
import { EMPTY_PLAN } from "../test-support/event-server";

afterEach(cleanup);

function ask(
  preview: Partial<ScheduleQuestion["preview"]>,
  name = "Ceremony",
  kind: ScheduleQuestion["kind"] = "save",
  photo = false,
) {
  const question = {
    kind,
    name,
    preview: { changeId: "chg", plan: EMPTY_PLAN, warnings: [], clears: null, ...preview },
  } as ScheduleQuestion;
  render(() => <EventLoss question={question} photo={photo} only={false} onAnswer={() => {}} />);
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

describe("the question before a delete", () => {
  const BACK =
    "You can bring it back from Change history, under Spreadsheet, but without its photo, its questions, its replies or its seating.";

  it.each([
    ["nothing else", {}],
    ["replies", { invitationRemoves: 3, replyRemoves: 2 }],
    ["a budget item", { budgetLinesLost: 1 }],
  ])("says where the event can be brought back from, with %s to lose", (_with, preview) => {
    expect(ask(preview, "Ceremony", "delete").textContent).toContain(BACK);
  });

  it("says of a budget item only what is its own", () => {
    ask({ budgetLinesLost: 1 }, "Ceremony", "delete");
    expect([...document.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Its guest count on 1 budget item priced per guest, which does not come back",
    ]);
  });

  it.each([
    [true, ["Its photo"]],
    [false, []],
  ])("lists the photo only where there is one: %s", (photo, lines) => {
    ask({}, "Ceremony", "delete", photo);
    expect([...document.querySelectorAll("li")].map((li) => li.textContent)).toEqual(lines);
  });

  it("says nothing of it before a save", () => {
    expect(ask({ loses: true }).textContent).not.toContain("Change history");
  });
});
