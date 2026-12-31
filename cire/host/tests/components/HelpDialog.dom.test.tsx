import type { SendOutcome } from "@cire/ui/help/help-form";
import type { NewSupportRequest } from "@cire/ui/lib/support-requests";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import HelpDialog from "../../src/components/HelpDialog";
import { HELP_PAGE, type HostHelpPlace } from "../../src/lib/help";
import { deferred } from "../test-support/deferred";

afterEach(cleanup);

const GUESTS: HostHelpPlace = {
  page: "host/guests/edit",
  weddingId: "wed_a",
  weddingName: "Anna & Ben",
};

function dialog(outcome: SendOutcome = { ok: true, reference: "CS-7K4M2Q" }) {
  const send = vi.fn<(request: NewSupportRequest) => Promise<SendOutcome>>(async () => outcome);
  const [asked, setAsked] = createSignal<HostHelpPlace>(GUESTS);
  const [open, setOpen] = createSignal(true);
  render(() => (
    <HelpDialog open={open()} place={asked()} send={send} onClose={() => setOpen(false)} />
  ));
  const ask = async (place: HostHelpPlace) => {
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    setAsked(place);
    setOpen(true);
    flush();
  };
  return { send, ask };
}

const box = () => screen.getByLabelText<HTMLTextAreaElement>("How can we help?");
const address = () => screen.getByRole<HTMLInputElement>("textbox", { name: /email address/i });
const type = (value: string) => fireEvent.input(box(), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("asking for help", () => {
  it("shows the page and the wedding, with an empty address, and sends their ids", async () => {
    const { send } = dialog();
    expect(screen.getByRole("dialog", { name: "Ask for help" }).textContent).toContain(
      "Guests: Edit",
    );
    expect(screen.getByRole("dialog").textContent).toContain("Anna & Ben");
    expect(address().value).toBe("");
    type("The import stopped.");
    press("Send");
    expect(await screen.findByText("CS-7K4M2Q")).toBeTruthy();
    expect(send).toHaveBeenCalledWith({
      text: "The import stopped.",
      replyTo: undefined,
      about: { page: "host/guests/edit", weddingId: "wed_a", reason: undefined },
    });
  });

  it("sends nothing of the page or the wedding once they are removed", async () => {
    const { send } = dialog();
    press("Remove");
    type("Something else.");
    press("Send");
    await screen.findByText("CS-7K4M2Q");
    expect(send).toHaveBeenCalledWith({
      text: "Something else.",
      replyTo: undefined,
      about: undefined,
    });
  });

  it("sends no page and no wedding from the Help page, and names neither", async () => {
    const { send, ask } = dialog();
    press("Close");
    await ask({ page: HELP_PAGE });
    expect(screen.queryByText("What this is about")).toBeNull();
    type("How do I share this?");
    press("Send");
    await screen.findByText("CS-7K4M2Q");
    expect(send.mock.calls[0]![0].about).toBeUndefined();
  });

  it("says a full plan is what it is about, and sends the reason", async () => {
    const { send, ask } = dialog();
    press("Close");
    await ask({ ...GUESTS, reason: "plan_full" });
    expect(screen.getByRole("dialog").textContent).toContain("Our plan is full");
    type("We have more guests.");
    press("Send");
    await screen.findByText("CS-7K4M2Q");
    expect(send.mock.calls[0]![0].about).toEqual({
      page: "host/guests/edit",
      weddingId: "wed_a",
      reason: "plan_full",
    });
  });

  it("keeps the words and the address through a close, and says where it is asked from now", async () => {
    const { ask } = dialog({ ok: false, reason: "failed" });
    type("Half a thought");
    fireEvent.input(address(), { target: { value: "anna@example.test" } });
    press("Close");
    await ask({ ...GUESTS, page: "host/budget/index" });
    expect(box().value).toBe("Half a thought");
    expect(address().value).toBe("anna@example.test");
    expect(screen.getByRole("dialog").textContent).toContain("Budget");
  });

  it("keeps the words and the address through a close after a send that failed", async () => {
    const { ask } = dialog({ ok: false, reason: "failed" });
    type("Still here");
    fireEvent.input(address(), { target: { value: "anna@example.test" } });
    press("Send");
    await screen.findByRole("alert");
    press("Close");
    await ask(GUESTS);
    expect(box().value).toBe("Still here");
    expect(address().value).toBe("anna@example.test");
  });

  it("shows, and sends, what the next ask is about, though the last was removed", async () => {
    const { send, ask } = dialog();
    press("Remove");
    type("We have more guests.");
    press("Close");
    await ask({ ...GUESTS, reason: "plan_full" });
    expect(screen.getByRole("dialog").textContent).toContain("Our plan is full");
    expect(box().value).toBe("We have more guests.");
    press("Send");
    await screen.findByText("CS-7K4M2Q");
    expect(send.mock.calls[0]![0].about).toEqual({
      page: "host/guests/edit",
      weddingId: "wed_a",
      reason: "plan_full",
    });
  });

  it("shows another wedding of the same name, though the last was removed", async () => {
    const { ask } = dialog();
    press("Remove");
    press("Close");
    await ask({ ...GUESTS, weddingId: "wed_b" });
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
  });

  it("shows the reference on reopening, when it was closed while the message was going", async () => {
    const { send, ask } = dialog();
    const going = deferred<SendOutcome>();
    send.mockReturnValueOnce(going.promise);
    type("On its way");
    press("Send");
    press("Close");
    going.resolve({ ok: true, reference: "CS-7K4M2Q" });
    await going.promise;
    await ask(GUESTS);
    expect(await screen.findByText("CS-7K4M2Q")).toBeTruthy();
    press("Close");
    await ask(GUESTS);
    expect(box().value).toBe("");
  });

  it("starts afresh after one is sent", async () => {
    const { ask } = dialog();
    type("Sent already");
    press("Send");
    await screen.findByText("CS-7K4M2Q");
    press("Close");
    await ask(GUESTS);
    expect(box().value).toBe("");
    expect(screen.queryByText("CS-7K4M2Q")).toBeNull();
  });

  it("keeps the words where they are when it could not send, with the support address", async () => {
    dialog({ ok: false, reason: "failed" });
    type("Still here");
    press("Send");
    expect((await screen.findByRole("alert")).textContent).toContain("We couldn't send this.");
    expect(box().value).toBe("Still here");
    expect(screen.getByRole("link").getAttribute("href")).toMatch(/^mailto:.+@/);
  });
});
