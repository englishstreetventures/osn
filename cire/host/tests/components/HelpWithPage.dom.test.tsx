import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";

import HelpWithPage, { PlanFullHelp } from "../../src/components/HelpWithPage";
import { WithHelp } from "../test-support/help";

afterEach(cleanup);

it.each([
  ["the foot of a page", () => <HelpWithPage />],
  ["a line of a notice", () => <PlanFullHelp look="line" />],
  ["a button of a notice", () => <PlanFullHelp look="button" />],
])("has the form's code on the way before a press, from %s", (_where, draw) => {
  const warm = vi.fn();
  render(() => (
    <WithHelp ask={() => {}} warm={warm}>
      {draw()}
    </WithHelp>
  ));
  const way = screen.getByRole("button");
  expect(warm).not.toHaveBeenCalled();
  way.focus();
  expect(warm).toHaveBeenCalledTimes(1);
  fireEvent.pointerEnter(way.parentElement!);
  expect(warm).toHaveBeenCalledTimes(2);
});
