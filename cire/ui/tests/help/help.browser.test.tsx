import type { JSX } from "@solidjs/web";
import { cleanup, fireEvent, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import HelpForm, { type SendOutcome } from "../../src/help/help-form";
import type { HelpStatus } from "../../src/help/status-chip";
import TicketEntry from "../../src/help/ticket-entry";
import TicketList from "../../src/help/ticket-list";
import UnreadDot from "../../src/help/unread-dot";

import "../test-support/tailwind.css";
import { backdropLayers, composite, inkRatio, ratio } from "../test-support/paint";

const RAMPS = ["dark", "light"] as const;
const FRAMES = [
  { width: 320, text: "16px" },
  { width: 390, text: "16px" },
  { width: 390, text: "32px" },
  { width: 1440, text: "16px" },
] as const;

// WARNING: `Reveal` reaches a quarter rem past its content on each side, for the focus ring.
const revealRoom = (text: string) => Number.parseFloat(text) / 4;

const SUPPORT = "a-support-address-with-no-space-to-break-at@example.test";
const WORD = "Wolfeschlegelsteinhausenbergerdorff".repeat(3);
const ABOUT = { page: "Guests", subject: WORD, reason: "You have used all your plan holds" };

afterEach(() => {
  cleanup();
  document.documentElement.style.fontSize = "";
});

const type = (label: string | RegExp, value: string) =>
  fireEvent.input(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const form = (outcome: SendOutcome) => (
  <HelpForm
    about={ABOUT}
    onRemoveAbout={() => {}}
    address="optional"
    supportEmail={SUPPORT}
    onSend={async () => outcome}
  />
);
async function sendIt() {
  type("How can we help?", WORD.repeat(35));
  type(/^Your email address/, `${WORD.slice(0, 60)}@example.test`);
  press("Send");
  await expect.poll(() => document.activeElement?.tagName).toMatch(/^(DIV|SECTION)$/);
}

const entry = () => (
  <TicketEntry
    about={ABOUT}
    reference="CS-7K4M2Q"
    status="answered"
    messages={[
      { id: "a", author: "customer", text: WORD, createdAt: 0 },
      { id: "b", author: "support", text: `https://example.test/${WORD}`, createdAt: 0 },
    ]}
    supportEmail={SUPPORT}
    onWriteAgain={async () => ({ ok: false, reason: "ticket_full" })}
    onClose={async () => ({ ok: false, reason: "failed" })}
  />
);

const TAKEN: SendOutcome = { ok: true, reference: "CS-7K4M2Q" };
const STATUSES: readonly HelpStatus[] = ["new", "answered", "closed"];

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
  {
    name: "the list",
    children: () => (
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
    ),
  },
  { name: "an empty list", children: () => <TicketList tickets={[]} onOpen={() => {}} /> },
  {
    name: "a request that did not close",
    children: entry,
    act: async () => {
      press("That fixed it");
      await screen.findByRole("alert");
    },
  },
  {
    name: "a message that did not go",
    children: entry,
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
      class="bg-ui-ground text-ui-ink font-ui-body p-4"
    >
      {children()}
    </div>
  ));
  return container.firstElementChild as HTMLElement;
}

describe.each(SCREENS)("$name", ({ children, act }) => {
  it.each(FRAMES)("keeps every word in its box at $width px, text at $text", async (at) => {
    await page.viewport(at.width, 900);
    document.documentElement.style.fontSize = at.text;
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
    await Promise.all(frame.getAnimations({ subtree: true }).map((motion) => motion.finished));
    const faint = shown(frame).filter((el) => holdsWords(el) && inkRatio(el) < 4.5);
    expect(faint.map((el) => `${nameOf(el)} ${inkRatio(el)}`)).toEqual([]);
  });
});

it.each(RAMPS)("draws the dot at 3:1, %s", (ramp) => {
  const frame = draw(ramp, () => <UnreadDot count={2} />);
  const dot = frame.querySelector("[aria-hidden]")!;
  expect(dot.getBoundingClientRect().width).toBe(8);
  const layers = backdropLayers(dot);
  expect(ratio(composite(layers), composite(layers.slice(0, -1)))).toBeGreaterThanOrEqual(3);
});
