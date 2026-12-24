import { cleanup, fireEvent, render, screen, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/components/GuestEmailBox";
import "../../src/components/PulseAccountLink";
import { EventSheet } from "../../src/components/EventSheet";
import { GiftMoneyPanel } from "../../src/components/gift-registry/GiftMoneyPanel";
import { GiftRegistryItemCard } from "../../src/components/gift-registry/GiftRegistryItemCard";
import type {
  ClaimResult,
  EventSummary,
  FamilyMember,
  RsvpSummary,
} from "../../src/components/types";
import type { GiftRegistryHouseholdClaim } from "../../src/lib/gift-registry";
import type { GiftRegistryItem } from "../../src/lib/gift-registry-read";
import { wearFrame } from "../test-support/frame-sheet";
import { LoginSection } from "../test-support/login-section";

wearFrame("classic");

const PHONE: readonly [number, number] = [390, 844];
const WIDE: readonly [number, number] = [1024, 900];

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await page.viewport(...PHONE);
});

const frame = () => new Promise(requestAnimationFrame);

function revealOf(el: Element): HTMLElement {
  const wrapper = el.closest<HTMLElement>('[class~="grid-rows-[0fr]"], [class~="grid-rows-[1fr]"]');
  if (!wrapper) throw new Error("no Reveal wrapper round the element");
  return wrapper;
}

function heldHeight(wrapper: HTMLElement): number {
  const s = getComputedStyle(wrapper);
  return (
    wrapper.getBoundingClientRect().height - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom)
  );
}

function cutAboveEdge(wrapper: HTMLElement): number {
  const content = wrapper.firstElementChild!.firstElementChild!;
  let cut = Infinity;
  for (let a = content.parentElement; a; a = a.parentElement) {
    const s = getComputedStyle(a);
    if (s.overflowY === "clip" || s.overflowY === "hidden") {
      cut = Math.min(cut, a.getBoundingClientRect().bottom - parseFloat(s.borderBottomWidth));
    }
    if (a === wrapper) break;
  }
  return wrapper.getBoundingClientRect().bottom - cut;
}

async function sampleOpening(wrapper: HTMLElement) {
  await frame();
  const running = wrapper.getAnimations() as CSSTransition[];
  const properties = running.map((a) => a.transitionProperty).toSorted();
  const durations = running.map((a) => Number(a.effect?.getTiming().duration));
  for (const a of running) {
    a.pause();
    a.currentTime = Number(a.effect?.getTiming().duration ?? 0) / 4;
  }
  const quarter = {
    height: heldHeight(wrapper),
    opacity: Number(getComputedStyle(wrapper).opacity),
    cut: cutAboveEdge(wrapper),
  };
  for (const a of running) a.finish();
  await frame();
  return {
    properties,
    durations,
    quarter,
    settled: { height: heldHeight(wrapper), opacity: Number(getComputedStyle(wrapper).opacity) },
  };
}

function durSlow(): number {
  const probe = document.createElement("div");
  probe.style.transitionDuration = "var(--dur-slow)";
  document.body.append(probe);
  const ms = parseFloat(getComputedStyle(probe).transitionDuration) * 1000;
  probe.remove();
  return ms;
}

function expectGrowsOpen(sample: Awaited<ReturnType<typeof sampleOpening>>) {
  expect(sample.properties).toEqual(["grid-template-rows", "opacity"]);
  expect(sample.durations).toEqual([durSlow(), durSlow()]);
  expect(sample.settled.height).toBeGreaterThan(0);
  expect(sample.quarter.height).toBeGreaterThan(0);
  expect(sample.quarter.height).toBeLessThan(sample.settled.height);
  expect(sample.quarter.cut).toBeCloseTo(0, 0);
  expect(sample.quarter.opacity).toBeGreaterThan(0);
  expect(sample.quarter.opacity).toBeLessThan(1);
  expect(sample.settled.opacity).toBe(1);
}

function expectShut(wrapper: HTMLElement) {
  expect(heldHeight(wrapper)).toBe(0);
  expect(wrapper.textContent).toBe("");
}

function rowsTransitioning(wrapper: HTMLElement): boolean {
  return wrapper
    .getAnimations()
    .some((a) => (a as CSSTransition).transitionProperty === "grid-template-rows");
}

function ringClippers(el: HTMLElement): string[] {
  const style = getComputedStyle(el);
  expect(style.outlineStyle, "the element draws no focus outline").not.toBe("none");
  expect(parseFloat(style.outlineWidth)).toBeGreaterThanOrEqual(2);
  const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
  const box = el.getBoundingClientRect();
  const ring = {
    left: box.left - reach,
    right: box.right + reach,
    top: box.top - reach,
    bottom: box.bottom + reach,
  };
  const cut: string[] = [];
  for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
    const s = getComputedStyle(a);
    const r = a.getBoundingClientRect();
    const edge = {
      left: r.left + parseFloat(s.borderLeftWidth),
      right: r.right - parseFloat(s.borderRightWidth),
      top: r.top + parseFloat(s.borderTopWidth),
      bottom: r.bottom - parseFloat(s.borderBottomWidth),
    };
    const name = `${a.tagName.toLowerCase()}.${a.className}`;
    if (s.overflowX !== "visible") {
      if (ring.left < edge.left - 0.5) cut.push(`${name} cuts its left`);
      if (ring.right > edge.right + 0.5) cut.push(`${name} cuts its right`);
    }
    if (s.overflowY === "clip" || s.overflowY === "hidden") {
      if (ring.top < edge.top - 0.5) cut.push(`${name} cuts its top`);
      if (ring.bottom > edge.bottom + 0.5) cut.push(`${name} cuts its bottom`);
    }
  }
  return cut;
}

const event: EventSummary = {
  id: "event-1",
  name: "Mehndi",
  description: "Henna evening",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const priya: FamilyMember = {
  guestId: "guest-priya",
  firstName: "Priya",
  lastName: "Sharma",
  nickname: null,
  eventIds: ["event-1"],
};

function mountSheet(existingRsvps?: readonly RsvpSummary[]) {
  render(() => (
    <EventSheet
      panel="rsvp"
      siteUrl="https://invite.test/w"
      event={event}
      members={[priya]}
      existingRsvps={existingRsvps}
      apiUrl="https://api.test"
      onClose={() => {}}
    />
  ));
  return screen.getByRole("group", { name: /priya sharma/i }) as HTMLElement;
}

async function settleSheet() {
  await frame();
  const dialog = document.querySelector("dialog") as HTMLElement;
  await Promise.allSettled(dialog.getAnimations({ subtree: true }).map((a) => a.finished));
}

const dietaryGroup = (fieldset: HTMLElement) =>
  within(fieldset).queryByRole("group", { name: /dietary requirements for priya/i });

describe("the dietary picker", () => {
  it("grows open after Attending, and goes at once after Not attending", async () => {
    const fieldset = mountSheet();
    await settleSheet();
    expect(dietaryGroup(fieldset)).toBeNull();

    fireEvent.click(within(fieldset).getByText("Attending"));
    const wrapper = revealOf(dietaryGroup(fieldset)!);
    expectGrowsOpen(await sampleOpening(wrapper));

    fireEvent.click(within(fieldset).getByText("Not attending"));
    await frame();
    expect(dietaryGroup(fieldset)).toBeNull();
    expectShut(wrapper);
  });

  it("takes no tap meant for the answer above it, shut, opening or open", async () => {
    const fieldset = mountSheet();
    await settleSheet();
    const answer = within(fieldset).getByText("Not attending").closest("button")!;
    const tapsBottomEdge = () => {
      const r = answer.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.bottom - 2);
      return hit !== null && answer.contains(hit);
    };
    expect(tapsBottomEdge(), "shut").toBe(true);

    fireEvent.click(within(fieldset).getByText("Attending"));
    const wrapper = revealOf(dietaryGroup(fieldset)!);
    await frame();
    const running = wrapper.getAnimations();
    for (const a of running) {
      a.pause();
      a.currentTime = Number(a.effect?.getTiming().duration ?? 0) / 2;
    }
    expect(tapsBottomEdge(), "halfway open").toBe(true);

    for (const a of running) a.finish();
    await frame();
    expect(tapsBottomEdge(), "open").toBe(true);
  });

  it("is simply open, with nothing moving, for a reply on file", async () => {
    const fieldset = mountSheet([
      {
        guestId: priya.guestId,
        eventId: event.id,
        status: "attending",
        dietary: "",
        dietaryPresets: ["vegetarian"],
        consentCurrent: true,
      },
    ]);
    await frame();
    const wrapper = revealOf(dietaryGroup(fieldset)!);
    expect(rowsTransitioning(wrapper)).toBe(false);
    expect(heldHeight(wrapper)).toBeGreaterThan(0);
  });

  it.each([
    ["on a phone, where the pills scroll", PHONE],
    ["from md:, where they wrap", WIDE],
  ] as const)("keeps a focused pill's whole ring %s", async (_, viewport) => {
    await page.viewport(...viewport);
    const fieldset = mountSheet();
    await settleSheet();
    fireEvent.click(within(fieldset).getByText("Attending"));
    await settleSheet();

    const first = within(dietaryGroup(fieldset)!).getAllByRole("checkbox")[0]!;
    first.focus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}{Tab}");
    expect(document.activeElement).toBe(first);
    expect(ringClippers(first.closest("label")!)).toEqual([]);
  });

  it("keeps the whole ring of the Anything else field", async () => {
    const fieldset = mountSheet();
    await settleSheet();
    fireEvent.click(within(fieldset).getByText("Attending"));
    await settleSheet();
    (within(fieldset).getByText("Other").closest("label") as HTMLElement).click();
    await settleSheet();

    const field = within(fieldset).getByPlaceholderText(/no onion/i) as HTMLInputElement;
    field.focus();
    expect(ringClippers(field)).toEqual([]);
  });
});

describe("the gift page's Another amount field", () => {
  it("grows open when chosen, and goes at once when a set amount is", async () => {
    render(() => (
      <GiftMoneyPanel apiUrl="https://api.test" slug="w" currency="AUD" inviteHref="/w" />
    ));
    expect(document.querySelector("[data-gift-money-amount]")).toBeNull();

    fireEvent.click(screen.getByText("Another amount"));
    const field = document.querySelector("[data-gift-money-amount]")!;
    const wrapper = revealOf(field);
    expectGrowsOpen(await sampleOpening(wrapper));

    const set = screen.getAllByRole("radio")[0]!;
    fireEvent.click(set);
    await frame();
    expect(document.querySelector("[data-gift-money-amount]")).toBeNull();
    expectShut(wrapper);
  });
});

const gift: GiftRegistryItem = {
  id: "gi-1",
  kind: "product",
  title: "Copper pan",
  description: "For the kitchen.",
  imageName: null,
  imageCrop: null,
  externalUrl: null,
  priceMinor: null,
  quantityWanted: 2,
  quantityClaimed: 0,
  category: null,
  sortOrder: 0,
};

function mountCard() {
  render(() => (
    <div style={{ width: "320px" }}>
      <GiftRegistryItemCard
        item={gift}
        currency="AUD"
        imageBase={null}
        claim={undefined}
        canClaim={true}
        busy={false}
        onClaim={async () => false}
        onRelease={() => {}}
      />
    </div>
  ));
  return document.querySelector("article") as HTMLElement;
}

interface ClaimAnswer {
  landed: boolean;
  item?: GiftRegistryItem;
}

function mountDrivenCard() {
  const [item, setItem] = createSignal(gift);
  const [busy, setBusy] = createSignal(false);
  const [claim, setClaim] = createSignal<GiftRegistryHouseholdClaim>();
  let settle: ((answer: ClaimAnswer) => void) | undefined;
  render(() => (
    <>
      <button type="button">Elsewhere</button>
      <div style={{ width: "320px" }}>
        <GiftRegistryItemCard
          item={item()}
          currency="AUD"
          imageBase={null}
          claim={claim()}
          canClaim={true}
          busy={busy()}
          onClaim={async (body) => {
            setBusy(true);
            const answer = await new Promise<ClaimAnswer>((resolve) => (settle = resolve));
            setBusy(false);
            if (answer.item) setItem(answer.item);
            await Promise.resolve();
            if (answer.landed) {
              setClaim({
                itemId: gift.id,
                status: "reserved",
                quantity: body.quantity ?? 1,
                note: body.note ?? null,
                displayName: body.displayName ?? null,
              });
            }
            return answer.landed;
          }}
          onRelease={() => {}}
        />
      </div>
    </>
  ));
  return {
    setItem,
    async answer(answer: ClaimAnswer) {
      if (!settle) throw new Error("no claim in flight");
      settle(answer);
      await frame();
    },
  };
}

async function openReserveForm() {
  fireEvent.click(screen.getByRole("button", { name: "Reserve" }));
  await frame();
  for (const a of revealOf(document.querySelector("form")!).getAnimations()) a.finish();
  await frame();
}

async function pressConfirm() {
  screen.getByRole("button", { name: "Confirm" }).focus();
  await userEvent.keyboard("{Enter}");
  await frame();
}

describe("a gift's reserve form", () => {
  it("adds nothing to the card while it is shut", async () => {
    const card = mountCard();
    await frame();
    const reserve = screen.getByRole("button", { name: "Reserve" });
    const body = reserve.parentElement!.parentElement!;
    const padding = parseFloat(getComputedStyle(body).paddingBottom);
    const gap =
      body.getBoundingClientRect().bottom - reserve.parentElement!.getBoundingClientRect().bottom;
    expect(card.contains(body)).toBe(true);
    expect(gap).toBeCloseTo(padding, 1);
  });

  it("grows open on Reserve, and Cancel shuts it at once with focus back on Reserve", async () => {
    mountCard();
    fireEvent.click(screen.getByRole("button", { name: "Reserve" }));
    const form = document.querySelector("form")!;
    const wrapper = revealOf(form);
    expectGrowsOpen(await sampleOpening(wrapper));

    const cancel = within(form).getByRole("button", { name: "Cancel" });
    cancel.focus();
    await userEvent.keyboard("{Enter}");
    await frame();
    expect(document.querySelector("form")).toBeNull();
    expectShut(wrapper);
    const reserve = screen.getByRole("button", { name: "Reserve" });
    expect(document.activeElement).toBe(reserve);
    expect(reserve.hasAttribute("data-quiet-focus")).toBe(false);
  });

  it("hands focus back without the ring when Cancel is tapped", async () => {
    mountCard();
    await openReserveForm();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await frame();
    const reserve = screen.getByRole("button", { name: "Reserve" });
    expect(document.activeElement).toBe(reserve);
    expect(reserve.hasAttribute("data-quiet-focus")).toBe(true);
  });

  it("keeps the whole ring of its first field", async () => {
    mountCard();
    await openReserveForm();
    const field = screen.getByRole("spinbutton") as HTMLInputElement;
    field.focus();
    expect(ringClippers(field)).toEqual([]);
  });

  it("hands focus to Change once a reservation sent from Confirm lands", async () => {
    const card = mountDrivenCard();
    await openReserveForm();
    await pressConfirm();
    expect(screen.getByRole("button", { name: "Saving" })).toHaveProperty("disabled", true);
    expect(document.activeElement).toBe(document.body);

    await card.answer({ landed: true });
    expect(document.querySelector("form")).toBeNull();
    const change = screen.getByRole("button", { name: "Change" });
    expect(document.activeElement).toBe(change);
    expect(change.hasAttribute("data-quiet-focus")).toBe(false);
  });

  it("hands focus to Change without the ring when Confirm is tapped", async () => {
    const card = mountDrivenCard();
    await openReserveForm();
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await frame();

    await card.answer({ landed: true });
    const change = screen.getByRole("button", { name: "Change" });
    expect(document.activeElement).toBe(change);
    expect(change.hasAttribute("data-quiet-focus")).toBe(true);
  });

  it("hands focus to the gift's title when Confirm loses the last one to another household", async () => {
    const card = mountDrivenCard();
    await openReserveForm();
    await pressConfirm();

    await card.answer({ landed: false, item: { ...gift, quantityClaimed: gift.quantityWanted } });
    expect(document.querySelector("form")).toBeNull();
    expect(screen.getByRole("button", { name: "Reserved" })).toHaveProperty("disabled", true);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: gift.title }));
  });

  it("gives focus back to Confirm when a refused claim leaves the form open", async () => {
    const card = mountDrivenCard();
    await openReserveForm();
    await pressConfirm();
    expect(document.activeElement).toBe(document.body);

    await card.answer({ landed: false });
    expect(document.querySelector("form")).not.toBeNull();
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(document.activeElement).toBe(confirm);
    expect(confirm.hasAttribute("data-quiet-focus")).toBe(false);
  });

  it("hands focus from a field to Change when the list is re-read before the household's own claim", async () => {
    const card = mountDrivenCard();
    await openReserveForm();
    screen.getByRole("spinbutton").focus();
    await userEvent.keyboard("{Enter}");
    await frame();

    await card.answer({ landed: true, item: { ...gift, quantityClaimed: gift.quantityWanted } });
    expect(document.querySelector("form")).toBeNull();
    const change = screen.getByRole("button", { name: "Change" });
    expect(document.activeElement).toBe(change);
    expect(change.hasAttribute("data-quiet-focus")).toBe(false);
  });

  it("leaves focus where the guest moved it while the claim was in flight", async () => {
    const card = mountDrivenCard();
    await openReserveForm();
    await pressConfirm();
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();

    await card.answer({ landed: true });
    expect(document.querySelector("form")).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it("leaves focus outside the card where it is when another household takes the last one", async () => {
    const card = mountDrivenCard();
    await openReserveForm();
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();

    card.setItem({ ...gift, quantityClaimed: gift.quantityWanted });
    await frame();
    expect(document.querySelector("form")).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });
});

const household: ClaimResult = {
  publicId: "FEATHERSTONEHAUGH-JOY-RK97",
  familyName: "Featherstonehaugh",
  members: [
    { guestId: "g-max", firstName: "Maximiliana", lastName: "F", nickname: null, eventIds: [] },
    { guestId: "g-bo", firstName: "Bo", lastName: "F", nickname: null, eventIds: [] },
  ],
  events: [],
  rsvps: [],
  accountLink: { enabled: true, signedIn: false, linkedGuestIds: [] },
  member: null,
};

function stubMemberApi() {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      Promise.resolve(
        String(url).endsWith("/api/claim/member")
          ? Response.json({ member: { guestId: "g-max" }, accountLink: household.accountLink })
          : new Response(null, { status: 204 }),
      ),
    ),
  );
}

const emailBox = () => screen.queryByRole("region", { name: "Wedding emails" });

describe("the household's email and musubi boxes", () => {
  it("grow open as one block once a member is chosen", async () => {
    stubMemberApi();
    const [result, setResult] = createSignal<ClaimResult>(household);
    render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={result()}
        onClaimed={() => {}}
        onSignOut={() => {}}
        onMemberChange={(update) => setResult(update)}
      />
    ));
    await frame();
    expect(emailBox()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Maximiliana" }));
    const box = await screen.findByRole("region", { name: "Wedding emails" });
    const wrapper = revealOf(box);
    const link = await screen.findByText("Link your musubi account");
    expect(revealOf(link)).toBe(wrapper);
    expectGrowsOpen(await sampleOpening(wrapper));
  });

  it("are simply open, with nothing moving, for a household restored from its session", async () => {
    const [result, setResult] = createSignal<ClaimResult | null>(null);
    const [revealed, setRevealed] = createSignal(false);
    render(() => (
      <LoginSection
        apiUrl="https://api.test"
        result={result()}
        revealed={revealed()}
        onClaimed={() => {}}
        onSignOut={() => {}}
        onMemberChange={(update) => setResult((r) => (r ? update(r) : r))}
      />
    ));
    await frame();
    setRevealed(true);
    setResult({ ...household, member: { guestId: "g-max" } });
    flush();
    const box = await screen.findByRole("region", { name: "Wedding emails" });
    await frame();
    const wrapper = revealOf(box);
    expect(rowsTransitioning(wrapper)).toBe(false);
    expect(heldHeight(wrapper)).toBeGreaterThan(0);
  });
});
