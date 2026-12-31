import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import HelpPage from "../../src/help/help-page";
import {
  createSupportRequests,
  type SupportRequests,
  type SupportTicket,
  type TicketRead,
} from "../../src/lib/support-requests";
import { deferred } from "../test-support/deferred";

afterEach(cleanup);

const EMAIL = "support@example.test";

const ticket = (id: string, over: Partial<SupportTicket> = {}): SupportTicket => ({
  id,
  reference: `CS-${id}`,
  status: "answered",
  about: { page: `host/${id}`, subject: { id: "wed_1", name: "Anna & Ben" } },
  createdAt: 0,
  lastMessageAt: 1,
  unread: false,
  ...over,
});

const FIRST = ticket("first");
const SECOND = ticket("second", {
  about: { page: "host/second", reason: "plan_full" },
  unread: true,
});

const opened = ({ unread: _unread, ...rest }: SupportTicket): TicketRead => ({
  ok: true,
  ticket: rest,
  messages: [
    { id: "a", author: "customer", text: `Asked on ${rest.id}`, createdAt: 0 },
    { id: "b", author: "support", text: `Answer to ${rest.id}`, createdAt: 1 },
  ],
});

function page(options: { at?: string; list?: readonly SupportTicket[] | null } = {}) {
  const [route, setRoute] = createSignal<{ readonly ticketId?: string }>({ ticketId: options.at });
  const setAt = (ticketId?: string) => setRoute({ ticketId });
  const [tickets, setTickets] = createSignal<readonly SupportTicket[] | null>(null);
  const [sent, setSent] = createSignal(0);
  const answer = options.list === undefined ? [FIRST, SECOND] : options.list;
  const support = {
    tickets,
    sent,
    readTickets: vi.fn<SupportRequests["readTickets"]>(async () => {
      await Promise.resolve();
      if (answer) setTickets(answer.map((each) => ({ ...each })));
      return answer !== null;
    }),
    readTicket: vi.fn<SupportRequests["readTicket"]>(async (id) =>
      opened(id === "second" ? SECOND : ticket(id)),
    ),
    writeAgain: vi.fn<SupportRequests["writeAgain"]>(async () => ({ ok: true })),
    close: vi.fn<SupportRequests["close"]>(async () => ({ ok: true })),
  };
  render(() => (
    <HelpPage
      support={support}
      ticketId={route().ticketId}
      onOpen={setAt}
      onBack={() => setAt()}
      pageWords={(key) => `Words for ${key}`}
      supportEmail={EMAIL}
      ask={<button type="button">Ask for help</button>}
    />
  ));
  flush();
  const send = () => {
    setSent((count) => count + 1);
    flush();
  };
  return { support, setAt, setTickets, send };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const row = (id: string) => screen.findByRole("button", { name: new RegExp(`host/${id}`) });
const entry = () => screen.findByRole("article");

describe("the list", () => {
  it("shows a wait, then each request in the words its page and its reason have", async () => {
    page();
    expect(screen.getByRole("status").textContent).toBe("Loading your requests…");
    expect((await row("first")).textContent).toContain("Words for host/first");
    expect((await row("first")).textContent).toContain("Anna & Ben");
    expect((await row("second")).textContent).toContain("Our plan is full");
    expect((await row("second")).textContent).toContain("New answer");
    expect(screen.queryByRole("status")).toBeNull();
    expect(document.querySelector("[aria-busy]")).toBeNull();
    expect(button("Ask for help")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Help" })).toBeTruthy();
  });

  it("reads the list again for a request sent from it, and not while one is open", async () => {
    const { support, setAt, setTickets, send } = page();
    await row("first");
    support.readTickets.mockImplementationOnce(async () => {
      setTickets([ticket("third"), FIRST, SECOND]);
      return true;
    });
    send();
    expect(await row("third")).toBeTruthy();
    expect(support.readTickets).toHaveBeenCalledTimes(2);
    setAt("first");
    flush();
    await entry();
    send();
    expect(support.readTickets).toHaveBeenCalledTimes(2);
  });

  it("keeps the list, and says nothing, when reading it again fails", async () => {
    const { support, send } = page();
    await row("first");
    support.readTickets.mockResolvedValueOnce(false);
    send();
    await support.readTickets.mock.results[1]!.value;
    flush();
    expect(await row("first")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when it could not load, with the support address and one press to try again", async () => {
    const { support } = page({ list: null });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn't load your requests.");
    expect(screen.getByRole("link", { name: EMAIL }).getAttribute("href")).toBe(`mailto:${EMAIL}`);
    const again = deferred<boolean>();
    support.readTickets.mockReturnValueOnce(again.promise);
    fireEvent.click(button("Try again"));
    expect(await screen.findByRole("button", { name: "Checking…" })).toBeTruthy();
    again.resolve(false);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    expect(support.readTickets).toHaveBeenCalledTimes(2);
  });

  describe("when a second read is asked for before the first has answered", () => {
    const LIST = () => Response.json({ tickets: [FIRST] });
    const FAULT = () => Response.json({ error: "support_unavailable" }, { status: 503 });

    function twoReads() {
      const answers = [deferred<Response>(), deferred<Response>()] as const;
      const reads: Promise<boolean | null>[] = [];
      const support = createSupportRequests({
        as: "host",
        apiBase: "https://api.test",
        authFetch: () => answers[reads.length === 0 ? 0 : 1].promise,
        profile: "usr_anna",
        onOtherPerson: () => {},
      });
      const readTickets = () => {
        const read = support.readTickets();
        reads.push(read);
        return read;
      };
      const [sent, setSent] = createSignal(0);
      render(() => (
        <HelpPage
          support={{ ...support, sent, readTickets }}
          ticketId={undefined}
          onOpen={() => {}}
          onBack={() => {}}
          pageWords={(key) => key}
          supportEmail={EMAIL}
          ask={null}
        />
      ));
      flush();
      setSent(1);
      flush();
      return async (which: 0 | 1, answer: Response) => {
        answers[which].resolve(answer);
        await reads[which];
        await Promise.resolve();
        flush();
      };
    }

    it("goes on saying that the second failed, though the first then answers", async () => {
      const land = twoReads();
      await land(1, FAULT());
      expect(screen.getByRole("alert")).toBeTruthy();
      await land(0, LIST());
      expect(screen.getByRole("alert")).toBeTruthy();
    });

    it("says nothing of the first failing, and shows the second's list", async () => {
      const land = twoReads();
      await land(0, FAULT());
      expect(screen.queryByRole("alert")).toBeNull();
      await land(1, LIST());
      expect(screen.getAllByRole("listitem")).toHaveLength(1);
    });
  });
});

describe("one request", () => {
  it("opens from its row, takes focus, and gives it back to the row", async () => {
    const { support } = page();
    const second = await row("second");
    second.focus();
    fireEvent.click(second);
    expect(within(await entry()).getByText("Answer to second")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("article")));
    fireEvent.click(button(/All requests/));
    await waitFor(() => expect(support.readTickets).toHaveBeenCalledTimes(2));
    await support.readTickets.mock.results[1]!.value;
    flush();
    expect(document.activeElement).toBe(await row("second"));
  });

  it("gives focus back once the list has loaded, when it was opened by its address", async () => {
    page({ at: "second" });
    await entry();
    expect(document.activeElement).toBe(document.body);
    button(/All requests/).focus();
    fireEvent.click(button(/All requests/));
    await waitFor(async () => expect(document.activeElement).toBe(await row("second")));
  });

  it("waits in words, with focus on nothing of the outline", async () => {
    const { support } = page();
    const first = await row("first");
    const read = deferred<TicketRead>();
    support.readTicket.mockReturnValueOnce(read.promise);
    first.focus();
    fireEvent.click(first);
    flush();
    expect(screen.getByText("Loading this request…").tagName).toBe("OUTPUT");
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "Help" }));
    read.resolve(opened(FIRST));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("article")));
    expect(screen.queryByText("Loading this request…")).toBeNull();
  });

  it("does not take focus from where the person has moved it", async () => {
    const { support } = page();
    const first = await row("first");
    const read = deferred<TicketRead>();
    support.readTicket.mockReturnValueOnce(read.promise);
    first.focus();
    fireEvent.click(first);
    button(/All requests/).focus();
    read.resolve(opened(FIRST));
    await entry();
    expect(document.activeElement).toBe(button(/All requests/));
  });

  it("shows only the request the address names, whichever answer comes last", async () => {
    const { support, setAt } = page();
    await row("first");
    const slow = deferred<TicketRead>();
    support.readTicket.mockReturnValueOnce(slow.promise);
    setAt("first");
    flush();
    setAt("second");
    flush();
    expect(within(await entry()).getByText("Answer to second")).toBeTruthy();
    slow.resolve(opened(FIRST));
    await slow.promise;
    flush();
    expect(screen.queryByText("Answer to first")).toBeNull();
    expect(screen.getByText("Answer to second")).toBeTruthy();
  });

  it("drops a half-written message when another request opens", async () => {
    const { setAt } = page({ at: "first" });
    await entry();
    fireEvent.click(button("Write again"));
    fireEvent.input(screen.getByLabelText("Your message"), { target: { value: "For the first" } });
    setAt("second");
    flush();
    await screen.findByText("Answer to second");
    fireEvent.click(button("Write again"));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Your message").value).toBe("");
  });

  it("keeps a half-written message, and reads nothing, when the address names the same request again", async () => {
    const { support, setAt } = page({ at: "first" });
    await entry();
    fireEvent.click(button("Write again"));
    const box = await screen.findByLabelText<HTMLTextAreaElement>("Your message");
    fireEvent.input(box, { target: { value: "For my eyes" } });
    setAt("first");
    flush();
    expect(screen.getByLabelText("Your message")).toBe(box);
    expect(box.value).toBe("For my eyes");
    expect(support.readTicket).toHaveBeenCalledTimes(1);
  });

  it("shows what was written again, and Sent, before the box closes", async () => {
    const { support } = page({ at: "first" });
    await entry();
    fireEvent.click(button("Write again"));
    fireEvent.input(screen.getByLabelText("Your message"), { target: { value: "Once more" } });
    fireEvent.click(button("Send"));
    await screen.findByText("Once more", { selector: "p" });
    expect(support.writeAgain).toHaveBeenCalledWith("first", "Once more");
    expect(within(await entry()).getByText("Sent")).toBeTruthy();
    expect(button("Write again")).toBeTruthy();
    expect(support.readTicket).toHaveBeenCalledTimes(1);
  });

  it("keeps the entry as it was when a message did not go", async () => {
    const { support } = page({ at: "first" });
    support.writeAgain.mockResolvedValue({ ok: false, reason: "ticket_full" });
    await entry();
    fireEvent.click(button("Write again"));
    fireEvent.input(screen.getByLabelText("Your message"), { target: { value: "Once more" } });
    fireEvent.click(button("Send"));
    expect((await screen.findByRole("alert")).textContent).toContain("This request is full");
    expect(screen.queryByText("Once more", { selector: "p" })).toBeNull();
    expect(within(await entry()).getByText("Answered")).toBeTruthy();
  });

  it("closes, and reads Closed; or stays answered when it could not", async () => {
    const { support } = page({ at: "first" });
    support.close.mockResolvedValueOnce({ ok: false, reason: "failed" });
    await entry();
    fireEvent.click(button("That fixed it"));
    expect((await screen.findByRole("alert")).textContent).toContain("We couldn't close this.");
    expect(within(await entry()).getByText("Answered")).toBeTruthy();
    fireEvent.click(button("That fixed it"));
    await waitFor(async () => expect(within(await entry()).getByText("Closed")).toBeTruthy());
    expect(support.close).toHaveBeenCalledWith("first");
  });
});

describe("a request that does not open", () => {
  const refused = (reason: "not_found" | "failed") => {
    const made = page({ list: [] });
    made.support.readTicket.mockResolvedValue({ ok: false, reason });
    made.setAt("theirs");
    flush();
    return made;
  };

  it("says it is not there for this account, and shows nothing of it", async () => {
    refused("not_found");
    const words = await screen.findByText("We can't find this request");
    expect(document.activeElement?.contains(words)).toBe(true);
    expect(document.activeElement?.contains(button(/All requests/))).toBe(false);
    expect(screen.queryByRole("article")).toBeNull();
    expect(document.body.textContent).not.toContain("theirs");
    fireEvent.click(button(/All requests/));
    expect(await screen.findByText("No requests yet")).toBeTruthy();
  });

  it("offers to try again when the read failed", async () => {
    const { support } = refused("failed");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "We couldn't load this request.",
    );
    support.readTicket.mockResolvedValue(opened(FIRST));
    fireEvent.click(button("Try again"));
    expect(await screen.findByText("Answer to first")).toBeTruthy();
  });
});
