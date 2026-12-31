import type { SendOutcome } from "@cire/ui/help/help-form";
import type { NewSupportRequest } from "@cire/ui/lib/support-requests";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import HelpAsk from "../../src/components/HelpAsk";
import type { HelpPlace } from "../../src/lib/help-pages";

beforeAll(async () => {
  await import("@cire/ui/help/help-form");
});

afterEach(cleanup);

const BILLING: HelpPlace = { page: "vendor/billing", orgId: "org_1", name: "Rosewood Barn" };

function ask(outcome: SendOutcome = { ok: true, reference: "CS-7K4M2Q" }) {
  const send = vi.fn<(request: NewSupportRequest) => Promise<SendOutcome>>(async () => outcome);
  const [place, setPlace] = createSignal<HelpPlace>(BILLING);
  render(() => <HelpAsk label="Help with this page" place={place()} send={send} />);
  return {
    send,
    move: (next: HelpPlace) => {
      setPlace(next);
      flush();
    },
  };
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const open = async () => {
  press("Help with this page");
  await screen.findByLabelText("How can we help?");
};
const box = () => screen.getByLabelText<HTMLTextAreaElement>("How can we help?");
const address = () => screen.getByRole<HTMLInputElement>("textbox", { name: /email address/i });
const type = (value: string) => fireEvent.input(box(), { target: { value } });

describe("asking for help", () => {
  it("opens in place, on its heading, and gives focus back to its button", async () => {
    ask();
    await open();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Ask for help" })),
    );
    expect(screen.queryByRole("button", { name: "Help with this page" })).toBeNull();
    press("Close");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Help with this page" }),
    );
  });

  it("sends the page and the organisation, and no address of its own", async () => {
    const { send } = ask();
    await open();
    expect(document.body.textContent).toContain("Rosewood Barn");
    expect(address().value).toBe("");
    type("The card was refused.");
    press("Send");
    await screen.findByText("CS-7K4M2Q");
    expect(send).toHaveBeenCalledWith({
      text: "The card was refused.",
      replyTo: undefined,
      about: { page: "vendor/billing", orgId: "org_1" },
    });
  });

  it("sends nothing of the page or the organisation once they are removed", async () => {
    const { send } = ask();
    await open();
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

  it("sends no page and no organisation from the Help page, and names neither", async () => {
    const { send, move } = ask();
    move({ page: "vendor/help" });
    await open();
    expect(screen.queryByText("What this is about")).toBeNull();
    type("How do I share this?");
    press("Send");
    await screen.findByText("CS-7K4M2Q");
    expect(send.mock.calls[0]![0].about).toBeUndefined();
  });

  it("stays about the page it was opened on, and keeps the words through a close", async () => {
    const { move } = ask();
    await open();
    type("Half a thought");
    move({ page: "vendor/enquiries" });
    expect(document.body.textContent).toContain("Billing");
    press("Close");
    await open();
    expect(box().value).toBe("Half a thought");
    expect(document.body.textContent).toContain("Enquiries");
    expect(document.body.textContent).not.toContain("Rosewood Barn");
  });

  it("starts afresh after one is sent", async () => {
    ask();
    await open();
    type("Sent already");
    press("Send");
    await screen.findByText("CS-7K4M2Q");
    press("Close");
    await open();
    expect(box().value).toBe("");
  });

  it("keeps the words where they are when it could not send, with the support address", async () => {
    ask({ ok: false, reason: "failed" });
    await open();
    type("Still here");
    press("Send");
    expect((await screen.findByRole("alert")).textContent).toContain("We couldn't send this.");
    expect(box().value).toBe("Still here");
    expect(screen.getByRole("link").getAttribute("href")).toMatch(/^mailto:.+@/);
  });
});
