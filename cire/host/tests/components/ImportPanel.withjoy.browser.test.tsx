import { cleanup, fireEvent, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => "t", error: () => "t", info: () => "t", remove: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));
vi.mock("../../src/lib/osn", () => ({
  CIRE_API_URL: "https://api.test",
  CIRE_WEB_URL: "https://guests.test",
  CIRE_MARKETING_URL: "https://cire.test",
}));
vi.mock("@cire/invite-designs", () => ({
  DESIGNS: [{ id: "classic", name: "Classic", tier: "free" }],
  DEFAULT_DESIGN_ID: "classic",
}));

import { useFallbackFonts } from "../test-support/fonts";
import { whenStill } from "../test-support/guests-stack";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";

const SHOTS = "../../../../e2e-artifacts/cire-host/withjoy-preview";
const LONG = "Wolfeschlegelsteinhausen".repeat(3).slice(0, 64);
const NONE = { items: [], more: 0 };
const some = <T,>(...items: T[]) => ({ items, more: 0 });
const rows = (n: number) => Array.from({ length: n }, () => ({}));

const base = {
  kind: "export",
  households: 41,
  guests: 86,
  mainEvent: null as string | null,
  eventOptions: ["Ceremony", "Reception", "Rehearsal"],
  sideEvents: {
    items: [
      { name: "Rehearsal", matched: "Rehearsal", replied: 12, noReply: 74 },
      { name: "Sunday Brunch", matched: null, replied: 30, noReply: 56 },
    ],
    more: 0,
  },
  ignored: [
    { why: "titles", columns: ["Title (Optional)", "Suffix (Optional)"], more: 0 },
    {
      why: "contact",
      columns: ["Email", "Phone Number", "Address Line 1", "City", "Postal Code", "Country"],
      more: 0,
    },
    { why: "tags", columns: ["Tags"], more: 0 },
    { why: "replies", columns: ["RSVP", "RSVP / Rehearsal", "RSVP / Sunday Brunch"], more: 0 },
  ],
  unnamedRows: { rows: [14, 30], more: 0 },
  identity: [] as object[],
  regrouped: [] as object[],
  added: NONE as object,
  notInvited: NONE as object,
  leaving: NONE as object,
  apart: NONE as object,
  plusOnes: NONE as object,
  emptied: NONE as object,
};

const sameName = (row: number, now: string, fileWith: string[], inCire: string[]) => ({
  row,
  about: `gst_${row} hh_${row}`,
  now,
  was: now,
  fileWith,
  with: inCire,
  answer: null as string | null,
});
const place = (row: number, guest: string, fileWith: string, inCire: string, extra = {}) => ({
  row,
  about: `gst_${row} hh_${row}`,
  guest,
  with: [inCire],
  fileWith: [fileWith],
  joins: [fileWith],
  inTheWay: [] as string[],
  answer: "keep",
  ...extra,
});

const second = {
  ...base,
  mainEvent: "Ceremony",
  guests: 91,
  households: 43,
  identity: [
    { ...sameName(4, "Jane Smith", ["Mary Smith"], ["Mary Smith"]), was: "John Smith" },
    { ...sameName(9, "Jon Okafor", [LONG], ["Ada Okafor"]), was: "John Okafor" },
    sameName(12, "John Smith", ["Mary Smith"], ["Jane Smith"]),
    sameName(17, "Omar Diaz", ["Lena Diaz", "Iris Diaz", "Paz Diaz"], []),
    sameName(21, LONG, [], ["Kai Roe"]),
    sameName(26, "Noa Lim", ["Eli Lim"], ["Zoe Lim"]),
  ],
  regrouped: [
    place(31, "Ben Lee", "Carla Silva", "Ana Lee"),
    place(38, "Dan Fox", "Mia Fox", LONG, { joins: [], inTheWay: ["Eli Roe"] }),
    place(44, "Ravi Shah", "Asha Shah", "Dev Shah"),
  ],
  added: some("Cara Roe", "Tom Hale", "Uma Hale"),
  notInvited: some(
    { guest: "Ana Lee", events: ["Ceremony"] },
    { guest: "Dev Shah", events: ["Ceremony", "Rehearsal"] },
  ),
  leaving: some("Gus Hart", "Ivy Hart"),
  apart: some("Uma Hale"),
  plusOnes: some("Pia Stone"),
  emptied: some("Okafor"),
};

const manyColumns = {
  ...base,
  ignored: [
    ...base.ignored,
    {
      why: "answers",
      columns: [
        "Will you need the bus from town?",
        "Which song gets you dancing?",
        "Do you have any allergies we should tell the kitchen about befor",
        LONG,
        ...Array.from({ length: 16 }, (_, i) => `Question ${i + 5} of our own`),
      ],
      more: 23,
    },
  ],
};

const plan = (over: object = {}) => ({
  eventCreates: [],
  eventUpdates: [],
  eventRemoves: [],
  familyCreates: rows(4),
  familyRemoves: [],
  guestCreates: rows(3),
  guestUpdates: rows(12),
  guestRemoves: rows(2),
  eventLinkCreates: rows(3),
  eventLinkRemoves: [],
  warnings: [],
  ...over,
});

async function preview(report: object, width: number, height = 844) {
  useFallbackFonts();
  await page.viewport(width, height);
  routeFetch(authFetch, {});
  const others = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (url: unknown, init: unknown) =>
    String(url).endsWith("/changes/preview")
      ? Response.json({
          changeId: "chg_1",
          scope: "guests",
          warnings: [],
          clears: null,
          plan: plan(),
          withJoy: report,
        })
      : others(url, init),
  );
  renderOrganiserPage({ module: "guests", sub: "edit" });
  fireEvent.click(await screen.findByRole("radio", { name: "Spreadsheet import" }));
  const input = await vi.waitFor(() => {
    const found = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!found) throw new Error("the import has not loaded");
    return found;
  });
  const chosen = new DataTransfer();
  chosen.items.add(new File(["First Name"], "guests.csv", { type: "text/csv" }));
  input.files = chosen.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  const press = screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement;
  await expect.poll(() => press.disabled).toBe(false);
  press.click();
  await screen.findByRole("heading", { name: /^From WithJoy/ });
  await whenStill();
}

const heading = () => screen.getByRole("heading", { name: /^From WithJoy/ });
const bar = () => heading().closest("section")!.lastElementChild!;
const at = (el: Element) => el.getBoundingClientRect();

async function shoot(name: string) {
  for (const theme of ["light", "dark"] as const) {
    document.documentElement.dataset.theme = theme;
    // oxlint-disable-next-line no-await-in-loop -- one page, one theme at a time
    await whenStill();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.screenshot({ path: `${SHOTS}/${name}-${window.innerWidth}-${theme}.png` });
  }
  delete document.documentElement.dataset.theme;
}

async function answerSome() {
  const answer = (group: RegExp, name: RegExp) =>
    within(screen.getAllByRole("radiogroup", { name: group })[0]!)
      .getByRole("radio", { name })
      .click();
  answer(/^This file has Jane Smith/, /^Same guest/);
  answer(/^This file has Jon Okafor/, /^Someone new/);
  screen.getByRole("button", { name: "All the same guests" }).click();
  answer(/^Ben Lee is with/, /^Move to/);
  await screen.findByRole("button", { name: "Update preview" });
  await screen.findByText(/^The counts below are from before your changes/);
  await whenStill();
}

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  document.documentElement.removeAttribute("style");
});

describe("a WithJoy file's preview, laid out", () => {
  it("names a question by its words alone", async () => {
    await preview(second, 390);
    await expect
      .element(
        page.getByRole("radiogroup", {
          name: "This file has Jane Smith where Cire has John Smith. Same guest, or someone new?",
          exact: true,
        }),
      )
      .toBeInTheDocument();
  });

  it.each([390, 1280])(
    "keeps the open count at the foot of a %ipx window, and each question in reach clear of it",
    async (width) => {
      await preview(second, width);
      heading().focus();
      heading().scrollIntoView({ block: "start" });
      await whenStill();
      const foot = () => Number.parseFloat(getComputedStyle(bar()).bottom);
      expect(at(bar()).bottom).toBeCloseTo(window.innerHeight - foot(), 0);

      const inReach = (el: Element) => {
        const chrome = document.querySelector("[data-view-bar]")!;
        expect(at(el).top).toBeGreaterThanOrEqual(at(chrome).bottom);
        expect(at(el).bottom).toBeLessThanOrEqual(at(bar()).top);
      };
      const asked = [...document.querySelectorAll("[data-question]")];
      expect(asked).toHaveLength(second.identity.length);
      for (const question of asked) {
        screen.getByRole("button", { name: "Next open question" }).click();
        expect(question.contains(document.activeElement)).toBe(true);
        inReach(question);
      }

      const groups = within(heading().closest("section")!).getAllByRole("radiogroup");
      groups[0]!.querySelector("input")!.focus();
      for (const group of groups.slice(1)) {
        // oxlint-disable-next-line no-await-in-loop -- one press of Tab at a time
        while (!group.contains(document.activeElement)) await userEvent.tab();
        inReach(document.activeElement!);
      }
      for (const group of groups.slice(0, -1).toReversed()) {
        // oxlint-disable-next-line no-await-in-loop -- as above
        while (!group.contains(document.activeElement)) await userEvent.tab({ shift: true });
        inReach(group.previousElementSibling!);
      }
    },
  );

  const scenes = [
    { name: "first-upload", report: base, act: async () => {} },
    { name: "second-upload", report: second, act: async () => {} },
    { name: "second-upload-answered", report: second, act: answerSome },
    { name: "many-columns", report: manyColumns, act: async () => {} },
  ];
  describe.each(scenes)("$name", ({ name, report, act }) => {
    it.each([390, 1280])("keeps every word on the page at %ipx", async (width) => {
      await preview(report, width);
      await act();
      const section = heading().closest("section")!;
      const box = at(section.parentElement!);
      const drawn = [...section.querySelectorAll("p, li, label, code, button, select")].filter(
        (el) => at(el).width > 1,
      );
      expect(drawn.length).toBeGreaterThan(0);
      const outside = drawn.filter(
        (el) => at(el).left < box.left - 0.5 || at(el).right > box.right + 0.5,
      );
      expect(outside.map((el) => el.textContent)).toEqual([]);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      await page.viewport(width, Math.ceil(document.documentElement.scrollHeight));
      await shoot(name);
    });
  });
});
