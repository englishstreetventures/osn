import type { SendOutcome } from "@cire/ui/help/help-form";
import type { NewSupportRequest } from "@cire/ui/lib/support-requests";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import HelpAsk from "../../src/components/HelpAsk";
import type { VendorHelpPlace } from "../../src/lib/help";
import type { ListingNames } from "../../src/lib/listing-names";
import { deferred } from "../test-support/deferred";

beforeAll(async () => {
  await import("@cire/ui/help/help-form");
});

afterEach(cleanup);

const BILLING: VendorHelpPlace = { page: "vendor/billing", orgId: "org_1" };

function ask(outcome: SendOutcome = { ok: true, reference: "CS-7K4M2Q" }) {
  const send = vi.fn<(request: NewSupportRequest) => Promise<SendOutcome>>(async () => outcome);
  const [name, setName] = createSignal<string | undefined>("The Old Barn");
  const names: ListingNames = {
    nameOf: (orgId) => (orgId === "org_1" ? name() : undefined),
    want: vi.fn(),
    saved: vi.fn(),
  };
  const [place, setPlace] = createSignal<VendorHelpPlace>(BILLING);
  render(() => <HelpAsk label="Help with this page" place={place()} names={names} send={send} />);
  return {
    send,
    names,
    rename: (next: string | undefined) => {
      setName(next);
      flush();
    },
    move: (next: VendorHelpPlace) => {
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
    expect(document.body.textContent).toContain("The Old Barn");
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
    expect(document.body.textContent).not.toContain("The Old Barn");
  });

  it("names the listing the request will carry, or none, and asks for it as it opens", async () => {
    const { names, rename } = ask();
    rename(undefined);
    await open();
    const about = () => screen.getByRole("button", { name: "Remove" }).parentElement!.textContent;
    expect(about()).toBe("What this is aboutBillingRemove");
    expect(names.want).toHaveBeenCalledWith("org_1");
    rename("The Old Barn");
    expect(about()).toContain("The Old Barn");
  });

  it("shows another listing's request before its name is read, though the last was removed", async () => {
    const { move } = ask();
    await open();
    press("Remove");
    press("Close");
    move({ ...BILLING, orgId: "org_2" });
    await open();
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
  });

  it("keeps the listing out when it is saved under another name", async () => {
    const { rename } = ask();
    await open();
    press("Remove");
    rename("The New Barn");
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("sends what it was opened on, though the vendor has moved on", async () => {
    const { send, move } = ask();
    await open();
    move({ page: "vendor/listing", orgId: "org_2" });
    type("The card was refused.");
    press("Send");
    await screen.findByText("CS-7K4M2Q");
    expect(send.mock.calls[0]![0].about).toEqual({ page: "vendor/billing", orgId: "org_1" });
  });

  it("shows the reference on reopening, when it was closed while the message was going", async () => {
    const { send } = ask();
    const going = deferred<SendOutcome>();
    send.mockReturnValueOnce(going.promise);
    await open();
    type("On its way");
    press("Send");
    press("Close");
    going.resolve({ ok: true, reference: "CS-7K4M2Q" });
    await going.promise;
    press("Help with this page");
    expect(await screen.findByText("CS-7K4M2Q")).toBeTruthy();
    press("Close");
    await open();
    expect(box().value).toBe("");
    expect(screen.queryByText("CS-7K4M2Q")).toBeNull();
  });

  it("keeps the words through a close after a send that failed", async () => {
    ask({ ok: false, reason: "failed" });
    await open();
    type("Still here");
    fireEvent.input(address(), { target: { value: "rosa@example.test" } });
    press("Send");
    await screen.findByRole("alert");
    press("Close");
    await open();
    expect(box().value).toBe("Still here");
    expect(address().value).toBe("rosa@example.test");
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
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Ask for help" })),
    );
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
