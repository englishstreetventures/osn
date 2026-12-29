import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

import { cardButton, eventForm, openEventsAt, resetEventPage } from "../test-support/event-page";
import { createEventServer } from "../test-support/event-server";

const ask = vi.spyOn(window, "confirm");

afterEach(() => {
  cleanup();
  resetEventPage();
  ask.mockReset();
});

describe("choosing to stay with words unsaved", () => {
  it.each([
    ["Cancel", 1280, () => screen.getByRole("button", { name: "Cancel" })],
    ["another event", 1280, () => cardButton("Reception")],
    ["Cancel on a phone", 390, () => screen.getByRole("button", { name: "Cancel" })],
  ])("after a press on %s puts the cursor back in the field", async (_press, width, target) => {
    ask.mockReturnValue(false);
    await openEventsAt(createEventServer(), width, 844);
    await userEvent.click(cardButton("Ceremony"));
    await eventForm();
    const address = screen.getByLabelText<HTMLTextAreaElement>("Address");
    await userEvent.fill(address, "12 Chapel Street");
    await userEvent.click(target());
    expect(ask).toHaveBeenCalledOnce();
    await waitFor(() => expect(document.activeElement).toBe(address));
    expect(address.value).toBe("12 Chapel Street");
  });
});
