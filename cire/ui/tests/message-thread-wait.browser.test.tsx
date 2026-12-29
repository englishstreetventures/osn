import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import MessageThread, { type MessageThreadItem } from "../src/message-thread";

import "./test-support/tailwind.css";

afterEach(cleanup);

const SAYS = "Loading messages…";
const LANDED: MessageThreadItem[] = [
  {
    id: "a",
    from: "them",
    body: "Is the barn free?",
    sentAt: isoToEpochMilliseconds("2026-10-14T01:00:00Z"),
  },
  { id: "b", from: "me", body: "It is.", sentAt: isoToEpochMilliseconds("2026-10-14T02:00:00Z") },
];

const outline = () => document.querySelector<HTMLElement>("[data-skeleton-outline]");
const hold = () => document.querySelector<HTMLElement>(".late-in");
const line = () => document.querySelector<HTMLElement>("[data-thread-line]")!;
const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const said = () => [...document.querySelectorAll("output")].map((el) => el.textContent);

interface Read {
  messages: readonly MessageThreadItem[];
  loading?: boolean;
  error?: string;
}
const OUT: Read = { messages: [], loading: true };
const ENDS = [
  ["messages land", { messages: LANDED }, () => screen.getByText("It is.")],
  ["none land", { messages: [] }, () => screen.getByText("No messages yet")],
  ["the read fails", { messages: [], error: "It failed." }, () => screen.getByRole("alert")],
] as const satisfies readonly (readonly [string, Read, () => HTMLElement])[];

function thread(options: { from?: Read; reply?: boolean; openedBy?: "me" | "them" } = {}) {
  const [read, setRead] = createSignal<Read>(options.from ?? OUT);
  render(() => (
    <MessageThread
      messages={read().messages}
      loading={read().loading}
      error={read().error}
      openedBy={options.openedBy}
      emptyHint="Hint"
      reply={options.reply ? { onSend: vi.fn() } : undefined}
    />
  ));
  return (next: Read) => {
    setRead(next);
    flush();
  };
}

describe("a thread whose messages are on their way", () => {
  it("stays unseen for 300ms, its room held, then shows", () => {
    thread();
    const el = hold()!;
    const [wait] = el.getAnimations();
    wait!.pause();
    wait!.currentTime = 290;
    expect(getComputedStyle(el).opacity).toBe("0");
    expect(el.offsetHeight).toBeGreaterThan(80);
    wait!.currentTime = 302;
    expect(getComputedStyle(el).opacity).toBe("1");
  });

  it("counts the wait already spent when one waiting thread takes another's place", () => {
    const [id, setId] = createSignal("a");
    render(() => (
      <Show when={id()} keyed>
        {(one) => <MessageThread messages={[]} loading emptyHint={one} />}
      </Show>
    ));
    const first = hold()!;
    const later = performance.now() + 100;
    const clock = vi.spyOn(performance, "now").mockReturnValue(later);
    setId("b");
    flush();
    clock.mockRestore();
    expect(hold()).not.toBe(first);
    expect(Number.parseFloat(getComputedStyle(hold()!).animationDelay)).toBeLessThan(0.25);
  });

  for (const openedBy of ["me", "them"] as const) {
    it(`draws a bubble on each side, ${openedBy} first, in a message's own box`, () => {
      const land = thread({ openedBy });
      const bubbles = [...outline()!.querySelectorAll("li")];
      const middle = outline()!.getBoundingClientRect();
      const sides = bubbles.map((li) => {
        const at = li.getBoundingClientRect();
        return at.left - middle.left > middle.right - at.right ? "me" : "them";
      });
      expect(sides).toEqual(openedBy === "me" ? ["me", "them"] : ["them", "me"]);
      const look = (el: Element) => {
        const { padding, borderRadius, backgroundColor, font } = getComputedStyle(el);
        return { padding, borderRadius, backgroundColor, font };
      };
      const hollow = Object.fromEntries(
        bubbles.map((li, i) => [sides[i], look(li.firstElementChild!)]),
      );
      const gap = ([above, below]: Element[]) =>
        below!.getBoundingClientRect().top - above!.getBoundingClientRect().bottom;
      const apart = gap(bubbles);
      const underTime = gap([outline()!.querySelector("p")!, bubbles[0]!]);
      expect(outline()!.querySelectorAll("[data-skeleton-run]")).toHaveLength(3);
      land({ messages: LANDED });
      expect(apart).toBeCloseTo(gap([...document.querySelectorAll("[data-message-id]")]), 1);
      const time = document.querySelector("time")!.parentElement!;
      expect(underTime).toBeCloseTo(gap([time, document.querySelector("[data-message-id]")!]), 1);
      for (const from of ["me", "them"] as const) {
        const real = document.querySelector(`[data-mine="${from === "me"}"] [data-message-fill]`)!;
        expect(hollow[from]).toEqual(look(real));
      }
    });
  }

  it("starts from the reader's side when no opener is named", () => {
    thread();
    const [first, second] = [...outline()!.querySelectorAll("li")];
    expect(first!.getBoundingClientRect().left).toBeGreaterThan(
      second!.getBoundingClientRect().left,
    );
  });

  it("says it once, out of sight, and lets nothing hollow be read or reached", () => {
    thread();
    expect(said()).toEqual([SAYS]);
    const status = screen.getByRole("status");
    expect(status.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(status.closest("[aria-busy]")).toBeNull();
    expect(outline()!.closest('[aria-busy="true"]')).not.toBeNull();
    expect(outline()!.inert).toBe(true);
    expect(outline()!.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("list")).toBeNull();
    expect(document.querySelector("[data-message-id]")).toBeNull();
  });

  for (const [name, end, shown] of ENDS) {
    it(`goes when ${name}`, () => {
      const land = thread();
      expect(outline()).not.toBeNull();
      land(end);
      expect(outline()).toBeNull();
      expect(said()).toEqual([]);
      expect(shown()).toBeTruthy();
    });

    it(`keeps focus and the words in the reply box when ${name}`, async () => {
      const land = thread({ reply: true });
      expect(outline()).not.toBeNull();
      const field = box();
      field.focus();
      field.value = "Half a rep";
      field.setSelectionRange(4, 4);
      const blurred = vi.fn();
      field.addEventListener("blur", blurred);
      land(end);
      await new Promise(requestAnimationFrame);
      expect(blurred).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(field);
      expect([field.value, field.selectionStart]).toEqual(["Half a rep", 4]);
    });
  }

  it("hands focus on it to the newest message", async () => {
    const land = thread({ reply: true });
    expect(outline()).not.toBeNull();
    line().focus();
    land({ messages: LANDED });
    await waitFor(() =>
      expect(document.activeElement).toBe(document.querySelector('[data-message-id="b"]')),
    );
  });

  it("hands focus on it to the reply box when none land", async () => {
    const land = thread({ reply: true });
    expect(outline()).not.toBeNull();
    line().focus();
    land({ messages: [] });
    await waitFor(() => expect(document.activeElement).toBe(box()));
  });

  for (const [name, end, shown] of ENDS.slice(1)) {
    it(`hands focus on it to the line that takes its place when ${name}`, async () => {
      const land = thread();
      expect(outline()).not.toBeNull();
      line().focus();
      land(end);
      await waitFor(() => expect(document.activeElement).toBe(line()));
      expect(line().contains(shown())).toBe(true);
    });
  }

  it("keeps an empty thread's line while it is read again, and says so out of sight", () => {
    const land = thread();
    expect(outline()).not.toBeNull();
    land({ messages: [] });
    land(OUT);
    expect(screen.getByText("No messages yet")).toBeTruthy();
    expect(outline()).toBeNull();
    expect(said()).toEqual([SAYS]);
    land({ messages: [] });
    expect(said()).toEqual([]);
  });

  it("draws the skeleton again after a read that failed", () => {
    const land = thread();
    land({ messages: [], error: "It failed." });
    land(OUT);
    expect(outline()).not.toBeNull();
    expect(screen.queryByText("No messages yet")).toBeNull();
  });

  it("fits a 320px screen", async () => {
    await page.viewport(320, 640);
    thread();
    expect(outline()).not.toBeNull();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  });
});
