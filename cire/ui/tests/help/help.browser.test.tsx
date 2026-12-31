import type { JSX } from "@solidjs/web";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { avatarTriggerClass } from "../../src/avatar-trigger-class";
import Button from "../../src/button";
import { cardClass } from "../../src/card";
import AvatarDot from "../../src/help/avatar-dot";
import HelpForm, { type SendOutcome } from "../../src/help/help-form";
import { HelpOutline, HelpWait } from "../../src/help/help-outline";
import HelpPage, { type HelpPageProps } from "../../src/help/help-page";
import type { HelpStatus } from "../../src/help/status-chip";
import TicketEntry, {
  type TicketEntryProps,
  type WriteAgainOutcome,
} from "../../src/help/ticket-entry";
import TicketList from "../../src/help/ticket-list";
import UnreadDot from "../../src/help/unread-dot";

import "../test-support/tailwind.css";
import { setBrowserText } from "../test-support/browser-text";
import { deferred } from "../test-support/deferred";
import { backdropLayers, composite, inkRatio, ratio } from "../test-support/paint";

const RAMPS = ["dark", "light"] as const;
const FRAMES = [
  { width: 320, text: 16 },
  { width: 320, text: 32 },
  { width: 390, text: 16 },
  { width: 390, text: 32 },
  { width: 1440, text: 16 },
] as const;

// WARNING: `Reveal` reaches a quarter rem past its content on each side, for the focus ring.
const revealRoom = (text: number) => text / 4;

const SUPPORT = "a-support-address-with-no-space-to-break-at@example.test";
const WORD = "Wolfeschlegelsteinhausenbergerdorff".repeat(3);
const ABOUT = { page: "Guests", subject: WORD, reason: "You have used all your plan holds" };

afterEach(async () => {
  cleanup();
  await setBrowserText(16);
});

const type = (label: string | RegExp, value: string) =>
  fireEvent.input(screen.getByLabelText(label), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name));

const form = (outcome: SendOutcome) => (
  <HelpForm about={ABOUT} address="optional" supportEmail={SUPPORT} onSend={async () => outcome} />
);
async function sendIt() {
  type("How can we help?", WORD.repeat(35));
  type(/^Your email address/, `${WORD.slice(0, 60)}@example.test`);
  press("Send");
  await expect.poll(() => document.activeElement?.tagName).toMatch(/^(DIV|SECTION)$/);
}

const entry = (onWriteAgain?: TicketEntryProps["onWriteAgain"]) => (
  <TicketEntry
    about={ABOUT}
    reference="CS-7K4M2Q"
    status="answered"
    messages={[
      { id: "a", author: "customer", text: WORD, createdAt: 0 },
      { id: "b", author: "support", text: `https://example.test/${WORD}`, createdAt: 0 },
    ]}
    supportEmail={SUPPORT}
    onWriteAgain={onWriteAgain ?? (async () => ({ ok: false, reason: "ticket_full" }))}
    onClose={async () => ({ ok: false, reason: "failed" })}
  />
);

const TAKEN: SendOutcome = { ok: true, reference: "CS-7K4M2Q" };
const STATUSES: readonly HelpStatus[] = ["new", "answered", "closed"];

const list = () => (
  <div class={cardClass({ padding: "lg" })}>
    <TicketList
      tickets={STATUSES.map((status) => ({
        id: status,
        about: ABOUT,
        status,
        date: 0,
        unread: status === "answered",
      }))}
      onOpen={() => {}}
    />
  </div>
);

const NEVER = new Promise<never>(() => {});

const TICKET = {
  id: "t1",
  reference: "CS-7K4M2Q",
  status: "answered",
  about: { page: "guests", subject: { id: "w1", name: WORD }, reason: "plan_full" },
  createdAt: 0,
  lastMessageAt: 0,
  unread: true,
} as const;

function helpPage(at?: string, over: Partial<HelpPageProps["support"]> = {}) {
  const support: HelpPageProps["support"] = {
    tickets: () => [TICKET, { ...TICKET, id: "t2", unread: false }],
    sent: () => 0,
    readTickets: async () => true,
    readTicket: async () => ({
      ok: true,
      ticket: TICKET,
      messages: [{ id: "a", author: "customer", text: WORD, createdAt: 0 }],
    }),
    writeAgain: async () => ({ ok: true }),
    close: async () => ({ ok: true }),
    ...over,
  };
  return (
    <HelpPage
      support={support}
      ticketId={at}
      onOpen={() => {}}
      onBack={() => {}}
      pageWords={() => "Guests"}
      supportEmail={SUPPORT}
      ask={<Button size="sm">Ask for help</Button>}
    />
  );
}

interface Screen {
  readonly name: string;
  readonly children: () => JSX.Element;
  readonly act?: () => Promise<void> | void;
}

const SCREENS: readonly Screen[] = [
  { name: "the form", children: () => form(TAKEN) },
  {
    name: "a failed send",
    children: () => form({ ok: false, reason: "signed_out" }),
    act: sendIt,
  },
  {
    name: "a refused send",
    children: () => form({ ok: false, reason: "too_many" }),
    act: sendIt,
  },
  { name: "a sent request", children: () => form(TAKEN), act: sendIt },
  {
    name: "fields marked wrong",
    children: () => form(TAKEN),
    act: () => {
      type("How can we help?", "a".repeat(4100));
      type(/^Your email address/, "nobody");
      press("Send");
    },
  },
  { name: "the list", children: list },
  { name: "the Help page", children: () => helpPage() },
  {
    name: "a Help page that did not load",
    children: () => helpPage(undefined, { tickets: () => null, readTickets: async () => false }),
    act: async () => void (await screen.findByRole("alert")),
  },
  {
    name: "one request on the Help page",
    children: () => helpPage("t1"),
    act: async () => void (await screen.findByRole("article")),
  },
  {
    name: "a request that cannot be found",
    children: () =>
      helpPage("t1", { readTicket: async () => ({ ok: false, reason: "not_found" }) }),
    act: async () => void (await screen.findByText("We can't find this request")),
  },
  { name: "an empty list", children: () => <TicketList tickets={[]} onOpen={() => {}} /> },
  {
    name: "a request that did not close",
    children: () => entry(),
    act: async () => {
      press("That fixed it");
      await screen.findByRole("alert");
    },
  },
  {
    name: "a message that did not go",
    children: () => entry(),
    act: async () => {
      press("Write again");
      type("Your message", WORD);
      press("Send");
      await screen.findByRole("alert");
    },
  },
];

const shown = (frame: HTMLElement) =>
  [...frame.querySelectorAll<HTMLElement>("*")].filter(
    (el) => !el.closest("[class*='sr-only'], svg") && el.getClientRects().length > 0,
  );

const holdsWords = (el: HTMLElement) =>
  [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());

const nameOf = (el: Element) => `${el.tagName} ${el.textContent?.slice(0, 40)}`;

function draw(ramp: (typeof RAMPS)[number], children: () => JSX.Element): HTMLElement {
  const { container } = render(() => (
    <div
      data-ramp={ramp === "light" ? "light" : undefined}
      class="bg-ui-ground text-ui-ink font-ui-body p-4 max-[20rem]:p-2"
    >
      {children()}
    </div>
  ));
  return container.firstElementChild as HTMLElement;
}

const settled = (frame: HTMLElement) =>
  Promise.all(frame.getAnimations({ subtree: true }).map((motion) => motion.finished));

describe.each(SCREENS)("$name", ({ children, act }) => {
  it.each(FRAMES)("keeps every word in its box at $width px, text at $text px", async (at) => {
    await page.viewport(at.width, 900);
    await setBrowserText(at.text);
    const frame = draw("dark", children);
    await act?.();
    const { left, right } = frame.getBoundingClientRect();
    const spilt = shown(frame).filter((el) => {
      const box = el.getBoundingClientRect();
      const inner =
        el.tagName !== "INPUT" &&
        el.clientWidth > 0 &&
        el.scrollWidth > el.clientWidth + revealRoom(at.text);
      return box.left < left || box.right > right || inner;
    });
    expect(spilt.map(nameOf)).toEqual([]);
  });

  it.each(RAMPS)("reads at 4.5:1, %s", async (ramp) => {
    await page.viewport(390, 900);
    const frame = draw(ramp, children);
    await act?.();
    await settled(frame);
    const faint = shown(frame).filter((el) => holdsWords(el) && inkRatio(el) < 4.5);
    expect(faint.map((el) => `${nameOf(el)} ${inkRatio(el)}`)).toEqual([]);
  });
});

it.each(FRAMES)(
  "keeps a row's words inside its padding at $width px, text at $text px",
  async (at) => {
    await page.viewport(at.width, 900);
    await setBrowserText(at.text);
    const frame = draw("dark", list);
    const past = [...frame.querySelectorAll("button")].flatMap((row) => {
      const { paddingRight, borderRightWidth } = getComputedStyle(row);
      const edge =
        row.getBoundingClientRect().right -
        Number.parseFloat(paddingRight) -
        Number.parseFloat(borderRightWidth);
      return shown(row).filter((el) => el.getBoundingClientRect().right > edge + 0.5);
    });
    expect(past.map(nameOf)).toEqual([]);
  },
);

describe("Write again", () => {
  it("brings the box it opens onto the screen, from a button at its foot", async () => {
    await page.viewport(390, 640);
    const frame = draw("dark", () => (
      <>
        <div style={{ height: "900px" }} />
        {entry()}
      </>
    ));
    button("Write again").scrollIntoView({ block: "end" });
    press("Write again");
    await settled(frame);
    const foot = () => button("Send").getBoundingClientRect().bottom;
    await expect.poll(foot).toBeLessThanOrEqual(innerHeight + 1);
    expect(screen.getByLabelText("Your message").getBoundingClientRect().top).toBeGreaterThan(0);
  });

  it("scrolls nothing under someone who has gone on to another control", async () => {
    await page.viewport(390, 640);
    const frame = draw("dark", () => (
      <>
        <div style={{ height: "900px" }}>
          <button type="button">Elsewhere</button>
        </div>
        {entry()}
      </>
    ));
    button("Write again").scrollIntoView({ block: "end" });
    press("Write again");
    button("Elsewhere").focus({ preventScroll: true });
    const place = scrollY;
    await settled(frame);
    await new Promise((done) => requestAnimationFrame(done));
    expect(scrollY).toBe(place);
  });

  it("sits as far under the messages as they sit under the heading", () => {
    const frame = draw("dark", () => entry());
    const [header, messages] = ["header", "ol"].map((tag) =>
      frame.querySelector(tag)!.getBoundingClientRect(),
    );
    const over = messages!.top - header!.bottom;
    expect(over).toBeGreaterThan(0);
    expect(button("Write again").getBoundingClientRect().top - messages!.bottom).toBe(over);
  });

  it("leaves Cancel where it was while a message is sent", async () => {
    const answer = deferred<WriteAgainOutcome>();
    draw("dark", () => entry(() => answer.promise));
    press("Write again");
    type("Your message", "It happened again.");
    const rest = button("Cancel").getBoundingClientRect().left;
    press("Send");
    expect(button("Sending…").getAttribute("aria-busy")).toBe("true");
    expect(button("Cancel").getBoundingClientRect().left).toBe(rest);
    answer.resolve({ ok: true });
    await screen.findByRole("button", { name: "Write again" });
  });
});

it.each(RAMPS)("draws the dot at 3:1, %s", (ramp) => {
  const frame = draw(ramp, () => <UnreadDot count={2} />);
  const dot = frame.querySelector("[aria-hidden]")!;
  expect(dot.getBoundingClientRect().width).toBe(8);
  const layers = backdropLayers(dot);
  expect(ratio(composite(layers), composite(layers.slice(0, -1)))).toBeGreaterThanOrEqual(3);
});

describe.each(RAMPS)("the mark on an account menu, %s", (ramp) => {
  const menu = (count: number) =>
    draw(ramp, () => (
      <button type="button" class={`${avatarTriggerClass} relative`}>
        <AvatarDot count={count} />
      </button>
    )).querySelector("button")!;

  it("is not drawn at zero", () => {
    expect(menu(0).childElementCount).toBe(0);
  });

  it.each([1, 3])("is an 8px dot at the avatar's top corner, cut out at 3:1, for %i", (count) => {
    const avatar = menu(count);
    const dot = avatar.querySelector("[aria-hidden]")!;
    const box = dot.getBoundingClientRect();
    const edge = avatar.getBoundingClientRect();
    expect([box.width, box.height]).toEqual([8, 8]);
    expect([edge.right - box.right, box.top - edge.top]).toEqual([2, 2]);
    const layers = backdropLayers(dot);
    expect(ratio(composite(layers), composite(layers.slice(0, -1)))).toBeGreaterThanOrEqual(3);
  });
});

describe("a wait for Help", () => {
  const SHORT = { ...TICKET, about: { page: "guests", subject: { id: "w1", name: "Rosa" } } };
  const heights = (rows: Iterable<Element>) =>
    [...rows].map((row) => Math.round(row.getBoundingClientRect().height));
  const within1px = (row: number) =>
    [1, 2, 3].map(() => expect.toSatisfy((height: number) => Math.abs(height - row) <= 1));

  it.each([390, 1280])(
    "stands as tall as the rows that take its place, at %i px",
    async (width) => {
      await page.viewport(width, 900);
      const loaded = draw("dark", () =>
        helpPage(undefined, { tickets: () => [{ ...SHORT, unread: false }] }),
      );
      const [row] = heights(loaded.querySelectorAll("li"));
      const top = loaded.querySelector("li")!.getBoundingClientRect().top;
      cleanup();
      const reading = draw("dark", () =>
        helpPage(undefined, { tickets: () => null, readTickets: () => NEVER }),
      );
      expect(heights(reading.querySelectorAll("li"))).toEqual(within1px(row!));
      cleanup();
      const fetching = draw("dark", () => (
        <HelpWait says="Opening Help…">
          <HelpOutline />
        </HelpWait>
      ));
      expect(heights(fetching.querySelectorAll("li"))).toEqual(within1px(row!));
      expect(
        Math.abs(fetching.querySelector("li")!.getBoundingClientRect().top - top),
      ).toBeLessThan(8);
    },
  );

  it("paints no word of its sample, and cannot be pressed", async () => {
    await page.viewport(390, 900);
    const frame = draw("dark", () => helpPage("t1", { readTicket: () => NEVER }));
    const outline = frame.querySelector<HTMLElement>("[data-skeleton-outline]")!;
    expect(outline.inert).toBe(true);
    const inked = [...outline.querySelectorAll<HTMLElement>("*")].filter(
      (el) =>
        holdsWords(el) &&
        getComputedStyle(el).visibility !== "hidden" &&
        getComputedStyle(el).getPropertyValue("-webkit-text-fill-color") !== "rgba(0, 0, 0, 0)",
    );
    expect(inked.map(nameOf)).toEqual([]);
  });
});
