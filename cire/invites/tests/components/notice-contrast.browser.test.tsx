import { FRAMES } from "@cire/invite-frames";
import { PALETTE_PRESET_KEYS, SECTION_TONES, sectionToneVars, WCAG_TEXT_MIN } from "@cire/theme";
import legalLayout from "@cire/ui/legal-layout.astro?raw";
import { Notice, type NoticeTone } from "@shared/ui/ui/notice";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { EventSheet } from "../../src/components/EventSheet";
import { GiftRegistryPage } from "../../src/components/gift-registry/GiftRegistryPage";
import { applyPaletteToRoot } from "../../src/components/invite-theme";
import type {
  ClaimResult,
  EventSummary,
  FamilyMember,
  RsvpSummary,
} from "../../src/components/types";
import type { GiftRegistryHousehold } from "../../src/lib/gift-registry";
import type { GiftRegistry } from "../../src/lib/gift-registry-read";
import { wearFrame } from "../test-support/frame-sheet";
import { LOGIN_PANELS, LoginSection } from "../test-support/login-section";
import { composite, wordsRatio } from "../test-support/paint";

const TONES = ["info"] as const satisfies readonly NoticeTone[];
const GROUNDS = {
  page: "bg-bg",
  surface: "bg-surface",
  "raised surface": "bg-surface-raised",
} as const;

const LAZY = { timeout: 5_000 };

function noticeHolding(words: RegExp): Element {
  const region = screen.getByText(words).closest("[role='status']");
  const box = region?.firstElementChild;
  if (!box) throw new Error(`no status region holds ${words}`);
  return box;
}

function goldInk(): string {
  const probe = document.createElement("span");
  probe.className = "text-gold-ink";
  document.body.append(probe);
  const ink = getComputedStyle(probe).color;
  probe.remove();
  return ink;
}

function goldWords(root: Element): Element[] {
  const ink = goldInk();
  return [root, ...root.querySelectorAll("*")].filter(
    (el) =>
      getComputedStyle(el).color === ink &&
      Array.from(el.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      ),
  );
}

function clear(colour: string): boolean {
  return (
    composite(["#000", colour]) === "rgb(0, 0, 0)" &&
    composite(["#fff", colour]) === "rgb(255, 255, 255)"
  );
}

function fills(el: Element): boolean {
  const style = getComputedStyle(el);
  return !clear(style.backgroundColor) || style.backgroundImage !== "none";
}

function holdPlain(site: string, root: Element | null | undefined, short: string[]): void {
  if (!root) short.push(`${site}: not drawn`);
  else if (fills(root)) short.push(`${site}: tinted`);
}

function holdGold(
  site: string,
  root: Element | null | undefined,
  short: string[],
  { rule = false } = {},
): void {
  if (!root) {
    short.push(`${site}: not drawn`);
    return;
  }
  const words = goldWords(root);
  if (words.length === 0) short.push(`${site}: no gold words`);
  for (const el of words) {
    const said = `${site}, "${el.textContent?.trim().slice(0, 24)}"`;
    const ratio = wordsRatio(el);
    if (ratio < WCAG_TEXT_MIN) short.push(`${said}: ${ratio.toFixed(2)}`);
    for (let node: Element | null = el; node; node = node.parentElement) {
      if (fills(node)) short.push(`${said}: tinted by <${node.tagName.toLowerCase()}>`);
      if (node === root) break;
    }
  }
  if (rule) {
    const style = getComputedStyle(root);
    const kept =
      style.borderTopWidth === "1px" &&
      style.borderTopStyle === "solid" &&
      !clear(style.borderTopColor);
    if (!kept) short.push(`${site}: no border`);
  }
}

const preview: ClaimResult = {
  publicId: "PREVIEW-HOST-AB12",
  familyName: "Okafor",
  preview: true,
  members: [
    { guestId: "g-ada", firstName: "Ada", lastName: "Okafor", nickname: null, eventIds: ["e-1"] },
  ],
  events: [],
  rsvps: [],
};

const ada: FamilyMember = {
  guestId: "g-ada",
  firstName: "Ada",
  lastName: "Okafor",
  nickname: null,
  eventIds: ["e-1"],
  plusOneAllowed: true,
};
const ben: FamilyMember = { ...ada, guestId: "g-ben", firstName: "Ben", plusOneAllowed: false };

const household: ClaimResult = {
  publicId: "OKAFOR-LILY-AB12CD",
  familyName: "Okafor",
  members: [ada],
  events: [],
  rsvps: [],
  accountLink: {
    enabled: true,
    signedIn: true,
    linkedGuestIds: ["g-ada"],
    account: { displayName: "Ada Okafor", handle: "ada", avatarUrl: null, matchesMember: true },
  },
  member: { guestId: "g-ada" },
};

const event: EventSummary = {
  id: "e-1",
  name: "Ceremony",
  description: "Vows on the lawn",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T18:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const replies: RsvpSummary[] = [
  { guestId: "g-ada", eventId: "e-1", status: "attending", dietary: "" },
  { guestId: "g-ben", eventId: "e-1", status: "declined", dietary: "" },
];

const LIST: GiftRegistry = {
  headline: null,
  message: null,
  cashGiftsEnabled: true,
  currency: "AUD",
  items: [
    {
      id: "i-pan",
      kind: "product",
      title: "Copper pan",
      description: null,
      imageName: null,
      imageCrop: null,
      externalUrl: null,
      priceMinor: 12_000,
      quantityWanted: 2,
      quantityClaimed: 1,
      category: null,
      sortOrder: 0,
    },
  ],
  funds: [
    {
      id: "f-trip",
      title: "Honeymoon",
      description: null,
      imageName: null,
      imageCrop: null,
      sortOrder: 0,
    },
  ],
};

const LONG_NAME = "W".repeat(120);

const GIFT_STATES = {
  "signed in": {
    claims: [
      { itemId: "i-pan", quantity: 1, status: "reserved", note: null, displayName: LONG_NAME },
    ],
  },
  "signed out": null,
  preview: { claims: [], preview: true },
} as const satisfies Record<string, GiftRegistryHousehold | null>;

const home = window.location.href;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.cookie = "cire_claimed=; Path=/; Max-Age=0";
  window.history.replaceState(null, "", home);
  applyPaletteToRoot(null);
  const root = document.documentElement;
  for (const name of Array.from(root.style)) {
    if (name.startsWith("--")) root.style.removeProperty(name);
  }
});

async function renderGiftPage(state: keyof typeof GIFT_STATES, themeVars: Record<string, string>) {
  const mine = GIFT_STATES[state];
  if (mine) document.cookie = "cire_claimed=1; Path=/";
  window.history.replaceState(null, "", "?gift=thanks");
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const body = String(input).endsWith("/registry/mine") ? mine : LIST;
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: body === null ? 401 : 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  const view = render(() => (
    <GiftRegistryPage
      apiUrl="https://api.test"
      slug="ada-and-ben"
      inviteHref="/ada-and-ben"
      themeVars={themeVars}
    />
  ));
  const drawn = {
    "signed in": ["[data-gift-mine]", "input[name='gift-amount']:checked"],
    "signed out": ["[data-gift-signed-out]"],
    preview: ["[data-gift-preview]"],
  }[state];
  for (const selector of drawn) {
    await vi.waitFor(() => expect(view.container.querySelector(selector)).not.toBeNull(), LAZY);
  }
  return view;
}

describe.each(PALETTE_PRESET_KEYS)("the %s scheme", (palettePreset) => {
  beforeEach(() => wearFrame("classic"));

  const apply = () => applyPaletteToRoot({ palettePreset, headingFont: null, bodyFont: null });

  it("holds the closed note's words to 4.5:1 on every ground", () => {
    apply();
    const short: string[] = [];
    for (const [groundName, ground] of Object.entries(GROUNDS)) {
      for (const tone of TONES) {
        const { container, unmount } = render(() => (
          <div class={ground}>
            <Notice size="sm" tone={tone}>
              RSVPs have closed.
            </Notice>
          </div>
        ));
        const ratio = wordsRatio(container.firstElementChild!.firstElementChild!);
        if (ratio < WCAG_TEXT_MIN) short.push(`${tone} on the ${groundName}: ${ratio.toFixed(2)}`);
        unmount();
      }
    }
    expect(short).toEqual([]);
  });

  it("holds the welcome's preview note to 4.5:1 on every tone, in every frame", () => {
    apply();
    const short: string[] = [];
    for (const { id: frame } of FRAMES) {
      wearFrame(frame);
      for (const tone of SECTION_TONES) {
        const { unmount } = render(() => (
          <LoginSection
            apiUrl="https://api.test"
            result={preview}
            onClaimed={() => {}}
            layout={LOGIN_PANELS[frame]}
            themeVars={sectionToneVars(tone)}
          />
        ));
        const ratio = wordsRatio(noticeHolding(/^Preview mode\. Every event is shown/));
        if (ratio < WCAG_TEXT_MIN) short.push(`${frame} on ${tone}: ${ratio.toFixed(2)}`);
        unmount();
      }
    }
    expect(short).toEqual([]);
  });

  it("holds the household's boxes' gold words to 4.5:1 on every tone, in every frame", async () => {
    apply();
    const short: string[] = [];
    for (const { id: frame } of FRAMES) {
      wearFrame(frame);
      for (const tone of SECTION_TONES) {
        const { unmount } = render(() => (
          <LoginSection
            apiUrl="https://api.test"
            result={household}
            onClaimed={() => {}}
            onMemberChange={() => {}}
            onPlusOneChange={() => {}}
            layout={LOGIN_PANELS[frame]}
            themeVars={sectionToneVars(tone)}
          />
        ));
        const where = `${frame} on ${tone}`;
        const box = async (heading: string) =>
          (await screen.findByText(heading, {}, LAZY)).closest("section");
        const rule = { rule: true };
        holdGold(`${where}, plus-one box`, await box("Bringing a guest"), short, rule);
        holdGold(`${where}, email box`, await box("Wedding emails"), short, rule);
        const link = await box("Link your musubi account");
        holdGold(`${where}, account box`, link, short, rule);
        holdGold(`${where}, account initial`, link && within(link).getByText("A"), short);
        unmount();
      }
    }
    expect(short).toEqual([]);
  });

  it("holds the RSVP sheet's preview note to 4.5:1 on the sheet", () => {
    apply();
    render(() => (
      <EventSheet
        panel="rsvp"
        siteUrl="https://invite.test/w"
        event={event}
        members={preview.members}
        apiUrl="https://api.test"
        preview
        onClose={() => {}}
      />
    ));
    const ratio = wordsRatio(noticeHolding(/Nothing you send here is saved/));
    expect(ratio).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
  });

  it("holds the RSVP sheet's chosen answers to 4.5:1 on every tone", () => {
    apply();
    const short: string[] = [];
    for (const tone of SECTION_TONES) {
      const { unmount } = render(() => (
        <EventSheet
          panel="rsvp"
          siteUrl="https://invite.test/w"
          event={event}
          members={[ada, ben]}
          existingRsvps={replies}
          apiUrl="https://api.test"
          themeVars={sectionToneVars(tone)}
          onClose={() => {}}
        />
      ));
      for (const name of ["Attending", "Not attending"]) {
        const [chosen, other, ...more] = screen
          .getAllByRole("button", { name })
          .filter((button) => button.textContent?.trim() === name)
          .toSorted((a, b) => Number(b.ariaPressed === "true") - Number(a.ariaPressed === "true"));
        if (other?.ariaPressed !== "false" || more.length > 0) {
          short.push(`${tone}: not one chosen and one other "${name}"`);
        }
        holdGold(`${tone}, chosen "${name}"`, chosen, short);
        if (other && goldWords(other).length > 0) short.push(`${tone}, other "${name}": gold`);
      }
      unmount();
    }
    expect(short).toEqual([]);
  });

  it("holds an unchosen answer's words to 4.5:1 under the pointer on every tone", async () => {
    apply();
    const short: string[] = [];
    for (const tone of SECTION_TONES) {
      const { unmount } = render(() => (
        <EventSheet
          panel="rsvp"
          siteUrl="https://invite.test/w"
          event={event}
          members={[ada, ben]}
          existingRsvps={replies}
          apiUrl="https://api.test"
          themeVars={sectionToneVars(tone)}
          onClose={() => {}}
        />
      ));
      for (const name of ["Attending", "Not attending"]) {
        const other = screen
          .getAllByRole("button", { name })
          .find((button) => button.textContent?.trim() === name && button.ariaPressed === "false");
        if (!other) {
          short.push(`${tone}: no unchosen "${name}"`);
          continue;
        }
        const rest = getComputedStyle(other).color;
        await userEvent.hover(other);
        await Promise.all(other.getAnimations().map((a) => a.finished));
        if (getComputedStyle(other).color === rest) short.push(`${tone}, "${name}": no hover`);
        const ratio = wordsRatio(other);
        if (ratio < WCAG_TEXT_MIN) short.push(`${tone}, hovered "${name}": ${ratio.toFixed(2)}`);
        await userEvent.unhover(other);
      }
      unmount();
    }
    expect(short).toEqual([]);
  });

  it("holds the gift page's notes and chosen gift to 4.5:1 on every tone", async () => {
    apply();
    const short: string[] = [];
    const rule = { rule: true };
    for (const tone of SECTION_TONES) {
      const themeVars = sectionToneVars(tone);

      const signedIn = await renderGiftPage("signed in", themeVars);
      const page = signedIn.container;
      holdGold(`${tone}, payment note`, page.querySelector("[data-gift-payment]"), short, rule);
      const mine = page.querySelector("[data-gift-mine]");
      holdGold(`${tone}, "You reserved"`, mine, short, rule);
      mine?.scrollIntoView();
      if (!mine || mine.clientWidth === 0 || mine.scrollWidth > mine.clientWidth) {
        short.push(`${tone}, "You reserved": runs out of its box`);
      }
      holdGold(
        `${tone}, chosen amount`,
        page.querySelector("input[name='gift-amount']:checked")?.closest("label"),
        short,
      );
      for (const input of page.querySelectorAll("input[name='gift-amount']:not(:checked)")) {
        const label = input.closest("label");
        if (!label || goldWords(label).length > 0) {
          short.push(`${tone}, other amount "${label?.textContent?.trim()}": gold`);
        }
      }
      holdPlain(
        `${tone}, chosen fund`,
        page.querySelector("input[name='gift-fund']:checked")?.closest("label"),
        short,
      );
      signedIn.unmount();
      cleanup();
      vi.unstubAllGlobals();
      document.cookie = "cire_claimed=; Path=/; Max-Age=0";

      const signedOut = await renderGiftPage("signed out", themeVars);
      holdGold(
        `${tone}, signed-out note`,
        signedOut.container.querySelector("[data-gift-signed-out]"),
        short,
        rule,
      );
      signedOut.unmount();
      cleanup();
      vi.unstubAllGlobals();

      const organiser = await renderGiftPage("preview", themeVars);
      holdGold(
        `${tone}, preview note`,
        organiser.container.querySelector("[data-gift-preview]"),
        short,
        rule,
      );
      organiser.unmount();
      cleanup();
      vi.unstubAllGlobals();
      document.cookie = "cire_claimed=; Path=/; Max-Age=0";
    }
    expect(short).toEqual([]);
  });

  it("holds the closed gift page's link pill to 4.5:1 under the pointer, with no fill, on every tone", async () => {
    apply();
    const short: string[] = [];
    for (const tone of SECTION_TONES) {
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response("{}", { status: 404 }))),
      );
      const view = render(() => (
        <GiftRegistryPage
          apiUrl="https://api.test"
          slug="ada-and-ben"
          inviteHref="/ada-and-ben"
          themeVars={sectionToneVars(tone)}
        />
      ));
      const pill = await screen.findByRole("link", { name: "Back to the invitation" }, LAZY);
      await userEvent.hover(pill);
      await Promise.all(pill.getAnimations().map((a) => a.finished));
      if (fills(pill)) short.push(`${tone}: fills under the pointer`);
      const ratio = wordsRatio(pill);
      if (ratio < WCAG_TEXT_MIN) short.push(`${tone}: ${ratio.toFixed(2)}:1`);
      if (pill.getBoundingClientRect().height < 44) short.push(`${tone}: under 44px`);
      view.unmount();
      cleanup();
      vi.unstubAllGlobals();
    }
    expect(short).toEqual([]);
  });

  it("holds a legal page's placeholder to 4.5:1 on the page", () => {
    apply();
    const css = /<style is:global>([\s\S]*?)<\/style>/.exec(legalLayout)?.[1];
    expect(css).toBeTruthy();
    const style = document.createElement("style");
    style.textContent = css!;
    const legal = document.createElement("main");
    legal.className = "legal";
    const line = legal.appendChild(document.createElement("p"));
    line.append("Write to us at ");
    const placeholder = line.appendChild(document.createElement("span"));
    placeholder.className = "placeholder";
    placeholder.textContent = "{{POSTAL_ADDRESS}}";
    document.head.append(style);
    document.body.append(legal);
    try {
      const short: string[] = [];
      holdGold("placeholder", placeholder, short);
      expect(short).toEqual([]);
    } finally {
      legal.remove();
      style.remove();
    }
  });
});
