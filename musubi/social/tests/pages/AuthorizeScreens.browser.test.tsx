import { AuthorizeError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { createMemoryHistory, MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";

/**
 * `/authorize` as one layout, screen by screen, in a real browser: each
 * screen that decides draws its one notice slot directly above its actions,
 * holds one Cancel (on the way to another account, Back in its place), and
 * leads with the app's name as an `h1` larger than every other heading (the
 * owner's D2). Each screen's notice is raised the way the page raises it: a
 * decision or a Cancel that fails, drawn in the danger ink, or one that asks for a fresh
 * sign-in, drawn in the info tone's secondary ink; on the way to another
 * account the slot carries the guidance, in the info tone. Then the spacing
 * DESIGN.md §Layout and §Choices fix, read off the rendered page at 390 and
 * 1440px. Shots at 390 and 1440px, light and dark, go to `__screenshots__/`
 * beside this file.
 */

const api = vi.hoisted(() => ({
  context: null as unknown,
  /** When set, the context read fails with it instead. */
  contextError: null as unknown,
  submitDecision: (() => Promise.resolve({ redirectTo: "" })) as (body: unknown) => Promise<{
    redirectTo: string;
  }>,
  decline: (() => new Promise(() => {})) as (id: string) => Promise<{ redirectTo: string }>,
}));

vi.mock("../../src/lib/authorize", () => ({
  authorizeClient: {
    getContext: () =>
      api.contextError ? Promise.reject(api.contextError) : Promise.resolve(api.context),
    submitDecision: (body: unknown) => api.submitDecision(body),
    decline: (id: string) => api.decline(id),
  },
}));
vi.mock("../../src/lib/auth", () => ({
  osnAuth: {},
  PRODUCT_NAME: "Musubi",
  TURNSTILE_SITEKEY: undefined,
}));
// The panel's provider bootstraps a session over the network; the page's own
// context below stands in for it.
vi.mock("@osn/client/solid", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@osn/client/solid")>()),
  AuthProvider: (props: { children: unknown }) => props.children,
}));
vi.mock("../../src/lib/authClients", () => ({
  // Sign-in starts the autofill ceremony on mount; it waits here for ever.
  loginClient: { passkeyBegin: () => new Promise(() => {}) },
  recoveryClient: {},
  registrationClient: { checkHandle: () => Promise.resolve({ available: true }) },
}));
vi.mock("../../src/lib/webauthn-registration-deferred", () => ({
  runPasskeyRegistrationDeferred: () => {},
}));

import { AuthorizePage } from "../../src/pages/AuthorizePage";

const SHOTS = "__screenshots__/AuthorizeScreens.browser.test.tsx";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const ada = {
  id: "usr_ada",
  handle: "ada",
  email: "ada@example.com",
  displayName: "Ada Lovelace",
  avatarUrl: null,
};
const work = { ...ada, id: "usr_ada_work", handle: "ada_work", displayName: null };

function context(overrides: Record<string, unknown> = {}) {
  return {
    client: { clientId: "cli_abc", name: "Cire", logoUrl: null, firstParty: false },
    scopes: ["openid", "profile", "email"],
    signedIn: true,
    pendingDeletion: false,
    profiles: [ada],
    linkedProfileId: null,
    ...overrides,
  };
}

function authValue() {
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  return {
    session: resource(null),
    profiles: resource([]),
    activeProfileId: () => null,
    adoptSession: () => Promise.resolve(),
  };
}

function renderAt(search: string) {
  const history = createMemoryHistory();
  history.set({ value: `/authorize?request=oar_0123456789ab${search}` });
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext.Provider value={authValue() as any}>
      <MemoryRouter history={history}>
        <Route path="/authorize" component={AuthorizePage} />
      </MemoryRouter>
    </AuthContext.Provider>
  ));
}

/** A decision or a decline that fails without ending the request: the copy map's sentence. */
const failing = () => Promise.reject(new AuthorizeError("rate_limited", 429, "Too many attempts."));

async function settled() {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await document.fonts.ready;
  await Promise.all(
    document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
      .map((animation) => animation.finished.catch(() => undefined)),
  );
}

const px = (element: Element) => parseFloat(getComputedStyle(element).fontSize);

/** The colour `value` resolves to, read off a probe in the page. */
function resolved(value: string): string {
  const probe = document.createElement("span");
  probe.style.color = value;
  document.body.append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}

/** The ink each notice tone draws its words in. */
const INK = {
  danger: "var(--color-ui-danger)",
  info: "var(--color-ui-ink-secondary)",
} as const;

type Screen = {
  name: string;
  search: string;
  context: Record<string, unknown>;
  /** Raises the screen's notice the way the page does. */
  raise: () => Promise<void>;
  /** On screen once the notice is up. */
  ready: () => HTMLElement;
  cancels: number;
  /** The notice's tone: a failure is `danger`, a request to sign in again `info`. */
  tone: keyof typeof INK;
  /** What follows the notice: the last of the actions, or the panel's heading. */
  after: (next: HTMLElement) => string | null | undefined;
  expectedAfter: string;
  /** The notice's words, where the screen's own guidance is what it says. */
  text?: string;
};

const lastButton = (next: HTMLElement) => [...next.querySelectorAll("button")].at(-1)?.textContent;

const SCREENS: Screen[] = [
  {
    name: "account",
    search: "&reason=select_account",
    context: { profiles: [ada, work], linkedProfileId: "usr_ada" },
    raise: async () => {
      api.decline = failing;
      await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    },
    ready: () => screen.getByRole("heading", { name: "Signed in as" }),
    cancels: 1,
    tone: "danger",
    after: lastButton,
    expectedAfter: "Cancel",
  },
  {
    name: "picker",
    search: "",
    context: { profiles: [ada, work] },
    raise: async () => {
      api.decline = failing;
      await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    },
    ready: () => screen.getByRole("heading", { name: "Choose a profile" }),
    cancels: 1,
    tone: "danger",
    after: lastButton,
    expectedAfter: "Cancel",
  },
  {
    name: "consent",
    search: "",
    context: {},
    raise: async () => {
      api.submitDecision = failing;
      await userEvent.click(await screen.findByRole("button", { name: "Allow" }));
    },
    ready: () => screen.getByRole("button", { name: "Allow" }),
    cancels: 1,
    tone: "danger",
    after: lastButton,
    expectedAfter: "Cancel",
  },
  {
    name: "sign-in",
    search: "",
    context: {},
    // A decision that asks for a fresh sign-in brings the sign-in screen up
    // with "Please sign in again to continue."
    raise: async () => {
      api.submitDecision = () =>
        Promise.reject(new AuthorizeError("login_required", 400, "Re-authentication required"));
      await userEvent.click(await screen.findByRole("button", { name: "Allow" }));
    },
    ready: () => screen.getByRole("heading", { name: "Sign in to Musubi" }),
    cancels: 1,
    tone: "info",
    after: (next) => next.querySelector("h2")?.textContent,
    expectedAfter: "Sign in to Musubi",
  },
  {
    name: "another-account",
    search: "&reason=select_account",
    context: { linkedProfileId: "usr_ada" },
    // "Use another account" brings the sign-in screen up with its guidance.
    raise: async () => {
      await userEvent.click(await screen.findByRole("button", { name: "Use another account" }));
    },
    ready: () => screen.getByRole("heading", { name: "Sign in to Musubi" }),
    cancels: 0,
    tone: "info",
    after: (next) => next.querySelector("h2")?.textContent,
    expectedAfter: "Sign in to Musubi",
    text: "Sign in with the account you want to use.",
  },
];

beforeEach(async () => {
  await page.viewport(DESKTOP.width, DESKTOP.height);
  document.documentElement.classList.remove("dark");
  api.decline = () => new Promise(() => {});
  api.contextError = null;
});

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

describe.each(SCREENS)("/authorize's $name screen", (where) => {
  it("draws its notice in its tone above its actions, one Cancel, and the app's name as the largest heading", async () => {
    api.context = context(where.context);
    renderAt(where.search);
    await where.raise();
    await waitFor(() => expect(where.ready()).toBeTruthy());
    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toContain(where.text ?? "");
    // One notice slot: the guidance is in it, and nowhere else on screen.
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    // The slot sits directly above the screen's actions: on the sign-in
    // screen, the panel; elsewhere, the column of buttons, Cancel last.
    const after = notice.nextElementSibling as HTMLElement;
    expect(after).not.toBeNull();
    expect(where.after(after)).toBe(where.expectedAfter);
    expect(screen.queryAllByRole("button", { name: "Cancel" })).toHaveLength(where.cancels);

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Cire");
    // The consent screen has no heading but the app's name.
    const others = screen.getAllByRole("heading").filter((heading) => heading !== h1);
    for (const heading of others) expect(px(h1)).toBeGreaterThan(px(heading));

    for (const viewport of [PHONE, DESKTOP]) {
      for (const theme of ["light", "dark"] as const) {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.classList.toggle("dark", theme === "dark");
        await settled();
        expect(document.documentElement.scrollWidth).toBe(viewport.width);
        // The two inks differ in each theme, so the tone is what decides.
        expect(resolved(INK.danger)).not.toBe(resolved(INK.info));
        expect(getComputedStyle(notice).color).toBe(resolved(INK[where.tone]));
        await page.screenshot({ path: `${SHOTS}/${where.name}-${viewport.width}-${theme}.png` });
      }
    }
  });
});

/** The page column's width inside its side padding. */
function columnWidth(): number {
  const main = document.querySelector("main")!;
  const style = getComputedStyle(main);
  return main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
}

/** The column of buttons that ends with Cancel. */
const actionButtons = () =>
  [
    ...screen.getAllByRole("button", { name: "Cancel" }).at(-1)!.parentElement!.children,
  ] as HTMLElement[];

const box = (element: Element) => element.getBoundingClientRect();

type Spaced = {
  name: string;
  search: string;
  context: Record<string, unknown>;
  /** The decision that fails, so the screen's slot fills. */
  raise: string;
  /** How many `ProfileChoice` rows it draws. */
  rows: number;
};

const SPACED: Spaced[] = [
  {
    name: "account",
    search: "&reason=select_account",
    context: { profiles: [ada, work], linkedProfileId: "usr_ada" },
    raise: "Cancel",
    rows: 2,
  },
  { name: "picker", search: "", context: { profiles: [ada, work] }, raise: "Cancel", rows: 2 },
  { name: "consent", search: "", context: {}, raise: "Allow", rows: 0 },
];

// DESIGN.md §Layout: the actions are one column as wide as the page's, 24px
// under what they act on and 8px apart, 44px tall below 768px and 40px from
// it, with the notice slot 16px above them. §Choices: a profile's row is
// padded 12px by 10px, 8px from the next, and 58px tall: the 36px avatar (or
// the name over the handle, 20px and 16px), the padding and the hairline.
describe.each(SPACED)("/authorize's $name screen, measured", (where) => {
  it.each([PHONE, DESKTOP])("holds DESIGN.md's spacing at $width px", async (viewport) => {
    await page.viewport(viewport.width, viewport.height);
    api.context = context(where.context);
    api.submitDecision = failing;
    api.decline = failing;
    renderAt(where.search);
    await screen.findByRole("button", { name: "Cancel" });
    await settled();

    const buttons = actionButtons();
    const actions = buttons[0]!.parentElement!.parentElement!;
    expect(box(actions).top - box(actions.previousElementSibling!).bottom).toBe(24);
    expect(box(buttons[0]!).top).toBe(box(actions).top);
    /** The space between each element and the one before it. */
    const gaps = (elements: HTMLElement[]) =>
      elements.slice(1).map((element, i) => box(element).top - box(elements[i]!).bottom);
    expect(buttons.length).toBeGreaterThan(1);
    expect(buttons.map((button) => box(button).width)).toEqual(buttons.map(() => columnWidth()));
    expect(buttons.map((button) => box(button).height)).toEqual(
      buttons.map(() => (viewport.width < 768 ? 44 : 40)),
    );
    expect(gaps(buttons)).toEqual(gaps(buttons).map(() => 8));

    const rows = [...document.querySelectorAll<HTMLElement>("[data-profile-choice]")];
    expect(rows).toHaveLength(where.rows);
    expect(
      rows.map((row) => {
        const style = getComputedStyle(row);
        return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft];
      }),
    ).toEqual(rows.map(() => ["10px", "12px", "10px", "12px"]));
    expect(rows.map((row) => box(row).height)).toEqual(rows.map(() => 58));
    expect(gaps(rows)).toEqual(gaps(rows).map(() => 8));

    await userEvent.click(screen.getByRole("button", { name: where.raise }));
    const notice = await screen.findByRole("alert");
    await settled();
    expect(box(actionButtons()[0]!).top - box(notice).bottom).toBe(16);
  });
});

describe("/authorize's sign-in screen, measured", () => {
  it.each([PHONE, DESKTOP])(
    "holds its notice 16px above the panel at $width px",
    async (viewport) => {
      await page.viewport(viewport.width, viewport.height);
      api.context = context({ linkedProfileId: "usr_ada" });
      renderAt("&reason=select_account");
      await userEvent.click(await screen.findByRole("button", { name: "Use another account" }));
      const notice = await screen.findByRole("alert");
      await settled();
      expect(box(notice.nextElementSibling!).top - box(notice).bottom).toBe(16);
    },
  );
});

// DESIGN.md §Busy buttons: while Cancel's decline is out it reads
// "Cancelling…" and stays focusable, and every other way on (Allow, Continue,
// a profile, another account) waits with it, so nothing answers the request a
// second time.
describe.each([
  { name: "account", search: "&reason=select_account", context: SPACED[0]!.context },
  { name: "picker", search: "", context: SPACED[1]!.context },
  { name: "consent", search: "", context: {} },
])("/authorize's $name screen while Cancel waits", (where) => {
  it("holds Cancel busy and every other action disabled", async () => {
    api.context = context(where.context);
    renderAt(where.search);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    const cancelling = await screen.findByRole("button", { name: "Cancelling…" });
    expect(cancelling.getAttribute("aria-busy")).toBe("true");
    expect((cancelling as HTMLButtonElement).disabled).toBe(false);
    const others = screen.getAllByRole("button").filter((button) => button !== cancelling);
    expect(others.length).toBeGreaterThan(0);
    expect(others.filter((button) => !(button as HTMLButtonElement).disabled)).toEqual([]);
    const radios = screen.queryAllByRole("radio") as HTMLInputElement[];
    expect(radios.filter((radio) => !radio.disabled)).toEqual([]);
  });
});

// DESIGN.md §Layout: the sign-in screen's Cancel sits 24px under the panel,
// as wide as the column and 44px tall below 768px, 40px from it. §Empty
// states: the ended card's line sits 8px under its heading and "Go to Musubi"
// 24px under the line, as wide as the card's inside, at the same heights.
// Every screen ends with the legal foot, 40px under the screen and centred
// with it, its links 40px tall below 768px and 32px from it.
describe("/authorize's sign-in screen and ended card, measured", () => {
  const touch = (viewport: { width: number }) => (viewport.width < 768 ? 44 : 40);

  /** The foot sits 40px under the screen's last block, centred, its links one height. */
  function expectFoot(viewport: { width: number }) {
    const main = document.querySelector("main")!;
    const foot = main.querySelector(":scope > footer")!;
    expect(box(foot).top - box(foot.previousElementSibling!).bottom).toBe(40);
    const middle = (rect: DOMRect) => rect.left + rect.width / 2;
    expect(middle(box(foot))).toBe(middle(box(main)));
    const links = [...foot.querySelectorAll("a")];
    expect(links.map((link) => link.textContent)).toEqual(["Terms", "Privacy"]);
    expect(links.map((link) => box(link).height)).toEqual(
      links.map(() => (viewport.width < 768 ? 40 : 32)),
    );
  }

  it.each([PHONE, DESKTOP])("holds the sign-in screen's Cancel at $width px", async (viewport) => {
    await page.viewport(viewport.width, viewport.height);
    api.context = context({ signedIn: false, profiles: [] });
    renderAt("");
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await screen.findByRole("heading", { name: "Sign in to Musubi" });
    await settled();

    const wrapper = cancel.parentElement!;
    expect(box(wrapper).top - box(wrapper.previousElementSibling!).bottom).toBe(24);
    expect(box(cancel).width).toBe(columnWidth());
    expect(box(cancel).height).toBe(touch(viewport));
    expectFoot(viewport);
  });

  it.each([PHONE, DESKTOP])("holds the ended card at $width px", async (viewport) => {
    await page.viewport(viewport.width, viewport.height);
    api.contextError = new AuthorizeError("invalid_request", 404, "Unknown or expired request");
    renderAt("");
    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "This request has already been used or has expired.",
    });
    await settled();

    const line = heading.nextElementSibling!;
    const toMusubi = screen.getByRole("link", { name: "Go to Musubi" });
    const card = toMusubi.parentElement!;
    const style = getComputedStyle(card);
    const inside =
      card.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    expect(box(line).top - box(heading).bottom).toBe(8);
    expect(box(toMusubi).top - box(line).bottom).toBe(24);
    expect(box(toMusubi).width).toBe(inside);
    expect(box(toMusubi).height).toBe(touch(viewport));
    expectFoot(viewport);
  });
});
