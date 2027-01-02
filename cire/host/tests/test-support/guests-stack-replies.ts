import { screen, within } from "@tools/solid-testing";
import { expect, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { mergeRows, type RsvpSort, sortRows } from "../../src/lib/rsvp-filter";
import { applySavedReply } from "../../src/lib/rsvp-save";
import { RSVPS_300 } from "./guests-300";
import {
  cssPx,
  everyFrame,
  frames,
  FULL,
  jumpTo,
  loaded,
  rect,
  render,
  stackFetch,
  viewBar,
} from "./guests-stack";
import { renderOrganiserPage, routeFetch } from "./organiser-page";
import { revealWhere } from "./reveal";

export const EVENT = RSVPS_300.events[0]!;
export const OTHER = RSVPS_300.events[1]!;
export const ORDER = mergeRows(EVENT);
export const keyOf = (i: number, event = EVENT, order = ORDER) =>
  `${event.id}/${order[i]?.guestId ?? "none"}`;
export const ROW = "[data-row-key]";
export const replies = () => [...document.querySelectorAll<HTMLElement>(ROW)];
export const reply = (i: number) =>
  document.querySelector<HTMLElement>(`[data-row-key="${keyOf(i)}"]`);
export const indexOf = (row: Element) =>
  ORDER.findIndex((r) => `${EVENT.id}/${r.guestId}` === row.getAttribute("data-row-key"));
export const box = () =>
  document.querySelector<HTMLElement>("tbody") ??
  document.querySelector<HTMLElement>("ul[aria-label^='Replies']")!;
export const spacers = () => [...box().querySelectorAll<HTMLElement>(":scope > [data-spacer]")];
export const replyButton = (row: Element) =>
  row.querySelector<HTMLElement>("[aria-label*=' reply for ']")!;
export const compactNow = () => document.querySelector("tbody") === null;
/** A guest's place in the whole list, from 0, as a screen reader is told it. */
export const placeIn = (row: Element) =>
  compactNow()
    ? Number(row.getAttribute("aria-posinset")) - 1
    : Number(row.getAttribute("aria-rowindex")) - 2;
export const replyLine = () =>
  cssPx(
    compactNow()
      ? "calc(var(--chrome-h) + var(--bar-h, 0px))"
      : "calc(var(--chrome-h) + var(--bar-h, 0px) + var(--rsvp-head-h, 0px))",
    box().closest("[role=tabpanel]")!,
  );
export const nameIn = (row: Element) => row.querySelector("[data-name]")?.textContent?.trim() ?? "";
export const searchbox = () => within(viewBar()).getByRole("searchbox");

export async function repliesStill() {
  let last = "";
  let same = 0;
  for (let i = 0; i < 120 && same < 12; i += 1) {
    await frames(1);
    const now = `${scrollY}|${[...box().children]
      .map((r) => `${r.getAttribute("data-row-key") ?? "s"}@${rect(r).top}`)
      .join()}`;
    same = now === last ? same + 1 : 0;
    last = now;
  }
}

export async function bringReply(i: number, below = 0): Promise<HTMLElement> {
  const row = await revealWhere((r) => r.getAttribute("data-row-key") === keyOf(i), ROW);
  window.scrollTo(0, scrollY + rect(row).top - replyLine() - below);
  await repliesStill();
  return reply(i)!;
}

/**
 * The row whose key is `key`, looked for first at place `want`, where it
 * should be. A row filed anywhere else is found by walking the whole list, so
 * the caller can say which place it has.
 */
export async function revealAt(key: string, want: number): Promise<HTMLElement> {
  if (want < 0) throw new Error(`${key} has no place to look for it at`);
  const isIt = (row: HTMLElement) => row.getAttribute("data-row-key") === key;
  await frames(2);
  if (!replies().some(isIt)) await jumpTo(want, replies, placeIn).catch(() => undefined);
  return replies().find(isIt) ?? revealWhere(isIt, ROW);
}

export const flowing = () => {
  const kids = [...box().children];
  return kids.slice(1).every((r, i) => Math.abs(rect(r).top - rect(kids[i]!).bottom) <= 1);
};
export const flowEdges = () =>
  [...box().children]
    .map((r) => `${r.getAttribute("data-row-key") ?? "spacer"}: ${rect(r).top}–${rect(r).bottom}`)
    .join(", ");

export async function openRsvps(width: number, height: number, canEdit = true) {
  await page.viewport(width, height);
  render({ module: "guests", sub: "rsvps", canEdit });
  await loaded("rsvps");
}

export async function viaHeldRead(width: number, height: number, before?: () => void) {
  await page.viewport(width, height);
  routeFetch(stackFetch(), FULL);
  const routed = stackFetch().getMockImplementation()!;
  let reads = 0;
  let release: (body?: unknown) => void = () => {};
  stackFetch().mockImplementation(async (input: unknown, init?: RequestInit) => {
    const path = String(input).split("?")[0]!;
    if (path.endsWith("/rsvps") && (init?.method ?? "GET") === "GET") {
      reads += 1;
      if (reads === 2) {
        const body = await new Promise<unknown>((done) => (release = done));
        if (body !== undefined) return new Response(JSON.stringify(body), { status: 200 });
      }
    }
    return routed(input, init);
  });
  const shell = renderOrganiserPage({ module: "guests", sub: "rsvps" });
  await loaded("rsvps");
  shell.setSub("list");
  await loaded("list");
  before?.();
  shell.setSub("rsvps");
  await loaded("rsvps");
  await vi.waitFor(() => expect(reads).toBe(2));
  return { release: (body?: unknown) => release(body), reads: () => reads };
}

export function answerPuts(answer: "row" | "nothing" = "row") {
  const routed = stackFetch().getMockImplementation()!;
  const puts: string[] = [];
  let gets = 0;
  let held: Promise<void> | null = null;
  let sent: (() => void) | null = null;
  stackFetch().mockImplementation(async (input: unknown, init?: RequestInit) => {
    const path = String(input).split("?")[0]!;
    if (init?.method === "PUT") {
      puts.push(path);
      sent?.();
      sent = null;
      const pending = held;
      held = null;
      if (pending) await pending;
      if (answer === "nothing") return new Response("{}", { status: 200 });
      const body = JSON.parse(String(init.body)) as { status: string };
      const guestId = decodeURIComponent(/\/guests\/([^/]+)\/rsvps\//.exec(path)![1]!);
      return new Response(
        JSON.stringify({
          rsvp: {
            guestId,
            status: body.status,
            dietary: "",
            dietaryPresets: [],
            consentSource: "organiser_attested",
          },
        }),
        { status: 200 },
      );
    }
    if (path.endsWith("/rsvps")) gets += 1;
    return routed(input, init);
  });
  return {
    puts,
    gets: () => gets,
    nextPut: () => new Promise<void>((done) => (sent = done)),
    holdNext: () => {
      let release: () => void = () => {};
      held = new Promise<void>((done) => (release = done));
      return release;
    },
  };
}

export async function chooseStatus(row: Element, status: string) {
  replyButton(row).click();
  const select = await vi.waitFor(() => screen.getByRole("combobox", { name: "Status" }));
  await userEvent.selectOptions(select, status);
}

export interface Order {
  name: "replied first" | "household" | "not replied first" | "guest";
  select: string;
  heads: readonly string[];
}
export const ORDERS: readonly Order[] = [
  { name: "replied first", select: "status:ascending", heads: [] },
  { name: "household", select: "household:ascending", heads: ["Household"] },
  { name: "not replied first", select: "status:descending", heads: ["Status", "Status"] },
];
export const BY_GUEST: Order = { name: "guest", select: "guest:ascending", heads: ["Guest"] };
export const SORT_OF: Record<Order["name"], RsvpSort> = {
  "replied first": { key: "status", direction: "ascending" },
  household: { key: "household", direction: "ascending" },
  "not replied first": { key: "status", direction: "descending" },
  guest: { key: "guest", direction: "ascending" },
};

export async function orderBy(order: Order) {
  if (compactNow()) {
    const select = within(viewBar()).getByRole("combobox", { name: "Sort guests" });
    await userEvent.selectOptions(select, order.select);
  } else {
    for (const head of order.heads) {
      await userEvent.click(
        within(document.querySelector("thead")!).getByRole("button", {
          name: new RegExp(`^${head}`),
        }),
      );
    }
  }
  await repliesStill();
}

export function movingGuest(order: Order) {
  const listed = sortRows(ORDER, SORT_OF[order.name]);
  const silent = listed.filter((r) => !r.responded);
  if (order.name === "replied first") return silent[Math.floor(silent.length / 2)]!;
  if (order.name === "not replied first") return silent[silent.length - 1]!;
  return listed.find(
    (r, i) =>
      i > 100 &&
      !r.responded &&
      listed[i - 1]!.familyCode === r.familyCode &&
      !listed[i - 1]!.responded,
  )!;
}

/** `jump` reaches the guest without drawing the rows above; leave it off to check the page holds still. */
export async function firstReplyReadAgain(
  body: (guest: (typeof ORDER)[number]) => unknown,
  { jump = false } = {},
) {
  await openRsvps(1280, 800);
  const routed = stackFetch().getMockImplementation()!;
  let next: unknown = null;
  stackFetch().mockImplementation(async (input: unknown, init?: RequestInit) => {
    const path = String(input).split("?")[0]!;
    if (next && path.endsWith("/rsvps") && (init?.method ?? "GET") === "GET") {
      return new Response(JSON.stringify(next), { status: 200 });
    }
    return routed(input, init);
  });
  const net = answerPuts("nothing");
  const guest = movingGuest(ORDERS[0]!);
  const key = `${EVENT.id}/${guest.guestId}`;
  const found = jump
    ? await revealAt(key, ORDER.indexOf(guest))
    : await revealWhere((r) => r.getAttribute("data-row-key") === key, ROW);
  window.scrollTo(0, scrollY + rect(found).top - replyLine() - 200);
  await repliesStill();
  await chooseStatus(document.querySelector(`[data-row-key="${key}"]`)!, "attending");
  next = body(guest);
  const getsBefore = net.gets();
  await frames(1);
  const y = scrollY;
  const scrolls = everyFrame(() => scrollY - y);
  screen.getByRole("button", { name: "Save reply" }).click();
  await vi.waitFor(() => expect(net.gets()).toBeGreaterThan(getsBefore));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save reply" })).toBeNull());
  await repliesStill();
  return {
    guest,
    paged: scrolls(),
    row: document.querySelector<HTMLElement>(`[data-row-key="${key}"]`),
  };
}

export const repliedAs = (guestId: string, event = EVENT) =>
  applySavedReply(event, {
    guestId,
    status: "attending",
    dietary: "",
    dietaryPresets: [],
    consentSource: "organiser_attested",
  })!;

export async function scrollRepliesUp(screens = 1): Promise<number[]> {
  window.scrollTo(0, document.documentElement.scrollHeight);
  await repliesStill();
  const line = replyLine();
  const row = replies().find((r) => rect(r).top <= line + 1 && rect(r).bottom > line + 1);
  if (!row) return [];
  if (screens > 1) replyButton(row).focus({ preventScroll: true });
  await frames();
  const top = rect(row).top;
  window.scrollBy(0, -screens * innerHeight);
  const moved: number[] = [];
  for (let i = 0; i < 20; i += 1) {
    await frames(1);
    moved.push(row.isConnected ? Math.round((rect(row).top - top) * 10) / 10 : Number.NaN);
  }
  return moved;
}
export const steadyBy = (moved: number[], screens: number) =>
  moved.length > 0 && moved.every((m) => Math.abs(m - screens * innerHeight) <= 1);

export async function editorAway(i: number, button: string) {
  const row = await bringReply(i, 100);
  replyButton(row).click();
  const own = await vi.waitFor(() => screen.getByRole("button", { name: button }));
  own.focus({ preventScroll: true });
  window.scrollBy(0, 3 * innerHeight);
  await repliesStill();
  return own;
}
