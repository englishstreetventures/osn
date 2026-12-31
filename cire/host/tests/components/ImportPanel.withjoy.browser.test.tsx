import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, screen, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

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

import { nextFrame, slowMotion, watchArrival } from "../test-support/bar-frames";
import { setBrowserText } from "../test-support/browser-text";
import { deferred } from "../test-support/deferred";
import { useFallbackFonts } from "../test-support/fonts";
import { accessibilityTree, whenStill } from "../test-support/guests-stack";
import { expectMovement } from "../test-support/movement";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { expectReadable, over } from "../test-support/painted";
import { usePhoneScrollbar } from "../test-support/phone-scrollbar";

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
const placed = (row: number, guest: string, fileWith: string, inCire: string, extra = {}) => ({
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
    placed(31, "Ben Lee", "Carla Silva", "Ana Lee"),
    placed(38, "Dan Fox", "Mia Fox", LONG, { joins: [], inTheWay: ["Eli Roe"] }),
    placed(44, "Ravi Shah", "Asha Shah", "Dev Shah"),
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

const noMainEvent = { ...base, sideEvents: NONE };
const noEvents = {
  ...base,
  eventOptions: [],
  sideEvents: some({ name: "Rehearsal", matched: null, replied: 12, noReply: 74 }),
};
const guestMoves = {
  ...second,
  identity: [{ ...second.identity[0]!, answer: "same" }],
  regrouped: [
    placed(31, "Ben Lee", "Carla Silva", "Ana Lee", { answer: "move" }),
    placed(44, "Ravi Shah", "Asha Shah", "Dev Shah", { answer: "move" }),
  ],
};
const nothingOpen = {
  ...base,
  mainEvent: "Ceremony",
  sideEvents: NONE,
  ignored: [],
  unnamedRows: { rows: [], more: 0 },
  regrouped: second.regrouped,
};
const anyScript = {
  ...second,
  eventOptions: ["Ceremony", "حفل الزفاف", "婚礼", "קבלת פנים 🎉"],
  identity: [
    { ...sameName(4, "مريم الأحمد", ["يوسف الأحمد"], ["سارة"]), was: "منى الأحمد" },
    { ...sameName(9, "王小明", ["李娜"], ["李娜"]), was: "王明" },
    sameName(12, "נועה כהן", ["אורי כהן", "D"], ["يوسف الأحمد"]),
    sameName(17, "J", ["🎉 Zoë"], []),
  ],
  regrouped: [
    placed(31, "李娜", "يوسف الأحمد", "אורי כהן"),
    placed(38, "🎉 Zoë", "J", "王小明", { joins: [], inTheWay: ["مريم الأحمد"] }),
  ],
  added: some("مريم الأحمد", "王小明", "J", "🎉 Zoë"),
  notInvited: some({ guest: "נועה כהן", events: ["حفل الزفاف", "婚礼"] }),
  leaving: some("أ", "王", "🎉"),
  ignored: [{ why: "answers", columns: ["هل تحتاج إلى حافلة؟", "你喜欢什么歌？"], more: 0 }],
};

const firstPlan = {
  familyCreates: rows(41),
  guestCreates: rows(86),
  eventLinkCreates: rows(12),
};
const uninvitedPlan = { ...firstPlan, eventLinkCreates: [] };
const secondPlan = {
  familyCreates: rows(1),
  guestCreates: rows(3),
  guestUpdates: rows(12),
  guestRemoves: rows(2),
  eventLinkCreates: rows(3),
};

const plan = (counts: object) => ({
  eventCreates: [],
  eventUpdates: [],
  eventRemoves: [],
  familyCreates: [],
  familyRemoves: [],
  guestCreates: [],
  guestUpdates: [],
  guestRemoves: [],
  guestMoves: 0,
  eventLinkCreates: [],
  eventLinkRemoves: [],
  warnings: [],
  ...counts,
});

const change = (id: string, extra: object) => ({
  id,
  uploadedAt: isoToEpochMilliseconds("2027-01-08T09:30:00Z"),
  format: "csv",
  status: "applied",
  kind: "import",
  appliedAt: null,
  revertedAt: null,
  revertable: true,
  ...extra,
});
const HISTORY = [
  change("chg_4", { summary: { guestMoves: 1, guestUpdates: 12, guestCreates: 3 } }),
  change("chg_3", { status: "preview", summary: { familyCreates: 1, guestCreates: 2 } }),
  change("chg_2", { status: "reverted", kind: "editor", summary: { familyUpdates: 1 } }),
  change("chg_1", { revertable: false, summary: { guestCreates: 86, familyCreates: 41 } }),
];

let held: Promise<Response> | undefined;

async function openImport(width: number, height: number) {
  useFallbackFonts();
  if (width < 1000) usePhoneScrollbar();
  await page.viewport(width, height);
  renderOrganiserPage({ module: "guests", sub: "edit" });
  fireEvent.click(await screen.findByRole("radio", { name: "Spreadsheet import" }));
  return vi.waitFor(
    () => {
      const found = document.querySelector<HTMLInputElement>('input[type="file"]');
      if (!found) throw new Error("the import has not loaded");
      return found;
    },
    { timeout: 10_000 },
  );
}

async function preview(
  report: object,
  width: number,
  height = 844,
  counts: object = secondPlan,
  extra: object = {},
) {
  routeFetch(authFetch, {});
  const others = authFetch.getMockImplementation()!;
  authFetch.mockImplementation(async (url: unknown, init: unknown) =>
    String(url).endsWith("/changes/preview")
      ? (held ??
        Response.json({
          changeId: "chg_1",
          scope: "guests",
          warnings: [],
          clears: null,
          plan: plan(counts),
          withJoy: report,
          ...extra,
        }))
      : others(url, init),
  );
  const input = await openImport(width, height);
  const chosen = new DataTransfer();
  chosen.items.add(new File(["First Name"], "guests.csv", { type: "text/csv" }));
  input.files = chosen.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  const press = screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement;
  await expect.poll(() => press.disabled).toBe(false);
  press.click();
  await screen.findByRole("heading", { name: /^From WithJoy/ });
  await whenStill();
  await barAtRest();
}

const heading = () => screen.getByRole("heading", { name: /^From WithJoy/ });
const findBar = () => {
  const [action] = screen.queryAllByRole("button", {
    name: /^(Next open question|Update preview|Updating…)$/,
  });
  for (let el: HTMLElement | null | undefined = action; el; el = el.parentElement) {
    if (getComputedStyle(el).position === "fixed") return el;
  }
  return null;
};
const bar = () => {
  const found = findBar();
  if (!found) throw new Error("no bar is fixed to the window's foot");
  return found;
};
const barAtRest = () =>
  Promise.all((findBar()?.getAnimations() ?? []).map((rising) => rising.finished));
const update = () => screen.getByRole("button", { name: "Update preview" });
const apply = () => screen.getByRole("button", { name: "Apply import" });
const diffCounts = () => document.querySelector('[aria-label="Diff counts"]')!;
const history = () => screen.getByText("Change history").closest("summary")!;
const panel = () => {
  let el = history().parentElement!;
  while (!el.contains(document.querySelector('input[type="file"]'))) el = el.parentElement!;
  return el;
};
const at = (el: Element) => el.getBoundingClientRect();
const next = () => screen.getByRole("button", { name: "Next open question" });
const asked = () => [...document.querySelectorAll("[data-question]")];
const inHand = () => asked().findIndex((question) => question.contains(document.activeElement));
const viewBarFoot = () => at(document.querySelector("[data-view-bar]")!).bottom;

async function shoot(name: string) {
  const frame = document.createElement("div");
  frame.style.cssText = "position:fixed;inset:0;pointer-events:none";
  document.body.append(frame);
  for (const theme of ["light", "dark"] as const) {
    document.documentElement.dataset.theme = theme;
    // oxlint-disable-next-line no-await-in-loop -- one page, one theme at a time
    await whenStill();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await page.screenshot({
      path: `${SHOTS}/${name}-${window.innerWidth}-${theme}.png`,
      element: frame,
    });
  }
  frame.remove();
  delete document.documentElement.dataset.theme;
}

const wholePage = () =>
  page.viewport(window.innerWidth, Math.ceil(document.documentElement.scrollHeight));

const answerOf = (group: RegExp, name: RegExp) =>
  within(screen.getAllByRole("radiogroup", { name: group })[0]!).getByRole("radio", { name });

const answer = (group: RegExp, name: RegExp) => answerOf(group, name).click();

async function answerOne() {
  answer(/^This file has Jane Smith/, /^Same guest/);
  await screen.findByRole("button", { name: "Update preview" });
  await whenStill();
  await barAtRest();
}

async function pickEvent(name: string) {
  const picker = screen.getByRole("combobox", { name: /^Which event is everyone/ });
  fireEvent.change(picker, { target: { value: name } });
  flush();
  await whenStill();
  await barAtRest();
}

const tenths = (px: number) => Math.round(px * 10) / 10;

const places = () => ({
  counts: tenths(at(diffCounts()).top + window.scrollY),
  apply: tenths(at(apply()).top + window.scrollY),
  applyLeft: tenths(at(apply()).left),
  history: tenths(at(history()).top + window.scrollY),
  page: document.documentElement.scrollHeight,
  scrolled: tenths(window.scrollY),
});

const readsBefore = (first: Element, then: Element) =>
  at(first).bottom <= at(then).top ||
  (at(first).top < at(then).bottom && at(first).right <= at(then).left);

const inTheWindow = (el: Element) =>
  at(el).top >= viewBarFoot() && at(el).bottom <= window.innerHeight;

async function describedApply() {
  const nodes = (await accessibilityTree()) as {
    ignored: boolean;
    role?: { value: string };
    name?: { value: string };
    description?: { value: string };
  }[];
  const found = nodes.find(
    (node) => node.role?.value === "button" && node.name?.value === "Apply import",
  );
  if (!found) throw new Error("Apply import is not in the accessibility tree");
  return found.description?.value ?? "";
}

async function answerSome() {
  answer(/^This file has Jane Smith/, /^Same guest/);
  answer(/^This file has Jon Okafor/, /^Someone new/);
  screen.getByRole("button", { name: "Same guest for all" }).click();
  answer(/^Ben Lee is with/, /^Move to/);
  await screen.findByRole("button", { name: "Update preview" });
  await whenStill();
  await barAtRest();
}

afterEach(async () => {
  cleanup();
  held = undefined;
  await setBrowserText(16);
  await commands.emulateMedia({ forcedColors: "none", reducedMotion: "no-preference" });
  authFetch.mockReset();
  document.documentElement.removeAttribute("style");
  delete document.documentElement.dataset.theme;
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
      const tabs = document.querySelector("nav[data-tab-bar]");
      expect(tabs === null).toBe(width === 1280);
      const stand = tabs ? at(tabs).top : window.innerHeight;
      expect(Math.abs(at(bar()).bottom - stand)).toBeLessThanOrEqual(1);

      const inReach = (el: Element) => {
        expect(at(el).top).toBeGreaterThanOrEqual(viewBarFoot());
        expect(at(el).bottom).toBeLessThanOrEqual(at(bar()).top);
      };
      expect(asked()).toHaveLength(second.identity.length);
      for (const [place, question] of asked().entries()) {
        // oxlint-disable-next-line no-await-in-loop -- one press at a time
        await userEvent.click(next());
        expect(inHand()).toBe(place);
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

  it.each(["the pointer", "Enter"])(
    "goes from one open question to the next and round, pressed with %s and answering none",
    async (how) => {
      await preview(second, 390);
      const press = async () => {
        if (how === "the pointer") return userEvent.click(next());
        next().focus();
        return userEvent.keyboard("{Enter}");
      };
      const went: number[] = [];
      for (let presses = 0; presses < second.identity.length + 2; presses++) {
        // oxlint-disable-next-line no-await-in-loop -- one press at a time
        await press();
        went.push(inHand());
      }
      expect(went).toEqual([0, 1, 2, 3, 4, 5, 0, 1]);
    },
  );

  it("goes on from the question the couple is at, past the answered ones", async () => {
    await preview(second, 390);
    answer(/^This file has Jon Okafor/, /^Same guest/);
    await userEvent.click(asked()[0]!.querySelector("input")!);
    await userEvent.click(next());
    expect(inHand()).toBe(2);
  });

  it.each([390, 360, 320])("keeps the bar's touch targets apart at %ipx", async (width) => {
    await preview(second, width);
    await answerOne();
    const [first, last] = [next(), screen.getByRole("button", { name: "Update preview" })];
    const target = (el: Element) => Number.parseFloat(getComputedStyle(el, "::after").height);
    expect([target(first), target(last)]).toEqual([44, 44]);
    const middle = (el: Element) => (at(el).top + at(el).bottom) / 2;
    const apart = middle(last) - middle(first);
    const sideBySide = apart === 0 && at(last).left >= at(first).right;
    expect(sideBySide ? 44 : apart).toBeGreaterThanOrEqual(44);
  });

  it("gives the pills that answer a whole group a 44px target, clear of the first question", async () => {
    await preview(second, 390);
    const pills = ["Same guest for all", "Keep all", "Move all"].map((name) =>
      screen.getByRole("button", { name }),
    );
    expect(pills.map((pill) => getComputedStyle(pill, "::after").height)).toEqual([
      "44px",
      "44px",
      "44px",
    ]);
    const under = pills.map(
      (pill) => at(pill).top - at(pill.closest("section")!.querySelector("h5")!).bottom,
    );
    expect(under.filter((gap) => gap >= 0 && gap < 10)).toEqual([]);
  });

  it.each(["light", "dark"] as const)(
    "keeps the bar's words at 4.5:1 over black and over white, %s",
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      await preview(second, 390);
      await answerOne();
      await userEvent.hover(heading());
      await whenStill();
      const words = [within(bar()).getByText(/still open/), next(), update()];
      for (const content of ["rgb(0, 0, 0)", "rgb(255, 255, 255)"]) {
        for (const word of words) {
          const layers: string[] = [];
          for (let node: Element = word; node !== bar().parentElement; node = node.parentElement!) {
            layers.unshift(getComputedStyle(node).backgroundColor);
          }
          const ground = layers.reduce((under, layer) => over(layer, under), content);
          const ratio = contrastRatio(over(getComputedStyle(word).color, ground), ground)!;
          expect(ratio, `"${word.textContent}" over ${content}`).toBeGreaterThanOrEqual(
            WCAG_TEXT_MIN,
          );
        }
      }
    },
  );

  it.each([
    [390, 844],
    [844, 390],
  ])("leaves room to read between the two bars in a %i by %i window", async (width, height) => {
    await preview(second, width, height);
    await answerOne();
    await userEvent.click(next());
    const room = at(bar()).top - viewBarFoot();
    expect(room).toBeGreaterThan(height / 3);
  });

  it("keeps a long question's first line clear of the view bar as Shift+Tab goes back to it", async () => {
    const five = (of: string) => ["Ana", "Ben", "Cat", "Dan", "Eve"].map((n) => `${n} ${of}`);
    const long = (row: number) =>
      sameName(row, "Maximiliana Ro", five("Featherbed"), five("Marchbanks"));
    await preview({ ...second, identity: [long(4), long(5), long(6)] }, 390);
    const groups = asked().map((question) => question.querySelector("[role=radiogroup]")!);
    groups[2]!.querySelector("input")!.focus();
    for (const group of groups.slice(0, 2).toReversed()) {
      // oxlint-disable-next-line no-await-in-loop -- one press of Tab at a time
      while (!group.contains(document.activeElement)) await userEvent.tab({ shift: true });
      expect(at(group.previousElementSibling!).top).toBeGreaterThanOrEqual(viewBarFoot());
    }
  });

  it.each([
    [390, 844, 16],
    [390, 844, 20],
    [390, 844, 24],
    [390, 844, 32],
    [390, 480, 24],
    [320, 844, 16],
    [320, 844, 32],
  ])("fits a %i by %i window at %ipx text, its bar fixed", async (width, height, text) => {
    await setBrowserText(text);
    await preview(second, width, height);
    await answerOne();
    const reach = getComputedStyle(diffCounts()).getPropertyValue("--save-bar-h");
    expect(Number.parseFloat(reach)).toBeCloseTo(at(bar()).height, 0);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(bar().scrollWidth).toBeLessThanOrEqual(bar().clientWidth);
    if (width / text >= 20) return;
    expect(at(bar()).height).toBeLessThanOrEqual(height * 0.4 + 0.5);
    expect(getComputedStyle(bar()).overflowY).toBe("auto");
    expect(readsBefore(update(), next())).toBe(true);
    if (height < 844 || text === 32) await shoot(`under-20rem-${height}-high-${text}`);
  });

  it.each([320, 390, 1280])(
    "moves neither the counts nor Apply as the bar comes and goes, %ipx",
    async (width) => {
      await preview(nothingOpen, width);
      window.scrollTo(0, window.scrollY + at(apply()).bottom - window.innerHeight * 0.75);
      await whenStill();
      expect(findBar()).toBeNull();
      expect([inTheWindow(diffCounts()), inTheWindow(apply())]).toEqual([true, true]);
      await shoot("counts-before-a-pick");
      const before = places();

      await userEvent.click(answerOf(/^Ravi Shah is with/, /^Move to/));
      await screen.findByRole("button", { name: "Update preview" });
      await whenStill();
      expect(places()).toEqual(before);
      await barAtRest();
      expect(places()).toEqual(before);
      expect(screen.queryByRole("button", { name: "Next open question" })).toBeNull();
      await shoot("counts-after-a-pick");

      await userEvent.click(answerOf(/^Ravi Shah is with/, /^Keep with/));
      await expect.poll(() => screen.queryByRole("button", { name: "Update preview" })).toBeNull();
      await whenStill();
      expect(places()).toEqual(before);
    },
  );

  it.each([320, 390, 1280])(
    "moves nothing under the picker as the line beside Apply changes, %ipx",
    async (width) => {
      await preview(noMainEvent, width, 844, uninvitedPlan);
      const before = places();
      expect(await describedApply()).toBe(
        "No main event picked, so new guests aren't invited to one yet.",
      );

      await pickEvent("Ceremony");
      expect(places()).toEqual(before);
      expect(await describedApply()).toBe("Update the preview first.");

      await pickEvent("");
      expect(places()).toEqual(before);
    },
  );

  it.each([320, 360, 390])(
    "moves nothing after the questions as each is answered, %ipx",
    async (width) => {
      await preview(second, width);
      const before = places();
      for (const question of asked()) {
        within(question as HTMLElement)
          .getByRole("radio", { name: "Same guest" })
          .click();
        flush();
        // oxlint-disable-next-line no-await-in-loop -- one answer at a time
        await whenStill();
        expect({ ...places(), scrolled: 0 }).toEqual({ ...before, scrolled: 0 });
      }
      expect(await describedApply()).toBe("Update the preview first.");
    },
  );

  it.each([320, 360, 390])(
    "moves nothing after Apply as the boxes are ticked, %ipx",
    async (width) => {
      await preview(nothingOpen, width, 844, secondPlan, {
        clears: { events: 0, households: 1 },
        emailAttestations: 1,
      });
      const before = places();
      const said = [await describedApply()];
      for (const box of screen.getAllByRole("checkbox")) {
        box.click();
        flush();
        // oxlint-disable-next-line no-await-in-loop -- one box at a time
        await whenStill();
        expect({ ...places(), scrolled: 0 }).toEqual({ ...before, scrolled: 0 });
        // oxlint-disable-next-line no-await-in-loop -- as above
        said.push(await describedApply());
      }
      expect(said).toEqual(["Tick both boxes above first.", "Tick the box above first.", ""]);
    },
  );

  it("keeps room at the page's end for a WithJoy preview alone", async () => {
    await preview(nothingOpen, 390);
    const shell = panel().closest("[class*='has-data-bar-room']")!;
    const room = () => Number.parseFloat(getComputedStyle(shell).paddingBottom);
    expect(room()).toBe(144);
    screen.getByRole("button", { name: "Reset" }).click();
    await expect.poll(room).toBe(0);
  });

  it("leaves Change history clear of a bar the reader's own text spacing makes taller", async () => {
    await preview(second, 320);
    const spacing = document.createElement("style");
    spacing.textContent =
      "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important } p { margin-bottom: 2em !important }";
    document.head.append(spacing);
    onTestFinished(() => spacing.remove());
    await answerOne();
    expect(at(bar()).height).toBeGreaterThan(144);
    window.scrollTo(0, document.documentElement.scrollHeight);
    await whenStill();
    expect(at(history()).bottom).toBeLessThanOrEqual(at(bar()).top);
  });

  it.each([
    [320, 844, 16],
    [320, 844, 20],
    [320, 844, 24],
    [320, 844, 32],
    [390, 844, 16],
    [390, 844, 20],
    [390, 844, 24],
    [390, 844, 32],
    [844, 390, 16],
    [1280, 844, 16],
    [1280, 844, 20],
    [1280, 844, 24],
    [1280, 844, 32],
  ])(
    "leaves Apply and Change history clear of the bar at the page's end, %i by %i at %ipx text",
    async (width, height, text) => {
      await setBrowserText(text);
      await preview(second, width, height);
      await answerOne();
      window.scrollTo(0, document.documentElement.scrollHeight);
      await whenStill();
      expect(at(apply()).bottom).toBeLessThanOrEqual(at(bar()).top);
      expect(at(history()).bottom).toBeLessThanOrEqual(at(bar()).top);
      if (text === 16) await shoot("page-end");
    },
  );

  it.each([390, 1280])(
    "keeps each control Tab reaches after the report above the bar, %ipx",
    async (width) => {
      await preview(second, width, 844, secondPlan, {
        clears: { events: 0, households: 1 },
        emailAttestations: 1,
      });
      await answerOne();
      const targets = [...screen.getAllByRole("checkbox"), history()];
      expect(targets).toHaveLength(3);
      for (const target of targets) {
        target.focus({ preventScroll: true });
        // oxlint-disable-next-line no-await-in-loop -- one press of Tab at a time
        await userEvent.tab({ shift: true });
        window.scrollTo(0, window.scrollY + at(target).bottom - (window.innerHeight - 10));
        // oxlint-disable-next-line no-await-in-loop -- as above
        await whenStill();
        expect(at(target).bottom).toBeGreaterThan(at(bar()).top);
        // oxlint-disable-next-line no-await-in-loop -- as above
        await userEvent.tab();
        // oxlint-disable-next-line no-await-in-loop -- as above
        await whenStill();
        expect(document.activeElement).toBe(target);
        expect(at(target).bottom).toBeLessThanOrEqual(at(bar()).top + 0.5);
      }
    },
  );

  it.each([390, 1280])("lines the bar's ends up with the report's, %ipx", async (width) => {
    await preview(second, width);
    await answerOne();
    const report = at(heading().closest("section")!);
    const column = within(bar()).getByText(/still open/).parentElement!;
    const style = getComputedStyle(column);
    expect(at(column).left + Number.parseFloat(style.paddingLeft)).toBeCloseTo(report.left, 0);
    expect(at(column).right - Number.parseFloat(style.paddingRight)).toBeCloseTo(report.right, 0);
  });

  const BESIDE_THE_SIDEBAR = { covered: [], clearOfIt: true, pastThePage: true, toTheEnd: true };

  const besideTheSidebar = (shown: HTMLElement) => {
    const rail = document.querySelector<HTMLElement>("[data-rail]")!;
    const links = [...rail.querySelectorAll("a, button")].filter((el) => el.checkVisibility());
    if (links.length < 6) throw new Error("the sidebar is not on screen");
    const covered = links.filter((el) => {
      const [x, y] = [at(el).left + at(el).width / 2, at(el).top + at(el).height / 2];
      return shown.contains(document.elementFromPoint(x, y));
    });
    return {
      covered: covered.map((el) => el.textContent),
      clearOfIt: at(shown).left >= at(rail).right,
      pastThePage: at(shown).left <= at(document.querySelector("[data-view-bar]")!).left,
      toTheEnd: Math.abs(at(shown).right - at(document.documentElement).right) < 1,
    };
  };

  it.each([
    [1280, 844],
    [1280, 650],
    [1024, 600],
    [844, 390],
  ])("starts at the sidebar's edge and covers no row of it, %i by %i", async (width, height) => {
    await preview(second, width, height);
    await answerOne();
    expect(bar().querySelector("p")!.textContent).toBe(
      "5 questions are still open. The counts are from before your changes.",
    );
    expect(besideTheSidebar(bar())).toEqual(BESIDE_THE_SIDEBAR);
    await shoot(`beside-the-sidebar-${height}-high`);
  });

  it("follows the sidebar as it folds and opens", async () => {
    const errors: string[] = [];
    const heard = (event: ErrorEvent) => errors.push(event.message);
    window.addEventListener("error", heard);
    onTestFinished(() => window.removeEventListener("error", heard));
    await preview(second, 1280, 650);
    const open = at(bar()).left;
    for (const press of ["Collapse sidebar", "Expand sidebar"]) {
      // oxlint-disable-next-line no-await-in-loop -- one press at a time
      await userEvent.click(screen.getByRole("button", { name: press }));
      // oxlint-disable-next-line no-await-in-loop -- as above
      await whenStill();
      expect(besideTheSidebar(bar())).toEqual(BESIDE_THE_SIDEBAR);
      expect(at(bar()).left < open).toBe(press === "Collapse sidebar");
    }
    expect(at(bar()).left).toBeCloseTo(open, 0);
    expect(errors).toEqual([]);
  });

  it("runs the whole width where there is no sidebar", async () => {
    await preview(second, 390);
    expect([at(bar()).left, at(bar()).right]).toEqual([0, at(document.documentElement).right]);
  });

  it("starts the guests editor's bar at the sidebar's edge too", async () => {
    routeFetch(authFetch, {});
    useFallbackFonts();
    await page.viewport(1280, 650);
    renderOrganiserPage({ module: "guests", sub: "edit" });
    const [add] = await screen.findAllByRole("button", { name: "Add household" });
    add!.click();
    let shown = await screen.findByRole("button", { name: "Discard changes" });
    while (getComputedStyle(shown).position !== "fixed") shown = shown.parentElement!;
    await whenStill();
    expect(besideTheSidebar(shown)).toEqual(BESIDE_THE_SIDEBAR);
  });

  it("rises from the window's foot at the first pick, and goes at once", async () => {
    slowMotion();
    await preview(nothingOpen, 1280, 800);
    const {
      bar: shown,
      height,
      passed,
      drops,
    } = await watchArrival(() => answer(/^Ravi Shah is with/, /^Move to/), bar);
    expect(height).toBeGreaterThan(30);
    expect(drops[0]).toBeGreaterThan(height / 2);
    expect(drops[0]).toBeLessThanOrEqual(height + 0.5);
    expectMovement(height, passed, 0);
    for (let i = 1; i < drops.length; i++) {
      expect(drops[i]).toBeLessThanOrEqual(drops[i - 1]! + 0.5);
    }
    expect(drops.at(-1)).toBeCloseTo(0, 0);

    answer(/^Ravi Shah is with/, /^Keep with/);
    flush();
    expect(shown.isConnected).toBe(false);
    await nextFrame();
    expect(findBar()).toBeNull();
  });

  it("comes to rest under reduced motion on no frame partway", async () => {
    slowMotion();
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await preview(nothingOpen, 1280, 800);
    const { height, drops, ended, span } = await watchArrival(
      () => answer(/^Ravi Shah is with/, /^Move to/),
      bar,
    );
    expect(drops.filter((d) => d > 1 && d < height - 1)).toEqual([]);
    expect(span).toBeLessThan(1);
    const rest = drops.findIndex((d) => Math.abs(d) < 0.5);
    expect(rest).toBeGreaterThanOrEqual(0);
    expect(rest).toBeLessThanOrEqual(ended);
  });

  it.each([390, 1280])(
    "shows the answers held still while an update is out, %ipx",
    async (width) => {
      await preview(second, width);
      await answerOne();
      const land = deferred<Response>();
      held = land.promise;
      screen.getByRole("button", { name: "Update preview" }).click();
      await screen.findByRole("button", { name: "Updating…" });
      const answers = [...document.querySelectorAll<HTMLInputElement>("input[type=radio]")];
      expect(answers.filter((input) => !input.disabled && input.closest("section li"))).toEqual([]);
      await shoot("updating");
      land.resolve(Response.json({ error: "Not today" }, { status: 500 }));
      await screen.findByRole("alert");
    },
  );

  it.each([390, 1280])("keeps its edges in a contrast theme, %ipx", async (width) => {
    await preview(second, width);
    await answerOne();
    await commands.emulateMedia({ forcedColors: "active" });
    heading().focus();
    await whenStill();
    const edge = getComputedStyle(bar());
    expect([edge.borderTopWidth, edge.borderTopStyle]).toEqual(["1px", "solid"]);
    await shoot("contrast-theme");
  });

  it.each([390, 1280])("shows the change history in counts that agree, %ipx", async (width) => {
    routeFetch(authFetch, {});
    const others = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: unknown, init: unknown) =>
      String(url).includes("/changes/list")
        ? Response.json({ imports: HISTORY, nextCursor: null })
        : others(url, init),
    );
    await openImport(width, 844);
    await userEvent.click(screen.getByText("Change history"));
    const row = (await screen.findByText("+3 guests, 12 guests updated, 1 guest moved")).closest(
      "ul",
    )!;
    await whenStill();
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.dataset.theme = theme;
      // oxlint-disable-next-line no-await-in-loop -- one page, one theme at a time
      await whenStill();
      expectReadable(row);
    }
    expect(row.children).toHaveLength(HISTORY.length);
    await wholePage();
    await shoot("change-history");
  });

  const scenes = [
    { name: "first-upload", report: base, counts: firstPlan, act: async () => {} },
    { name: "no-main-event", report: noMainEvent, counts: uninvitedPlan, act: async () => {} },
    { name: "no-events", report: noEvents, counts: uninvitedPlan, act: async () => {} },
    { name: "second-upload", report: second, counts: secondPlan, act: async () => {} },
    { name: "second-upload-answered", report: second, counts: secondPlan, act: answerSome },
    {
      name: "guests-who-move",
      report: guestMoves,
      counts: { ...secondPlan, guestMoves: 2 },
      act: async () => {},
    },
    { name: "many-columns", report: manyColumns, counts: firstPlan, act: async () => {} },
    { name: "any-script", report: anyScript, counts: secondPlan, act: async () => {} },
  ];
  it.each([390, 1280])("in the window, %ipx", async (width) => {
    await preview(second, width);
    await answerOne();
    await userEvent.click(next());
    expect(inHand()).toBe(1);
    await shoot("in-the-window");
  });

  describe.each(scenes)("$name", ({ name, report, counts, act }) => {
    it.each([390, 1280])("keeps every word on the page at %ipx", async (width) => {
      await preview(report, width, 844, counts);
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
      await wholePage();
      await shoot(name);
    });
  });
});
