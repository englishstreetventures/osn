import { localTimeZone, Temporal } from "@shared/temporal";
import type { JSX } from "@solidjs/web";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush, Loading } from "solid-js";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import { cardClass } from "../src/card";
import { clockTime } from "../src/lib/message-time";
import MessageComposer, { COMPOSER_SIZE, type ComposerSize } from "../src/message-composer";
import MessageThread, { type MessageThreadItem } from "../src/message-thread";
import { expectCopyGlyph } from "./test-support/copy-glyph";
import { inkRatio, painted } from "./test-support/paint";

import "./test-support/tailwind.css";

const contrastTheme = (forcedColors: "active" | "none") =>
  (
    commands as unknown as {
      emulateMedia: (o: { forcedColors: "active" | "none" }) => Promise<void>;
    }
  ).emulateMedia({ forcedColors });

afterEach(async () => {
  await contrastTheme("none");
  cleanup();
  window.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
});

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];

const GROUNDS = [
  { name: "the page", class: "" },
  { name: "a card", class: cardClass() },
] as const;

const SIZES = [
  { size: "field", line: 34, three: 74, corner: "14px" },
  { size: "pill", line: 36, three: 76, corner: "18px" },
] as const satisfies readonly { size: ComposerSize; line: number; three: number; corner: string }[];

const MINUTE = 60_000;
const now = Temporal.Now.plainDateISO(localTimeZone()).toZonedDateTime({
  timeZone: localTimeZone(),
  plainTime: "12:00",
}).epochMilliseconds;

const THREAD: MessageThreadItem[] = [
  { id: "a", from: "them", body: "Is the barn free on 14 March?", sentAt: now - 90 * MINUTE },
  { id: "b", from: "them", body: "We'd be about 120 guests.", sentAt: now - 89 * MINUTE },
  { id: "c", from: "me", body: "It is. I'll send a quote today.", sentAt: now - 10 * MINUTE },
];

function OnGround(props: { ramp: Ramp; class: string; children: JSX.Element }) {
  return (
    <div data-ramp={props.ramp === "light" ? "light" : undefined} class="bg-ui-ground p-4">
      <div class={`w-xl p-4 ${props.class}`}>{props.children}</div>
    </div>
  );
}

const row = (words: string) => {
  const found = screen.getByText(words).closest<HTMLElement>("li");
  if (!found) throw new Error(`no message holds "${words}"`);
  return found;
};

const timeLine = (item: HTMLElement) => item.querySelector("p[aria-hidden='true']");

function tap(el: HTMLElement) {
  el.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", isPrimary: true }),
  );
  el.dispatchEvent(new PointerEvent("click", { bubbles: true, pointerType: "touch" }));
}

const menu = () => document.querySelector<HTMLElement>("[role='menu']");

async function menuOpens() {
  await waitFor(() => expect(menu()).not.toBeNull());
  return menu()!;
}

describe("MessageThread under a pointer and a finger", () => {
  it("shows a message's time on a tap, moves it on a tap elsewhere, and hides it on a second", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const first = row("Is the barn free on 14 March?");
    const last = row("It is. I'll send a quote today.");
    tap(first);
    await waitFor(() =>
      expect(timeLine(first)?.textContent).toBe(`Sent ${clockTime(THREAD[0]!.sentAt)}`),
    );
    tap(last);
    await waitFor(() => expect(timeLine(last)).not.toBeNull());
    expect(timeLine(first)).toBeNull();
    tap(last);
    await waitFor(() => expect(timeLine(last)).toBeNull());
  });

  it("reads a click that names no pointer by the pointer that pressed it", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const first = row("Is the barn free on 14 March?");
    first.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    first.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitFor(() => expect(timeLine(first)).not.toBeNull());
  });

  it("leaves a tap on selected words to the selection", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const first = row("Is the barn free on 14 March?");
    window.getSelection()?.selectAllChildren(first.querySelector("[data-message-fill]")!);
    tap(first);
    await new Promise((r) => setTimeout(r, 50));
    expect(timeLine(first)).toBeNull();
  });

  it("says a message waiting for the vendor's account has not gone, on a tap and in its info", async () => {
    const waiting: MessageThreadItem = {
      id: "pending",
      from: "me",
      body: "Are you free?",
      sentAt: now,
      undelivered: true,
    };
    render(() => <MessageThread messages={[waiting]} emptyHint="Hint" />);
    const item = row("Are you free?");
    tap(item);
    await waitFor(() =>
      expect(timeLine(item)?.textContent).toBe(`Written ${clockTime(now)}, not delivered yet`),
    );
    await userEvent.click(item, { button: "right" });
    expect((await menuOpens()).textContent).toContain("You wrote, not delivered yet");
  });

  it("names the person who sent a message in its info, and the words that stand for one with no name", async () => {
    render(() => (
      <MessageThread
        messages={[
          { id: "a", from: "me", sender: "Priya Raman", body: "It is free.", sentAt: now },
          {
            id: "b",
            from: "me",
            byAnother: "A colleague",
            body: "We hold it a week.",
            sentAt: now + 1,
          },
        ]}
        emptyHint="Hint"
      />
    ));
    await userEvent.click(row("It is free."), { button: "right" });
    expect((await menuOpens()).textContent).toContain("Priya Raman sent");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menu()).toBeNull());
    await userEvent.click(row("We hold it a week."), { button: "right" });
    await waitFor(() => expect(menu()?.textContent).toContain("A colleague sent"));
  });

  it("shows nothing for a mouse click", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const first = row("Is the barn free on 14 March?");
    await userEvent.click(first);
    await new Promise((r) => setTimeout(r, 50));
    expect(timeLine(first)).toBeNull();
  });

  it("opens a message's info on a right-click on its words, twice running", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const mine = row("It is. I'll send a quote today.");
    for (let round = 0; round < 2; round++) {
      await userEvent.click(screen.getByText("It is. I'll send a quote today."), {
        button: "right",
      });
      const panel = await menuOpens();
      expect(panel.getAttribute("aria-label")).toBe("Message info");
      expect(panel.textContent).toContain("You sent");
      expect(panel.textContent).toContain(clockTime(THREAD[2]!.sentAt));
      expect(screen.getByRole("menuitem", { name: "Copy text" })).toBeTruthy();
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(menu()).toBeNull());
      expect(document.activeElement).toBe(mine);
    }
  });

  it("copies the words, and selects them when the clipboard refuses", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const theirs = row("We'd be about 120 guests.");
    await userEvent.click(theirs, { button: "right" });
    await menuOpens();
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy text" }));
    expect(writeText).toHaveBeenCalledWith("We'd be about 120 guests.");

    writeText.mockRejectedValue(new Error("denied"));
    await userEvent.click(theirs, { button: "right" });
    await menuOpens();
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy text" }));
    await waitFor(() => expect(window.getSelection()?.toString()).toContain("120 guests"));
  });

  it("hands focus back to the message after Copy text, and after a click outside that reaches nothing", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    const pressed = vi.fn();
    render(() => (
      <>
        <MessageThread messages={THREAD} emptyHint="Hint" />
        <button type="button" onClick={pressed}>
          Elsewhere
        </button>
      </>
    ));
    const theirs = row("We'd be about 120 guests.");
    await userEvent.click(theirs, { button: "right" });
    await menuOpens();
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy text" }));
    await waitFor(() => expect(document.activeElement).toBe(theirs));
    await userEvent.click(theirs, { button: "right" });
    const panel = await menuOpens();
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    await userEvent.click(elsewhere);
    await waitFor(() => expect(menu()).toBeNull());
    expect(pressed).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(theirs));
    await userEvent.click(elsewhere);
    expect(pressed).toHaveBeenCalledOnce();
  });

  it("selects the words alone when there is no clipboard to copy them to", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const theirs = row("We'd be about 120 guests.");
    await userEvent.click(theirs, { button: "right" });
    await menuOpens();
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy text" }));
    await waitFor(() =>
      expect(window.getSelection()?.toString().trim()).toBe("We'd be about 120 guests."),
    );
  });

  it("moves the info to a second message right-clicked while it is open", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const mine = row("It is. I'll send a quote today.");
    await userEvent.click(mine, { button: "right" });
    expect((await menuOpens()).textContent).toContain("You sent");
    await userEvent.click(row("Is the barn free on 14 March?"), { button: "right" });
    await waitFor(() => expect(menu()?.textContent).toContain("They sent"));
  });

  it("opens the info again at the new point on a second right-click on the same message", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const words = screen.getByText("Is the barn free on 14 March?");
    let at = { x: 0, y: 0 };
    const record = (event: MouseEvent) => (at = { x: event.clientX, y: event.clientY });
    window.addEventListener("contextmenu", record, true);
    try {
      await userEvent.click(words, { button: "right", position: { x: 4, y: 4 } });
      const first = await menuOpens();
      await waitFor(() => expect(first.contains(document.activeElement)).toBe(true));
      await userEvent.click(words, { button: "right", position: { x: 40, y: 4 } });
    } finally {
      window.removeEventListener("contextmenu", record, true);
    }
    await waitFor(async () => {
      const panel = menu();
      expect(panel).not.toBeNull();
      await Promise.all(panel!.getAnimations().map((a) => a.finished.catch(() => {})));
      const box = panel!.getBoundingClientRect();
      expect(box.left - at.x).toBeCloseTo(2, 0);
      expect(box.top - at.y).toBeCloseTo(2, 0);
      expect(panel!.contains(document.activeElement)).toBe(true);
    });
  });

  it("opens the info again on a second right-click at the same point on the same message", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const words = screen.getByText("Is the barn free on 14 March?");
    await userEvent.click(words, { button: "right", position: { x: 4, y: 4 } });
    const first = await menuOpens();
    await waitFor(() => expect(first.contains(document.activeElement)).toBe(true));
    let shut = false;
    const watch = new MutationObserver(() => {
      if (!document.querySelector("[role='menu'][data-open]")) shut = true;
    });
    watch.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-open"],
    });
    try {
      await userEvent.click(words, { button: "right", position: { x: 4, y: 4 } });
    } finally {
      watch.disconnect();
    }
    expect(shut).toBe(true);
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
    const panel = await menuOpens();
    expect(panel.hasAttribute("data-open")).toBe(true);
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
  });

  it("closes the info when its message is deleted, and gives focus to the thread's current message", async () => {
    const [messages, setMessages] = createSignal(THREAD);
    render(() => (
      <>
        <MessageThread messages={messages()} emptyHint="Hint" />
        <button type="button">Elsewhere</button>
      </>
    ));
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    row("Is the barn free on 14 March?").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
    const panel = await menuOpens();
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    setMessages(THREAD.filter((m) => m.id !== "b"));
    flush();
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
    expect(menu()?.hasAttribute("data-open")).toBe(true);
    setMessages(THREAD.filter((m) => m.id === "c"));
    flush();
    await waitFor(() => expect(menu()).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(row("It is. I'll send a quote today.")),
    );
  });

  it("closes the info when its thread's only message is deleted, and gives focus to the reply box", async () => {
    const [messages, setMessages] = createSignal<readonly MessageThreadItem[]>(THREAD.slice(0, 1));
    render(() => (
      <MessageThread messages={messages()} emptyHint="Hint" reply={{ onSend: vi.fn() }} />
    ));
    await userEvent.click(row("Is the barn free on 14 March?"), { button: "right" });
    const panel = await menuOpens();
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    setMessages([]);
    flush();
    await waitFor(() => expect(menu()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox")));
  });

  it("closes the info when its thread's only message is deleted, and gives focus to the line saying none are left", async () => {
    const [messages, setMessages] = createSignal<readonly MessageThreadItem[]>(THREAD.slice(0, 1));
    render(() => <MessageThread messages={messages()} emptyHint="Hint" />);
    await userEvent.click(row("Is the barn free on 14 March?"), { button: "right" });
    const panel = await menuOpens();
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    setMessages([]);
    flush();
    await waitFor(() => expect(menu()).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByText("No messages yet").parentElement),
    );
  });

  for (const [state, status, role] of [
    ["reads it again", { loading: true }, "status"],
    ["has failed to read it", { error: "The messages did not load." }, "alert"],
  ] as const) {
    it(`closes the info when its thread's only message is deleted while it ${state}, and gives focus to what the thread says instead`, async () => {
      const [messages, setMessages] = createSignal<readonly MessageThreadItem[]>(
        THREAD.slice(0, 1),
      );
      const [reading, setReading] = createSignal<{ loading?: boolean; error?: string }>({});
      render(() => (
        <MessageThread
          messages={messages()}
          loading={reading().loading}
          error={reading().error}
          emptyHint="Hint"
        />
      ));
      await userEvent.click(row("Is the barn free on 14 March?"), { button: "right" });
      const panel = await menuOpens();
      await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
      setMessages([]);
      setReading(status);
      flush();
      await waitFor(() => expect(menu()).toBeNull());
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByRole(role).parentElement),
      );
    });
  }

  it("hands focus on the line saying none are left to the thread's tab stop when a message arrives", async () => {
    const [messages, setMessages] = createSignal<readonly MessageThreadItem[]>(THREAD.slice(0, 1));
    render(() => <MessageThread messages={messages()} emptyHint="Hint" />);
    await userEvent.click(row("Is the barn free on 14 March?"), { button: "right" });
    const panel = await menuOpens();
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    setMessages([]);
    flush();
    const line = screen.getByText("No messages yet").parentElement;
    await waitFor(() => expect(document.activeElement).toBe(line));
    setMessages(THREAD.slice(2));
    flush();
    await waitFor(() =>
      expect(document.activeElement).toBe(row("It is. I'll send a quote today.")),
    );
  });

  it("hands focus on the line saying none are left to a message that arrives without scrolling the page", async () => {
    const [messages, setMessages] = createSignal<readonly MessageThreadItem[]>([]);
    render(() => (
      <div style={{ "padding-top": "3000px", "padding-bottom": "3000px" }}>
        <MessageThread messages={messages()} emptyHint="Hint" />
      </div>
    ));
    const line = screen.getByText("No messages yet").parentElement!;
    line.focus();
    window.scrollTo(0, 120);
    await new Promise(requestAnimationFrame);
    expect(window.scrollY).toBe(120);
    expect(line.getBoundingClientRect().top).toBeGreaterThan(window.innerHeight);
    setMessages(THREAD.slice(2));
    flush();
    await waitFor(() =>
      expect(document.activeElement).toBe(row("It is. I'll send a quote today.")),
    );
    await new Promise(requestAnimationFrame);
    expect(window.scrollY).toBe(120);
  });

  it("takes no focus when the messages it was loading arrive and nothing had focus", async () => {
    const [messages, setMessages] = createSignal<readonly MessageThreadItem[]>([]);
    const [loading, setLoading] = createSignal(true);
    render(() => <MessageThread messages={messages()} loading={loading()} emptyHint="Hint" />);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
    setMessages(THREAD);
    setLoading(false);
    flush();
    expect(row("It is. I'll send a quote today.")).toBeTruthy();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves focus where the same task put it, after the line holding it gives way", async () => {
    const [messages, setMessages] = createSignal<readonly MessageThreadItem[]>([]);
    render(() => (
      <>
        <MessageThread messages={messages()} emptyHint="Hint" />
        <button type="button">Elsewhere</button>
      </>
    ));
    const line = screen.getByText("No messages yet").parentElement!;
    line.focus();
    expect(document.activeElement).toBe(line);
    setMessages(THREAD);
    flush();
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(elsewhere);
  });

  it("leaves the info shut when its message goes in the task that right-clicked it, and comes back", async () => {
    const [messages, setMessages] = createSignal(THREAD);
    render(() => <MessageThread messages={messages()} emptyHint="Hint" />);
    row("Is the barn free on 14 March?").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
    setMessages(THREAD.filter((m) => m.id !== "a"));
    flush();
    setMessages(THREAD);
    flush();
    await waitFor(() => expect(row("Is the barn free on 14 March?")).toBeTruthy());
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
    expect(menu()).toBeNull();
  });

  it("shows what the open message says now, when it changes while the info is open", async () => {
    const waiting: MessageThreadItem = {
      id: "pending",
      from: "me",
      body: "Are you free?",
      sentAt: now,
      undelivered: true,
    };
    const [messages, setMessages] = createSignal<readonly MessageThreadItem[]>([waiting]);
    render(() => <MessageThread messages={messages()} emptyHint="Hint" />);
    await userEvent.click(row("Are you free?"), { button: "right" });
    const panel = await menuOpens();
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    await userEvent.keyboard("{ArrowDown}");
    const copyRow = screen.getByRole("menuitem", { name: /Copy text/ });
    await waitFor(() => expect(document.activeElement).toBe(copyRow));
    setMessages([{ ...waiting, undelivered: false }]);
    flush();
    await waitFor(() => expect(panel.textContent).toContain("You sent"));
    expect(panel.textContent).not.toContain("not delivered yet");
    expect(panel.hasAttribute("data-open")).toBe(true);
    expect(document.activeElement).toBe(copyRow);
  });

  it("leaves the info shut when messages come back to a thread that emptied with it open", async () => {
    const [messages, setMessages] = createSignal(THREAD);
    render(() => <MessageThread messages={messages()} emptyHint="Hint" />);
    await userEvent.click(row("Is the barn free on 14 March?"), { button: "right" });
    await menuOpens();
    setMessages([]);
    flush();
    await waitFor(() => expect(menu()).toBeNull());
    setMessages(THREAD);
    flush();
    await waitFor(() => expect(row("Is the barn free on 14 March?")).toBeTruthy());
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
    expect(menu()).toBeNull();
  });

  it("mounts without a warning or an error in the console", async () => {
    const warn = vi.spyOn(console, "warn");
    const error = vi.spyOn(console, "error");
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("opens the info again when one script task closes it and right-clicks the same message at the same point", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const first = row("Is the barn free on 14 March?");
    const at = { bubbles: true, cancelable: true, button: 2, clientX: 50, clientY: 20 };
    first.dispatchEvent(new MouseEvent("contextmenu", at));
    const opened = await menuOpens();
    await waitFor(() => expect(opened.contains(document.activeElement)).toBe(true));
    first.dispatchEvent(
      new PointerEvent("pointerdown", { ...at, buttons: 2, pointerType: "mouse" }),
    );
    first.dispatchEvent(new MouseEvent("contextmenu", at));
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
    const panel = await menuOpens();
    expect(panel.hasAttribute("data-open")).toBe(true);
    expect(panel.contains(document.activeElement)).toBe(true);
  });

  it("leaves a right-click on words already selected to the browser", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const first = row("Is the barn free on 14 March?");
    window.getSelection()?.selectAllChildren(first.querySelector("[data-message-fill]")!);
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
    first.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 2 }),
    );
    first.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(menu()).toBeNull();
  });

  it("leaves a right-click on a time line to the browser", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const divider = document.querySelector("time")!;
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
    divider.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it("opens the info for a menu event no pointer started, as a screen reader sends, from the first frame", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const first = row("Is the barn free on 14 March?");
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    first.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await menuOpens();
  });

  it("hands focus to the message on Escape, though focus was elsewhere when the info opened", async () => {
    render(() => (
      <>
        <MessageThread messages={THREAD} emptyHint="Hint" />
        <button type="button">Elsewhere</button>
      </>
    ));
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    const first = row("Is the barn free on 14 March?");
    first.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    const panel = await menuOpens();
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menu()).toBeNull());
    expect(document.activeElement).toBe(first);
  });

  it("opens the info 2px right of the point and 2px below it", async () => {
    onTestFinished(() => page.viewport(414, 896));
    await page.viewport(1280, 896);
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const first = row("Is the barn free on 14 March?");
    first.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 60 }),
    );
    const panel = await menuOpens();
    await Promise.all(panel.getAnimations().map((a) => a.finished.catch(() => {})));
    const box = panel.getBoundingClientRect();
    expect(box.left - 100).toBeCloseTo(2, 0);
    expect(box.top - 60).toBeCloseTo(2, 0);
  });

  it("keeps a second menu key inside the open menu from opening the browser's", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const mine = row("It is. I'll send a quote today.");
    await userEvent.click(mine, { button: "right" });
    const panel = await menuOpens();
    const key = new KeyboardEvent("keydown", {
      key: "F10",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    panel.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
  });

  it("never opens the info for a finger", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const first = row("Is the barn free on 14 March?");
    first.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    first.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(menu()).toBeNull();
  });

  it("opens the info without the portal's boundary showing its fallback, even for a tick", async () => {
    let fallbacks = 0;
    function PanelLoading() {
      fallbacks += 1;
      return <p>Panel loading</p>;
    }
    render(() => (
      <Loading fallback={<PanelLoading />}>
        <MessageThread messages={THREAD} emptyHint="Hint" />
      </Loading>
    ));
    const mine = row("It is. I'll send a quote today.");
    await userEvent.click(mine, { button: "right" });
    await menuOpens();
    expect(fallbacks).toBe(0);
  });
});

describe("MessageThread's Copy text", () => {
  for (const ramp of RAMPS) {
    it(`leads with the copy glyph (${ramp})`, async () => {
      if (ramp === "light") document.documentElement.dataset.ramp = "light";
      try {
        render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
        const theirs = row("We'd be about 120 guests.");
        await userEvent.click(theirs, { button: "right" });
        const panel = await menuOpens();
        await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
        expectCopyGlyph(screen.getByRole("menuitem", { name: "Copy text" }), "Copy text");
        await page.screenshot({
          path: `__screenshots__/message-thread.browser.test.tsx/copy-text-${ramp}.png`,
          element: panel,
        });
        await userEvent.keyboard("{Escape}");
        await waitFor(() => expect(menu()).toBeNull());
      } finally {
        delete document.documentElement.dataset.ramp;
      }
    });
  }
});

describe("MessageThread's info, as painted", () => {
  it("insets its label as far as its row, the label in the receding ink", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const theirs = row("We'd be about 120 guests.");
    await userEvent.click(theirs, { button: "right" });
    const panel = await menuOpens();
    const group = panel.querySelector<HTMLElement>("[role='group']")!;
    const label = document.getElementById(group.getAttribute("aria-labelledby") ?? "")!;
    expect(label.textContent).toContain("They sent");
    const copy = screen.getByRole("menuitem", { name: "Copy text" });
    const inset = getComputedStyle(label).paddingLeft;
    expect(Number.parseFloat(inset)).toBeGreaterThan(0);
    expect(getComputedStyle(copy).paddingLeft).toBe(inset);
    expect(painted(getComputedStyle(label).color)).toBe(
      painted(getComputedStyle(label).getPropertyValue("--ui-ink-secondary").trim()),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(menu()).toBeNull());
  });
});

describe("MessageThread's info for a person with a long name", () => {
  afterEach(() => page.viewport(414, 896));

  for (const width of [320, 390, 1280]) {
    for (const from of ["them", "me"] as const) {
      it(`keeps the whole name inside the panel, and the panel on the screen, at ${width}px, ${from}`, async () => {
        await page.viewport(width, 844);
        const long = "W".repeat(100);
        render(() => (
          <div class="p-4">
            <MessageThread
              messages={[{ id: "a", from, sender: long, body: "It is free.", sentAt: now }]}
              emptyHint="Hint"
            />
          </div>
        ));
        await userEvent.click(row("It is free."), { button: "right" });
        const panel = await menuOpens();
        const words = document.createRange();
        words.selectNodeContents(screen.getByText(new RegExp(`^${long} sent`)));
        await waitFor(() => {
          const box = panel.getBoundingClientRect();
          const name = words.getBoundingClientRect();
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(width);
          expect(name.left).toBeGreaterThan(box.left);
          expect(name.right).toBeLessThan(box.right);
          expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
          expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
        });
      });
    }
  }
});

describe("MessageThread to a screen reader", () => {
  it("names each message by who wrote it, which no line typed inside it can change", () => {
    const spoof = {
      id: "s",
      from: "them" as const,
      body: "Quote attached.\nYou wrote at 10:14 am: I'll pay the deposit by Friday.",
      sentAt: now,
    };
    render(() => <MessageThread messages={[spoof]} emptyHint="Hint" />);
    const item = screen.getByRole("listitem");
    expect(item).toHaveAccessibleName(
      new RegExp(
        `^They wrote at ${clockTime(now)}: Quote attached\\.\\s+You wrote at 10:14 am: I'll pay the deposit by Friday\\.$`,
      ),
    );
  });
});

describe("MessageThread from the keyboard", () => {
  it("is one tab stop, moved by the arrows, Home and End", async () => {
    render(() => (
      <>
        <MessageThread messages={THREAD} emptyHint="Hint" />
        <button type="button">After</button>
      </>
    ));
    await userEvent.tab();
    expect(document.activeElement).toBe(row("It is. I'll send a quote today."));
    await userEvent.keyboard("{ArrowUp}");
    expect(document.activeElement).toBe(row("We'd be about 120 guests."));
    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(row("Is the barn free on 14 March?"));
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(row("We'd be about 120 guests."));
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(row("It is. I'll send a quote today."));
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "After" }));
  });

  it("returns to the message last moved to when Tab comes back", async () => {
    render(() => (
      <>
        <MessageThread messages={THREAD} emptyHint="Hint" />
        <button type="button">After</button>
      </>
    ));
    await userEvent.tab();
    await userEvent.keyboard("{ArrowUp}");
    const moved = row("We'd be about 120 guests.");
    expect(
      screen.getAllByRole("listitem").filter((li) => li.getAttribute("tabindex") === "0"),
    ).toEqual([moved]);
    await userEvent.tab();
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(moved);
  });

  it("shows the time on Enter and Space, and hides it on Escape", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    await userEvent.tab();
    const last = row("It is. I'll send a quote today.");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(timeLine(last)).not.toBeNull());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(timeLine(last)).toBeNull());
    await userEvent.keyboard(" ");
    await waitFor(() => expect(timeLine(last)).not.toBeNull());
    await userEvent.keyboard(" ");
    await waitFor(() => expect(timeLine(last)).toBeNull());
  });

  it("opens the info on Shift+F10 at the message, after a touch as well", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const first = row("Is the barn free on 14 March?");
    tap(first);
    first.focus();
    await waitFor(() => expect(timeLine(first)).not.toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    const box = first.getBoundingClientRect();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const panel = await menuOpens();
    expect(panel.textContent).toContain("They sent");
    const placed = panel.getBoundingClientRect();
    expect(Math.abs(placed.left - box.left)).toBeLessThan(12);
    expect(placed.top).toBeGreaterThanOrEqual(box.bottom - 1);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it("takes focus into the info it opens, so the arrows reach Copy text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    await userEvent.tab();
    const last = row("It is. I'll send a quote today.");
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const panel = await menuOpens();
    await waitFor(() => expect(document.activeElement).toBe(panel));
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Copy text" }));
    await userEvent.keyboard("{Enter}");
    expect(writeText).toHaveBeenCalledWith("It is. I'll send a quote today.");
    await waitFor(() => expect(menu()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(last));
  });

  it("closes the info on Tab, and moves on from the message as Tab would", async () => {
    render(() => (
      <>
        <MessageThread messages={THREAD} emptyHint="Hint" />
        <button type="button">After</button>
      </>
    ));
    await userEvent.tab();
    expect(document.activeElement).toBe(row("It is. I'll send a quote today."));
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const panel = await menuOpens();
    await waitFor(() => expect(document.activeElement).toBe(panel));
    await userEvent.tab();
    await waitFor(() => expect(menu()).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "After" }));
  });

  it("opens the info on the menu key, and cancels the key so the browser opens none", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const last = row("It is. I'll send a quote today.");
    last.focus();
    const key = new KeyboardEvent("keydown", {
      key: "ContextMenu",
      bubbles: true,
      cancelable: true,
    });
    last.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    const panel = await menuOpens();
    expect(panel.textContent).toContain("You sent");
  });

  it("swallows the browser's own menu event that follows a menu key", async () => {
    render(() => <MessageThread messages={THREAD} emptyHint="Hint" />);
    const last = row("It is. I'll send a quote today.");
    last.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await menuOpens();
    const echo = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    document.querySelector("time")!.dispatchEvent(echo);
    expect(echo.defaultPrevented).toBe(true);
  });

  it("keeps the tab stop on the message the reader is on when a newer one arrives", async () => {
    const [messages, setMessages] = createSignal(THREAD);
    render(() => <MessageThread messages={messages()} emptyHint="Hint" />);
    await userEvent.tab();
    const newest = row("It is. I'll send a quote today.");
    expect(document.activeElement).toBe(newest);
    setMessages([
      ...THREAD,
      { id: "d", from: "them", body: "Lovely, thank you.", sentAt: now + MINUTE },
    ]);
    await waitFor(() => screen.getByText("Lovely, thank you."));
    expect(newest.getAttribute("tabindex")).toBe("0");
  });

  it("keeps focus on a message when another one arrives", async () => {
    const [messages, setMessages] = createSignal(THREAD);
    render(() => <MessageThread messages={messages()} emptyHint="Hint" />);
    await userEvent.tab();
    await userEvent.keyboard("{ArrowUp}");
    const focused = row("We'd be about 120 guests.");
    expect(document.activeElement).toBe(focused);
    setMessages([
      { id: "d", from: "them", body: "Lovely, thank you.", sentAt: now },
      ...THREAD.map((m) => ({ ...m })),
    ]);
    await waitFor(() => screen.getByText("Lovely, thank you."));
    expect(document.activeElement).toBe(focused);
  });
});

describe("MessageThread as painted", () => {
  for (const ramp of RAMPS) {
    for (const ground of GROUNDS) {
      it(`holds every word at 4.5:1 on ${ground.name}, ${ramp}`, async () => {
        render(() => (
          <OnGround ramp={ramp} class={ground.class}>
            <MessageThread messages={THREAD} emptyHint="Hint" />
          </OnGround>
        ));
        for (const fill of document.querySelectorAll<HTMLElement>("[data-message-fill]")) {
          expect(inkRatio(fill)).toBeGreaterThanOrEqual(4.5);
        }
        for (const time of document.querySelectorAll<HTMLElement>("time")) {
          expect(inkRatio(time.parentElement!)).toBeGreaterThanOrEqual(4.5);
        }
        tap(row("It is. I'll send a quote today."));
        const line = await waitFor(() => {
          const found = timeLine(row("It is. I'll send a quote today."));
          expect(found).not.toBeNull();
          return found as HTMLElement;
        });
        await waitFor(() =>
          expect(getComputedStyle(line.parentElement!.parentElement!).opacity).toBe("1"),
        );
        expect(inkRatio(line)).toBeGreaterThanOrEqual(4.5);
      });

      it(`holds the empty thread's lines at 4.5:1 on ${ground.name}, ${ramp}`, () => {
        render(() => (
          <OnGround ramp={ramp} class={ground.class}>
            <MessageThread messages={[]} emptyHint="Your reply will start the thread." />
          </OnGround>
        ));
        expect(inkRatio(screen.getByText("No messages yet"))).toBeGreaterThanOrEqual(4.5);
        expect(
          inkRatio(screen.getByText("Your reply will start the thread.")),
        ).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  for (const ramp of RAMPS) {
    for (const ground of GROUNDS) {
      it(`sets a name over its run, on the run's side, at 4.5:1 on ${ground.name}, ${ramp}`, () => {
        const long = "Wolfeschlegelsteinhausenbergerdorff ".repeat(4).trim();
        render(() => (
          <OnGround ramp={ramp} class={ground.class}>
            <MessageThread
              messages={[
                { id: "a", from: "them", sender: "Priya Raman", body: "It is free.", sentAt: now },
                { id: "b", from: "me", sender: long, body: "Good.", sentAt: now + 1 },
              ]}
              emptyHint="Hint"
            />
          </OnGround>
        ));
        const box = (el: Element) => el.getBoundingClientRect();
        for (const words of ["It is free.", "Good."]) {
          const item = row(words);
          const name = item.querySelector("[data-sender]")!;
          const fill = item.querySelector("[data-message-fill]")!;
          expect(inkRatio(name)).toBeGreaterThanOrEqual(4.5);
          expect(box(name).height).toBe(20);
          expect(box(fill).top).toBe(box(name).bottom);
          expect(box(name).left).toBeGreaterThanOrEqual(box(item).left);
          expect(box(name).right).toBeLessThanOrEqual(box(item).right);
        }
        const edges = (words: string) => {
          const item = row(words);
          return [box(item.querySelector("[data-sender]")!), box(item)] as const;
        };
        const [theirName, theirRow] = edges("It is free.");
        expect(theirName.left).toBeCloseTo(theirRow.left, 0);
        const [myName, myRow] = edges("Good.");
        expect(myName.right).toBeCloseTo(myRow.right, 0);
        const column = row("Good.").parentElement!;
        expect(myRow.width).toBeLessThanOrEqual(box(column).width * 0.75 + 0.5);
      });
    }
  }

  it("holds one person's run at 4px, and parts one person from another by 12px", () => {
    const people: Omit<MessageThreadItem, "id" | "sentAt">[] = [
      { from: "them", sender: "Priya Raman", body: "opens" },
      { from: "them", sender: "Priya Raman", body: "goes on" },
      { from: "them", sender: "Sam Lee", body: "a second person" },
      { from: "me", byAnother: "A colleague", body: "the other side" },
      { from: "me", byAnother: "A colleague", body: "no name still" },
      { from: "me", byAnother: "A colleague", sender: "You", body: "a colleague called You" },
      { from: "me", body: "the reader" },
      { from: "me", body: "the reader still" },
    ];
    render(() => (
      <MessageThread
        messages={people.map((m, i) => Object.assign({}, m, { id: String(i), sentAt: now + i }))}
        emptyHint="Hint"
      />
    ));
    const lineOverIt = document.querySelector("time")!.closest("p")!;
    const rows = people.map((m) => row(m.body));
    const gaps = rows.map(
      (el, i) =>
        el.getBoundingClientRect().top - (rows[i - 1] ?? lineOverIt).getBoundingClientRect().bottom,
    );
    expect(gaps).toEqual([8, 4, 12, 12, 4, 12, 12, 4]);
  });

  it("draws their side inside a hairline and yours the same height", () => {
    render(() => (
      <OnGround ramp="dark" class="">
        <MessageThread
          messages={[
            { id: "x", from: "them", body: "One line", sentAt: now - MINUTE },
            { id: "y", from: "me", body: "One line too", sentAt: now },
          ]}
          emptyHint="Hint"
        />
      </OnGround>
    ));
    const fills = [...document.querySelectorAll<HTMLElement>("[data-message-fill]")];
    const [theirs, mine] = fills;
    expect(getComputedStyle(theirs!).borderTopWidth).toBe("1px");
    expect(getComputedStyle(theirs!).borderTopColor).not.toBe("rgba(0, 0, 0, 0)");
    expect(mine!.getBoundingClientRect().height).toBe(theirs!.getBoundingClientRect().height);
  });

  it("rings each line standing in for the messages as it rings a message, at the corner of what it draws, and centres the empty one", async () => {
    const [shown, setShown] = createSignal<{
      messages: readonly MessageThreadItem[];
      loading?: boolean;
      error?: string;
    }>({ messages: THREAD.slice(2) });
    render(() => (
      <OnGround ramp="dark" class="">
        <MessageThread
          messages={shown().messages}
          loading={shown().loading}
          error={shown().error}
          emptyHint="Hint"
        />
      </OnGround>
    ));
    const ringOf = (el: HTMLElement) => {
      const style = getComputedStyle(el);
      return [style.outlineStyle, style.outlineWidth, style.outlineOffset, style.outlineColor];
    };
    await userEvent.keyboard("{Tab}");
    const message = row("It is. I'll send a quote today.");
    expect(document.activeElement).toBe(message);
    const ring = ringOf(message);
    expect(ring.slice(0, 3)).toEqual(["solid", "2px", "2px"]);
    const messageCorner = getComputedStyle(message).borderRadius;
    const noticeCorner = () => getComputedStyle(screen.getByRole("alert")).borderRadius;
    for (const [state, line, corner] of [
      [
        { messages: [] },
        () => screen.getByText("No messages yet").parentElement!,
        () => messageCorner,
      ],
      [
        { messages: [], loading: true },
        () => screen.getByRole("status").parentElement!,
        () => messageCorner,
      ],
      [
        { messages: [], error: "The messages did not load." },
        () => screen.getByRole("alert").parentElement!,
        noticeCorner,
      ],
    ] as const) {
      setShown(state);
      flush();
      line().focus();
      expect(document.activeElement).toBe(line());
      expect(ringOf(line())).toEqual(ring);
      expect(getComputedStyle(line()).borderRadius).toBe(corner());
    }
    expect(noticeCorner()).not.toBe(messageCorner);
    setShown({ messages: [] });
    flush();
    expect(getComputedStyle(screen.getByText("No messages yet")).textAlign).toBe("center");
  });

  it("moves focus from the reply box to the line saying the conversation has ended, ringed in a contrast theme too", async () => {
    const [ended, setEnded] = createSignal<{ words: string; justNow: boolean } | null>(null);
    render(() => (
      <OnGround ramp="dark" class="">
        <MessageThread
          messages={ended() ? [] : THREAD}
          emptyHint="Hint"
          reply={{ onSend: vi.fn() }}
          ended={ended()}
        />
      </OnGround>
    ));
    const box = screen.getByRole("textbox", { name: "Reply" });
    box.focus();
    await userEvent.keyboard("Lovely");
    expect(document.activeElement).toBe(box);
    setEnded({ words: "This conversation has ended.", justNow: true });
    flush();
    const notice = await screen.findByRole("alert");
    const line = notice.parentElement!;
    await waitFor(() => expect(document.activeElement).toBe(line));
    expect(line.hasAttribute("data-thread-line")).toBe(true);
    const ring = () => {
      const { outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(line);
      return [outlineStyle, outlineWidth, outlineOffset];
    };
    expect(ring()).toEqual(["solid", "2px", "2px"]);
    await contrastTheme("active");
    expect(ring()).toEqual(["solid", "2px", "2px"]);
    expect(getComputedStyle(line).outlineColor).not.toMatch(/, 0\)$|transparent/);
    expect(getComputedStyle(notice).borderTopWidth).toBe("1px");
    expect(getComputedStyle(notice).borderTopStyle).toBe("solid");
  });

  it("puts the reply box one gap under the line saying a thread has no messages", () => {
    render(() => <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend: vi.fn() }} />);
    const none = screen.getByText("No messages yet").parentElement!;
    const reply = screen.getByRole("textbox", { name: "Reply" });
    const gap = reply.getBoundingClientRect().top - none.getBoundingClientRect().bottom;
    expect(gap).toBe(16);
  });

  it("draws the reply box at the look COMPOSER_SIZE names", () => {
    render(() => (
      <OnGround ramp="dark" class="">
        <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend: vi.fn() }} />
      </OnGround>
    ));
    const look = SIZES.find((s) => s.size === COMPOSER_SIZE)!;
    const box = screen.getByRole("textbox", { name: "Reply" });
    expect(box.getBoundingClientRect().height).toBe(look.line);
    expect(getComputedStyle(box).borderTopLeftRadius).toBe(look.corner);
  });

  for (const look of SIZES) {
    it(`holds the ${look.size} box and its button at one ${look.line}px height, the box at a ${look.corner} corner`, async () => {
      render(() => (
        <OnGround ramp="dark" class="">
          <MessageComposer size={look.size} onSend={vi.fn()} />
        </OnGround>
      ));
      const box = screen.getByRole("textbox", { name: "Reply" });
      expect(box.getBoundingClientRect().height).toBe(look.line);
      expect(getComputedStyle(box).borderTopLeftRadius).toBe(look.corner);
      await userEvent.fill(box, "Hello");
      const send = screen.getByRole("button", { name: "Send" });
      await waitFor(() => expect(send.getBoundingClientRect().height).toBe(look.line));
      await waitFor(() =>
        expect(send.parentElement!.getBoundingClientRect().width).toBe(look.line),
      );
      expect(box.getBoundingClientRect().height).toBe(look.line);
    });
  }

  for (const look of SIZES) {
    it(`draws the ${look.size} look's send button focus ring whole when Tab reaches it from the box`, async () => {
      render(() => (
        <OnGround ramp="dark" class="">
          <MessageComposer size={look.size} onSend={vi.fn()} />
        </OnGround>
      ));
      const box = screen.getByRole("textbox", { name: "Reply" });
      await userEvent.fill(box, "Hello");
      const send = screen.getByRole("button", { name: "Send" });
      const wrap = send.parentElement!;
      await waitFor(() => expect(getComputedStyle(wrap).scale).toBe("1"));
      await waitFor(() => expect(wrap.getBoundingClientRect().width).toBe(look.line));
      await userEvent.tab();
      expect(document.activeElement).toBe(send);
      expect(getComputedStyle(wrap).overflow).toBe("visible");
      const style = getComputedStyle(send);
      expect(style.outlineStyle).toBe("solid");
      const reach = Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth);
      expect(reach).toBeGreaterThan(0);
      const button = send.getBoundingClientRect();
      const ring = {
        left: button.left - reach,
        top: button.top - reach,
        right: button.right + reach,
        bottom: button.bottom + reach,
      };
      const clips: { name: string; left: number; top: number; right: number; bottom: number }[] =
        [];
      const unread: string[] = [];
      for (let el = send.parentElement; el && el !== document.body; el = el.parentElement) {
        const s = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const name = `${el.tagName.toLowerCase()}.${el.className}`;
        const overflows = s.overflowX !== "visible" || s.overflowY !== "visible";
        if (overflows) clips.push({ name, ...rect.toJSON() });
        if (s.clipPath === "none") continue;
        const inset = /^inset\((-?[\d.]+)px\)$/.exec(s.clipPath);
        if (!inset) {
          unread.push(s.clipPath);
          continue;
        }
        const by = Number.parseFloat(inset[1]!);
        clips.push({
          name: `${name} clip-path`,
          left: rect.left + by,
          top: rect.top + by,
          right: rect.right - by,
          bottom: rect.bottom - by,
        });
      }
      expect(unread).toEqual([]);
      const outside = clips.filter(
        (clip) =>
          ring.left < clip.left ||
          ring.top < clip.top ||
          ring.right > clip.right ||
          ring.bottom > clip.bottom,
      );
      expect(outside.map((clip) => clip.name)).toEqual([]);
    });
  }

  for (const look of SIZES) {
    it(`clips the ${look.size} look's hidden button away, so nothing of it reaches past the box`, () => {
      render(() => (
        <OnGround ramp="dark" class="">
          <MessageComposer size={look.size} onSend={vi.fn()} />
        </OnGround>
      ));
      const box = screen.getByRole("textbox", { name: "Reply" });
      const wrap = document.querySelector<HTMLElement>("button[aria-label='Send']")!.parentElement!;
      expect(getComputedStyle(wrap).overflow).toBe("hidden");
      expect(wrap.getBoundingClientRect().width).toBe(0);
      const line = box.parentElement!;
      expect(line.scrollWidth).toBe(line.clientWidth);
    });
  }

  for (const look of SIZES) {
    it(`grows the ${look.size} box with wrapped lines up to five, and back to one after a send`, async () => {
      const onSend = vi.fn().mockResolvedValue(undefined);
      render(() => (
        <OnGround ramp="dark" class="">
          <MessageComposer size={look.size} onSend={onSend} />
        </OnGround>
      ));
      const box = screen.getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement;
      await userEvent.fill(box, "One\nTwo\nThree");
      box.dispatchEvent(new Event("input", { bubbles: true }));
      const three = box.getBoundingClientRect().height;
      expect(three).toBe(look.three);
      await userEvent.fill(box, Array.from({ length: 12 }, (_, i) => `Line ${i}`).join("\n"));
      box.dispatchEvent(new Event("input", { bubbles: true }));
      expect(box.getBoundingClientRect().height).toBe(120);
      await userEvent.click(screen.getByRole("button", { name: "Send" }));
      await waitFor(() => expect(box.value).toBe(""));
      expect(box.getBoundingClientRect().height).toBe(look.line);
      expect(document.activeElement).toBe(box);
    });
  }

  it("brings the button in on width, margin, scale and opacity alone, on durations above zero", () => {
    render(() => <MessageThread messages={[]} emptyHint="Hint" reply={{ onSend: vi.fn() }} />);
    const wrap = document.querySelector<HTMLElement>("button[aria-label='Send']")!.parentElement!;
    const style = getComputedStyle(wrap);
    expect(style.transitionProperty).toBe("width, margin-left, scale, opacity");
    for (const duration of style.transitionDuration.split(",")) {
      expect(Number.parseFloat(duration)).toBeGreaterThan(0);
    }
  });
});
