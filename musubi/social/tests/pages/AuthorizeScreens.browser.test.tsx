import { AuthorizeError } from "@osn/client";
import { AuthContext } from "@osn/client/solid";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import "../../src/App.css";

const api = vi.hoisted(() => ({
  context: null as unknown,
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
vi.mock("@osn/client/solid", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@osn/client/solid")>()),
  AuthProvider: (props: { children: unknown }) => props.children,
}));
vi.mock("../../src/lib/authClients", () => ({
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
const studio = { ...ada, id: "usr_ada_studio", handle: "ada_studio", displayName: "Ada Studio" };

function context(
  overrides: Record<string, unknown> & {
    profiles?: readonly { id: string }[];
    linkedProfileIds?: string[];
  } = {},
) {
  const listed = overrides.profiles ?? [ada];
  const on = overrides.linkedProfileIds ?? [];
  return {
    client: { clientId: "cli_abc", name: "Cire", logoUrl: null, firstParty: false },
    scopes: ["openid", "profile", "email"],
    signedIn: true,
    pendingDeletion: false,
    profiles: [ada],
    linkedProfileIds: [],
    mainProfileId: listed[0]?.id ?? null,
    chooseProfile: listed.length > 1 && on.length !== 1,
    readyProfileIds: on,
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
    sessionError: () => undefined,
    session: resource(null),
    profiles: resource([]),
    activeProfileId: () => null,
    adoptSession: () => Promise.resolve(),
  };
}

function openAt(search: string) {
  renderAt(
    `/authorize?request=oar_0123456789ab${search}`,
    [{ path: "/authorize", component: AuthorizePage }],
    {
      wrapper: (props) => (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
        <AuthContext value={authValue() as any}>{props.children}</AuthContext>
      ),
    },
  );
}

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

function resolved(value: string): string {
  const probe = document.createElement("span");
  probe.style.color = value;
  document.body.append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}

const INK = {
  danger: "var(--color-ui-danger)",
  info: "var(--color-ui-ink-secondary)",
} as const;

type Screen = {
  name: string;
  search: string;
  context: Record<string, unknown>;
  raise: () => Promise<void>;
  ready: () => HTMLElement;
  cancels: number;
  tone: keyof typeof INK;
  after: (next: HTMLElement) => string | null | undefined;
  expectedAfter: string;
  text?: string;
};

const lastButton = (next: HTMLElement) => [...next.querySelectorAll("button")].at(-1)?.textContent;

const SCREENS: Screen[] = [
  {
    name: "account",
    search: "&reason=select_account",
    context: { linkedProfileIds: ["usr_ada"] },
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
    name: "chooser",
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
    context: { linkedProfileIds: ["usr_ada"] },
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
    openAt(where.search);
    await where.raise();
    await waitFor(() => expect(where.ready()).toBeTruthy());
    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toContain(where.text ?? "");
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    const after = notice.nextElementSibling as HTMLElement;
    expect(after).not.toBeNull();
    expect(where.after(after)).toBe(where.expectedAfter);
    expect(screen.queryAllByRole("button", { name: "Cancel" })).toHaveLength(where.cancels);

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Cire");
    const others = screen.getAllByRole("heading").filter((heading) => heading !== h1);
    for (const heading of others) expect(px(h1)).toBeGreaterThan(px(heading));

    for (const viewport of [PHONE, DESKTOP]) {
      for (const theme of ["light", "dark"] as const) {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.classList.toggle("dark", theme === "dark");
        await settled();
        expect(document.documentElement.scrollWidth).toBe(viewport.width);
        expect(resolved(INK.danger)).not.toBe(resolved(INK.info));
        expect(getComputedStyle(notice).color).toBe(resolved(INK[where.tone]));
        await page.screenshot({ path: `${SHOTS}/${where.name}-${viewport.width}-${theme}.png` });
      }
    }
  });
});

function columnWidth(): number {
  const main = document.querySelector("main")!;
  const style = getComputedStyle(main);
  return main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
}

const actionButtons = () =>
  [
    ...screen.getAllByRole("button", { name: "Cancel" }).at(-1)!.parentElement!.children,
  ] as HTMLElement[];

const box = (element: Element) => element.getBoundingClientRect();

type Spaced = {
  name: string;
  search: string;
  context: Record<string, unknown>;
  raise: string;
  rows: number;
};

const SPACED: Spaced[] = [
  {
    name: "account",
    search: "&reason=select_account",
    context: { linkedProfileIds: ["usr_ada"] },
    raise: "Cancel",
    rows: 0,
  },
  { name: "chooser", search: "", context: { profiles: [ada, work] }, raise: "Cancel", rows: 2 },
  { name: "consent", search: "", context: {}, raise: "Allow", rows: 0 },
];

describe.each(SPACED)("/authorize's $name screen, measured", (where) => {
  it.each([PHONE, DESKTOP])("holds DESIGN.md's spacing at $width px", async (viewport) => {
    await page.viewport(viewport.width, viewport.height);
    api.context = context(where.context);
    api.submitDecision = failing;
    api.decline = failing;
    openAt(where.search);
    await screen.findByRole("button", { name: "Cancel" });
    await settled();

    const buttons = actionButtons();
    const actions = buttons[0]!.parentElement!.parentElement!;
    expect(box(actions).top - box(actions.previousElementSibling!).bottom).toBe(24);
    expect(box(buttons[0]!).top).toBe(box(actions).top);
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

describe("/authorize's chooser for an app two of three profiles have on", () => {
  const chosen = () => screen.getAllByRole<HTMLInputElement>("radio");
  const rows = () => [...document.querySelectorAll<HTMLElement>("[data-profile-choice]")];

  it.each([
    [PHONE, 40],
    [DESKTOP, 32],
  ])(
    "at $0.width px lists the two, then the third under them, its button $1 px tall",
    async (viewport, tall) => {
      await page.viewport(viewport.width, viewport.height);
      api.context = context({
        profiles: [ada, work, studio],
        linkedProfileIds: ["usr_ada", "usr_ada_work"],
      });
      openAt("");
      const add = await screen.findByRole("button", { name: "Add another profile" });
      const shoot = async (when: string) => {
        for (const theme of ["light", "dark"] as const) {
          document.documentElement.classList.toggle("dark", theme === "dark");
          await settled();
          await page.screenshot({
            path: `${SHOTS}/chooser-${when}-${viewport.width}-${theme}.png`,
          });
        }
      };
      await settled();
      const last = rows().at(-1)!;
      expect(rows()).toHaveLength(2);
      expect(box(add).height).toBe(tall);
      expect(box(add).top - box(last).bottom).toBe(12);
      expect(box(add).left).toBe(box(last).left);
      await shoot("two-on");

      await userEvent.click(add);
      await waitFor(() => expect(rows()).toHaveLength(3));
      await settled();
      expect(chosen().map((radio) => radio.checked)).toEqual([false, false, false]);
      expect(document.activeElement).toBe(chosen()[2]);
      expect(add.isConnected).toBe(false);
      expect(rows().map((row) => box(row).height)).toEqual([58, 58, 58]);
      expect(box(rows()[2]!).top - box(rows()[1]!).bottom).toBe(8);
      expect(document.documentElement.scrollWidth).toBe(viewport.width);
      await shoot("all-three");
    },
  );
});

describe("/authorize's consent, as Continue leads to it", () => {
  const PRESSES = [
    { by: "mouse", viewport: DESKTOP },
    { by: "finger", viewport: PHONE },
  ] as const;
  const three = { profiles: [ada, work, studio], scopes: ["openid", "profile"] };
  const button = (name: string) => screen.queryByRole<HTMLButtonElement>("button", { name });
  const decisions = vi.fn((_body: unknown) => new Promise<never>(() => {}));
  const declines = vi.fn((_id: string) => new Promise<never>(() => {}));
  const answer = { profileId: "usr_ada", approved: true, consentShown: true };

  async function drawn(name: string): Promise<HTMLButtonElement> {
    for (let frame = 0; frame < 600; frame++) {
      const found = button(name);
      if (found) return found;
      // eslint-disable-next-line no-await-in-loop -- a frame at a time, on a clock no test froze
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    throw new Error(`no ${name} button`);
  }

  const middle = (element: Element) => {
    const { left, top, width, height } = box(element);
    return { x: left + width / 2, y: top + height / 2 };
  };

  async function pressAt(point: { x: number; y: number }, by: "mouse" | "finger", nth: number) {
    const frame = window.frameElement!.getBoundingClientRect();
    const scale = frame.width / innerWidth;
    const at = { x: frame.left + point.x * scale, y: frame.top + point.y * scale };
    if (by === "finger") {
      await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
      await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      return;
    }
    for (const type of ["mousePressed", "mouseReleased"] as const) {
      // eslint-disable-next-line no-await-in-loop -- down, then up
      await cdp().send("Input.dispatchMouseEvent", {
        ...at,
        type,
        button: "left",
        clickCount: nth,
      });
    }
  }

  async function chooseAda(viewport: { width: number; height: number }) {
    await page.viewport(viewport.width, viewport.height);
    api.context = context(three);
    openAt("");
    await screen.findByRole("heading", { name: "Choose a profile" });
    await userEvent.click(document.querySelector("[data-profile-choice]")!);
    await waitFor(() => expect(button("Continue")!.disabled).toBe(false));
    await settled();
  }

  beforeEach(() => {
    decisions.mockClear();
    declines.mockClear();
    api.submitDecision = decisions;
    api.decline = declines;
  });

  afterEach(async () => {
    vi.useRealTimers();
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
  });

  it.each(PRESSES)(
    "takes no second press of a $by where Continue was, and takes one a moment later",
    async ({ by, viewport }) => {
      const touches = by === "finger";
      await cdp().send("Emulation.setTouchEmulationEnabled", {
        enabled: touches,
        ...(touches && { maxTouchPoints: 1 }),
      });
      await chooseAda(viewport);
      const clicks: number[] = [];
      const count = (event: MouseEvent) => clicks.push(event.detail);
      document.addEventListener("click", count, { capture: true });
      try {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        const point = middle(button("Continue")!);
        await pressAt(point, by, 1);
        const allow = await drawn("Allow");
        const under = box(allow);
        expect(point.y).toBeGreaterThan(under.top);
        expect(point.y).toBeLessThan(under.bottom);
        expect(getComputedStyle(allow).opacity).toBe("1");

        await pressAt(point, by, 2);
        await vi.waitUntil(() => clicks.length === 2);
        expect(decisions).not.toHaveBeenCalled();
        expect(declines).not.toHaveBeenCalled();
        expect(button("Allow")).toBe(allow);
        expect(getSelection()!.toString().trim()).toBe("");

        vi.advanceTimersByTime(500);
        await drawn("Allow");
        await pressAt(point, by, 1);
        await vi.waitUntil(() => clicks.length === 3);
        expect(decisions).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(answer));
      } finally {
        document.removeEventListener("click", count, { capture: true });
      }
    },
  );

  it("takes a key at once", async () => {
    await chooseAda(DESKTOP);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    button("Continue")!.focus();
    await userEvent.keyboard("{Enter}");
    (await drawn("Allow")).focus();
    await userEvent.keyboard("{Enter}");

    expect(decisions).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(answer));
  });

  it("lets Playwright's own wait find when a click can land", async () => {
    await chooseAda(DESKTOP);
    await userEvent.click(button("Continue")!);
    await userEvent.click(await screen.findByRole("button", { name: "Allow" }));

    expect(decisions).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(answer));
  });

  it("takes a press at once as the page's first screen", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    api.context = context();
    openAt("");
    const allow = await drawn("Allow");
    await pressAt(middle(allow), "mouse", 1);

    expect(decisions).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(answer));
  });
});

describe("/authorize's sign-in screen, measured", () => {
  it.each([PHONE, DESKTOP])(
    "holds its notice 16px above the panel at $width px",
    async (viewport) => {
      await page.viewport(viewport.width, viewport.height);
      api.context = context({ linkedProfileIds: ["usr_ada"] });
      openAt("&reason=select_account");
      await userEvent.click(await screen.findByRole("button", { name: "Use another account" }));
      const notice = await screen.findByRole("alert");
      await settled();
      expect(box(notice.nextElementSibling!).top - box(notice).bottom).toBe(16);
    },
  );
});

describe.each([
  { name: "account", search: "&reason=select_account", context: SPACED[0]!.context },
  { name: "chooser", search: "", context: SPACED[1]!.context },
  { name: "consent", search: "", context: {} },
])("/authorize's $name screen while Cancel waits", (where) => {
  it("holds Cancel busy and every other action disabled", async () => {
    api.context = context(where.context);
    openAt(where.search);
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

describe("/authorize's sign-in screen and ended card, measured", () => {
  const touch = (viewport: { width: number }) => (viewport.width < 768 ? 44 : 40);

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
    openAt("");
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
    openAt("");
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
