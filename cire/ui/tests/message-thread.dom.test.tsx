import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clockTime, dividerLabel } from "../src/lib/message-time";
import { revealedLine, spokenPrefix } from "../src/message-bubble";
import MessageThread, { type MessageThreadItem } from "../src/message-thread";

afterEach(cleanup);

const MINUTE = 60_000;
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const T0 = isoToEpochMilliseconds("2026-10-14T00:00:00Z");

const msg = (over: Partial<MessageThreadItem> & { id: string }): MessageThreadItem => ({
  from: "them",
  body: `Body of ${over.id}`,
  sentAt: T0,
  ...over,
});

function fillOf(words: string): HTMLElement {
  const item = screen.getByText(words).closest("[data-mine]");
  if (!(item instanceof HTMLElement)) throw new Error(`no message holds "${words}"`);
  const fill = item.querySelector<HTMLElement>("[data-message-fill]");
  if (!fill) throw new Error(`"${words}" has no fill`);
  return fill;
}

describe("MessageThread messages", () => {
  const two = [
    msg({ id: "a", from: "me", body: "From me", sentAt: T0 }),
    msg({ id: "b", from: "them", body: "From them", sentAt: T0 + MINUTE }),
  ];

  it("draws your messages and theirs differently", () => {
    render(() => <MessageThread messages={two} emptyHint="Hint" />);
    expect(screen.queryByText("No messages yet")).not.toBeInTheDocument();
    expect(fillOf("From me").className).not.toBe(fillOf("From them").className);
  });

  it("marks whose each message is where the portals' tests look", () => {
    render(() => <MessageThread messages={two} emptyHint="Hint" />);
    expect(screen.getByText("From me").closest("[data-mine]")).toHaveAttribute("data-mine", "true");
    expect(screen.getByText("From them").closest("[data-mine]")).toHaveAttribute(
      "data-mine",
      "false",
    );
  });

  it("tells a screen reader who wrote each message and when", () => {
    render(() => <MessageThread messages={two} emptyHint="Hint" />);
    const mine = screen.getByText("From me").closest("li");
    const theirs = screen.getByText("From them").closest("li");
    expect(mine?.textContent).toContain(`You wrote at ${clockTime(T0)}: `);
    expect(theirs?.textContent).toContain(`They wrote at ${clockTime(T0 + MINUTE)}: `);
  });

  it("says a message waiting for the vendor has not been delivered", () => {
    render(() => (
      <MessageThread
        messages={[msg({ id: "pending", from: "me", body: "Waiting", undelivered: true })]}
        emptyHint="Hint"
      />
    ));
    expect(screen.getByText("Waiting").closest("li")?.textContent).toContain(
      `You wrote at ${clockTime(T0)}, not delivered yet: `,
    );
  });

  it("puts the oldest first, whatever order the list arrives in", () => {
    render(() => <MessageThread messages={[two[1]!, two[0]!]} emptyHint="Hint" />);
    const words = [...document.querySelectorAll("[data-message-fill]")].map((el) =>
      el.textContent?.replace(/^.*?: /, ""),
    );
    expect(words).toEqual(["From me", "From them"]);
  });

  it("opens each segment with one time line that names its list", () => {
    const thread = [
      msg({ id: "a", sentAt: T0 }),
      msg({ id: "b", sentAt: T0 + 30 * MINUTE }),
      msg({ id: "c", sentAt: T0 + 3 * 60 * MINUTE }),
    ];
    render(() => <MessageThread messages={thread} emptyHint="Hint" />);
    const lists = screen.getAllByRole("list");
    expect(lists).toHaveLength(2);
    expect(lists.map((list) => list.querySelectorAll("li").length)).toEqual([2, 1]);
    for (const [index, list] of lists.entries()) {
      const label = document.getElementById(list.getAttribute("aria-labelledby") ?? "");
      expect(label?.textContent).toBe(dividerLabel(thread[index === 0 ? 0 : 2]!.sentAt));
      expect(label?.closest("time")).not.toBeNull();
    }
  });

  it("measures a time line from the clock, and gives the moment to a machine", () => {
    vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: T0 + MINUTE });
    try {
      render(() => <MessageThread messages={[msg({ id: "a", sentAt: T0 })]} emptyHint="Hint" />);
      const line = screen.getByText(/^Today /);
      expect(line).toHaveAttribute("datetime", "2026-10-14T00:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds one sender's run close and spaces a change of sender", () => {
    const thread = [
      msg({ id: "a", from: "them", body: "First", sentAt: T0 }),
      msg({ id: "b", from: "them", body: "Same sender", sentAt: T0 + MINUTE }),
      msg({ id: "c", from: "me", body: "Other sender", sentAt: T0 + 2 * MINUTE }),
    ];
    render(() => <MessageThread messages={thread} emptyHint="Hint" />);
    const item = (words: string) => screen.getByText(words).closest("li")!;
    expect(item("First").className).toMatch(/\bbase:mt-2\b/);
    expect(item("Same sender").className).toMatch(/\bbase:mt-1\b/);
    expect(item("Other sender").className).toMatch(/\bbase:mt-3\b/);
  });

  describe("a named person's messages", () => {
    const named = [
      msg({ id: "a", sender: "Priya Raman", body: "First", sentAt: T0 }),
      msg({ id: "b", sender: "Priya Raman", body: "Second", sentAt: T0 + MINUTE }),
      msg({ id: "c", sender: "Sam Lee", body: "Third", sentAt: T0 + 2 * MINUTE }),
      msg({ id: "d", from: "me", body: "Fourth", sentAt: T0 + 3 * MINUTE }),
    ];
    const item = (words: string) => screen.getByText(words).closest("li")!;
    const nameOver = (words: string) => item(words).querySelector("[data-sender]");

    it("open with the name, once a run, and a second person starts a run of their own", () => {
      render(() => <MessageThread messages={named} emptyHint="Hint" />);
      expect(nameOver("First")).toHaveTextContent("Priya Raman");
      expect(nameOver("Second")).toBeNull();
      expect(nameOver("Third")).toHaveTextContent("Sam Lee");
      expect(nameOver("Fourth")).toBeNull();
    });

    it("open with the name again under a new time line", () => {
      render(() => (
        <MessageThread
          messages={[named[0]!, { ...named[1]!, sentAt: T0 + 3 * 60 * MINUTE }]}
          emptyHint="Hint"
        />
      ));
      expect(nameOver("Second")).toHaveTextContent("Priya Raman");
    });

    it("are read with the name each time, and the name on screen is not read twice", () => {
      render(() => <MessageThread messages={named} emptyHint="Hint" />);
      expect(item("First")).toHaveAccessibleName(`Priya Raman wrote at ${clockTime(T0)}: First`);
      expect(item("Second")).toHaveAccessibleName(
        `Priya Raman wrote at ${clockTime(T0 + MINUTE)}: Second`,
      );
      expect(nameOver("First")).toHaveAttribute("aria-hidden", "true");
    });

    it("stay on the reader's side when a colleague wrote them", () => {
      render(() => (
        <MessageThread
          messages={[
            msg({ id: "a", from: "me", sender: "Priya Raman", body: "Hers", sentAt: T0 }),
            msg({ id: "b", from: "me", body: "Mine", sentAt: T0 + MINUTE }),
          ]}
          emptyHint="Hint"
        />
      ));
      expect(item("Hers")).toHaveAttribute("data-mine", "true");
      expect(fillOf("Hers").className).toBe(fillOf("Mine").className);
      expect(item("Hers")).toHaveAccessibleName(`Priya Raman wrote at ${clockTime(T0)}: Hers`);
      expect(item("Mine")).toHaveAccessibleName(`You wrote at ${clockTime(T0 + MINUTE)}: Mine`);
      expect(nameOver("Mine")).toHaveTextContent(/^You$/);
      expect(nameOver("Mine")).toHaveAttribute("aria-hidden", "true");
    });

    it('mark the reader\'s own as "You" only straight after someone else on their side', () => {
      const mine = (id: string, minute: number) =>
        msg({ id, from: "me", body: id, sentAt: T0 + minute * MINUTE });
      render(() => (
        <MessageThread
          messages={[
            mine("opens the thread", 0),
            msg({ id: "theirs", sender: "Sam Lee", sentAt: T0 + MINUTE }),
            mine("after theirs", 2),
            msg({ id: "b", from: "me", sender: "Priya Raman", sentAt: T0 + 3 * MINUTE }),
            mine("after hers", 4),
            mine("goes on", 5),
            msg({ id: "c", from: "me", byAnother: "A colleague", sentAt: T0 + 6 * MINUTE }),
            mine("after no name", 7),
            msg({ id: "d", from: "me", sender: "Priya Raman", sentAt: T0 + 8 * MINUTE }),
            mine("under a time line", 200),
          ]}
          emptyHint="Hint"
        />
      ));
      expect(nameOver("after hers")).toHaveTextContent(/^You$/);
      expect(nameOver("after no name")).toHaveTextContent(/^You$/);
      for (const words of ["opens the thread", "after theirs", "goes on", "under a time line"]) {
        expect(nameOver(words)).toBeNull();
      }
    });

    it("part from the reader's own whatever they are called, and from an unnamed person's", () => {
      const colleague = (id: string, minute: number, sender?: string) =>
        msg({
          id,
          from: "me",
          byAnother: "A colleague",
          sender,
          body: id,
          sentAt: T0 + minute * MINUTE,
        });
      render(() => (
        <MessageThread
          messages={[
            colleague("called You", 0, "You"),
            msg({ id: "own", from: "me", body: "own", sentAt: T0 + MINUTE }),
            colleague("called A colleague", 2, "A colleague"),
            colleague("no name", 3),
            colleague("no name still", 4),
          ]}
          emptyHint="Hint"
        />
      ));
      const names = [...document.querySelectorAll("[data-sender]")].map((el) => [
        el.closest("li")?.dataset.messageId,
        el.textContent,
      ]);
      expect(names).toEqual([
        ["called You", "You"],
        ["own", "You"],
        ["called A colleague", "A colleague"],
        ["no name", "A colleague"],
      ]);
    });
  });

  it("gives what someone else on the reader's side wrote to the words that stand for them", () => {
    render(() => (
      <MessageThread
        messages={[
          msg({ id: "a", from: "me", byAnother: "Your co-host", body: "Not mine", sentAt: T0 }),
          msg({ id: "b", from: "me", body: "Mine", sentAt: T0 + MINUTE }),
        ]}
        emptyHint="Hint"
      />
    ));
    const other = screen.getByText("Not mine").closest("li")!;
    expect(other).toHaveAccessibleName(`Your co-host wrote at ${clockTime(T0)}: Not mine`);
    expect(other).toHaveAttribute("data-mine", "true");
    expect(other.querySelector("[data-sender]")).toHaveTextContent(/^Your co-host$/);
    expect(other.querySelector("[data-sender]")).toHaveAttribute("aria-hidden", "true");
  });

  it("puts exactly one message in the tab order, the newest", () => {
    const thread = [msg({ id: "a", sentAt: T0 }), msg({ id: "b", sentAt: T0 + MINUTE })];
    render(() => <MessageThread messages={[thread[1]!, thread[0]!]} emptyHint="Hint" />);
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => li.getAttribute("tabindex"))).toEqual(["-1", "0"]);
  });
});

describe("a message with no usable time", () => {
  const timeless = msg({ id: "x", from: "me", sentAt: Number.NaN });

  it("still says who wrote it, and says nothing about when", () => {
    expect(spokenPrefix(timeless)).toBe("You wrote: ");
    expect(revealedLine(timeless)).toBe("");
  });

  it("still says it has not been delivered", () => {
    expect(spokenPrefix({ ...timeless, undelivered: true })).toBe("You wrote, not delivered yet: ");
    expect(revealedLine({ ...timeless, undelivered: true })).toBe("Not delivered yet");
  });
});

describe("MessageThread with no messages", () => {
  it("says the thread is empty, with the caller's next step", () => {
    render(() => <MessageThread messages={[]} emptyHint="Your reply will start the thread." />);
    expect(screen.getByText("No messages yet")).toBeInTheDocument();
    expect(screen.getByText("Your reply will start the thread.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("says it is loading, and not that it is empty", () => {
    render(() => <MessageThread messages={[]} loading emptyHint="Hint" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading messages…");
    expect(screen.queryByText("No messages yet")).not.toBeInTheDocument();
  });

  it("keeps the messages on screen while they are read again", () => {
    render(() => (
      <MessageThread messages={[msg({ id: "a", body: "Still here" })]} loading emptyHint="Hint" />
    ));
    expect(screen.getByText("Still here")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("raises a failed reload above the messages it already has", () => {
    render(() => (
      <MessageThread
        messages={[msg({ id: "a", body: "Still here" })]}
        error="Could not load messages."
        emptyHint="Hint"
      />
    ));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load messages.");
    expect(screen.getByText("Still here")).toBeInTheDocument();
  });

  it("raises a failed read as an alert, and not as an empty thread", () => {
    render(() => <MessageThread messages={[]} error="Could not load messages." emptyHint="Hint" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load messages.");
    expect(screen.queryByText("No messages yet")).not.toBeInTheDocument();
  });
});

describe("MessageThread for a conversation that has ended", () => {
  const words = "This conversation has ended.";

  it("says so in place of the empty line and the reply box", () => {
    render(() => (
      <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend: vi.fn() }} ended={{ words }} />
    ));
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByText("No messages yet")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("announces one that ends while the reader is in the reply box, and gives focus somewhere", async () => {
    const [ended, setEnded] = createSignal<{ words: string; justNow: boolean } | null>(null);
    render(() => (
      <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend: vi.fn() }} ended={ended()} />
    ));
    screen.getByRole("textbox", { name: "Reply" }).focus();
    setEnded({ words, justNow: true });
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByText(words).closest("[data-thread-line]")),
    );
  });
});

describe("MessageThread reply box", () => {
  const box = () => screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement;
  const send = () => document.querySelector<HTMLButtonElement>("button[aria-label='Send']")!;

  it("draws no reply box when there is nothing to reply with", () => {
    render(() => <MessageThread messages={[]} emptyHint="Hint" />);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("asks for a reply, and names its button by what it does", () => {
    render(() => <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend: vi.fn() }} />);
    expect(box()).toHaveAttribute("placeholder", "Write a reply…");
    expect(box()).toHaveAttribute("name", "reply");
    expect(box()).toHaveAttribute("autocomplete", "off");
    expect(send().querySelector("svg")).not.toBeNull();
  });

  it("takes no more than the API does", () => {
    render(() => <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend: vi.fn() }} />);
    expect(box()).toHaveAttribute("maxlength", "8000");
  });

  it("keeps the send button out of reach until there is something to send", () => {
    render(() => <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend: vi.fn() }} />);
    expect(send()).toBeDisabled();
    expect(send()).toHaveAttribute("aria-hidden", "true");
    expect(send()).toHaveAttribute("tabindex", "-1");
    fireEvent.input(box(), { target: { value: "   " } });
    expect(send()).toBeDisabled();
    fireEvent.input(box(), { target: { value: "Hello" } });
    expect(send()).toBeEnabled();
    expect(send()).not.toHaveAttribute("aria-hidden");
    expect(send()).not.toHaveAttribute("tabindex", "-1");
  });

  it("sends the trimmed text once, then clears the box", async () => {
    let resolve!: () => void;
    const onSend = vi.fn(() => new Promise<void>((r) => (resolve = r)));
    render(() => <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend }} />);
    fireEvent.input(box(), { target: { value: "  Hello there  " } });
    fireEvent.click(send());
    fireEvent.click(send());
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith("Hello there", expect.stringMatching(KEY));
    expect(send()).toHaveAttribute("aria-busy", "true");
    resolve();
    await waitFor(() => expect(box().value).toBe(""));
    expect(box().style.height).toBe("");
    expect(send()).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps the text when the send fails", async () => {
    const onSend = vi.fn().mockRejectedValue(new Error("offline"));
    render(() => <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend }} />);
    fireEvent.input(box(), { target: { value: "Keep me" } });
    fireEvent.click(send());
    await waitFor(() => expect(send()).not.toHaveAttribute("aria-busy", "true"));
    expect(box().value).toBe("Keep me");
  });

  it("sends the same words again under the key of the send that failed, and any others under their own", async () => {
    const sent: string[] = [];
    let works = false;
    const onSend = vi.fn(async (words: string, key: string) => {
      sent.push(`${words} ${key}`);
      if (!works) throw new Error("offline");
    });
    render(() => <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend }} />);
    const press = async (words: string) => {
      const before = sent.length;
      fireEvent.input(box(), { target: { value: words } });
      await waitFor(() => expect(send()).toBeEnabled());
      fireEvent.click(send());
      await waitFor(() => expect(sent).toHaveLength(before + 1));
      await waitFor(() => expect(send()).not.toHaveAttribute("aria-busy", "true"));
      return sent.at(-1)!.split(" ").at(-1)!;
    };
    const first = await press("Hello");
    expect(first).toMatch(KEY);
    expect(await press("Hello ")).toBe(first);
    const changed = await press("Hello again");
    expect(changed).not.toBe(first);
    works = true;
    expect(await press("Hello again")).toBe(changed);
    expect(await press("Hello again")).not.toBe(changed);
  });

  it("shows the caller's error under the box and marks the box invalid", () => {
    render(() => (
      <MessageThread
        messages={[]}
        emptyHint="Hint"
        reply={{ onSend: vi.fn(), error: "Your reply did not send." }}
      />
    ));
    expect(screen.getByText("Your reply did not send.")).toBeInTheDocument();
    expect(box()).toHaveAttribute("aria-invalid", "true");
  });
});
