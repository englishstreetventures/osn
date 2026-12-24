import { AuthContext } from "@osn/client/solid";
import { cleanup, screen, waitFor } from "@tools/solid-testing";
import { renderAt } from "@tools/solid-testing/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";

const contexts = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("../../src/lib/authorize", () => ({
  authorizeClient: {
    getContext: () => Promise.resolve(contexts.current),
    submitDecision: () => new Promise(() => {}),
    decline: () => new Promise(() => {}),
  },
}));
vi.mock("../../src/lib/auth", () => ({
  osnAuth: {},
  PRODUCT_NAME: "Musubi",
  TURNSTILE_SITEKEY: undefined,
}));

import { AuthorizePage } from "../../src/pages/AuthorizePage";

const SHOTS = "__screenshots__/ProfileChoice.browser.test.tsx";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const ada = {
  id: "usr_ada",
  handle: "ada",
  email: "ada@example.com",
  displayName: "Ada Lovelace",
  avatarUrl: null,
};
const work = {
  id: "usr_ada_work",
  handle: "ada_work",
  email: "ada@example.com",
  displayName: null,
  avatarUrl: null,
};

function context(linkedProfileIds: string[]) {
  return {
    client: { clientId: "cli_abc", name: "Cire", logoUrl: null, firstParty: false },
    scopes: ["openid", "profile"],
    signedIn: true,
    pendingDeletion: false,
    profiles: [ada, work],
    linkedProfileIds,
    mainProfileId: ada.id,
    chooseProfile: true,
    readyProfileIds: linkedProfileIds,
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

const radios = () => screen.getAllByRole("radio") as HTMLInputElement[];
const checked = () =>
  radios()
    .filter((radio) => radio.checked)
    .map((radio) => radio.value);
const frameOf = (radio: HTMLInputElement) => radio.closest<HTMLElement>("[data-profile-choice]")!;

function resolved(value: string): string {
  const probe = document.createElement("span");
  probe.style.color = value;
  document.body.append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}

function painted(element: Element): string {
  const behind: Element[] = [];
  for (let at: Element | null = element; at; at = at.parentElement) behind.unshift(at);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext("2d", { willReadFrequently: true })!;
  for (const layer of behind) {
    pen.fillStyle = getComputedStyle(layer).backgroundColor;
    pen.fillRect(0, 0, 1, 1);
  }
  return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).join(" ");
}

async function settled() {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await Promise.all(
    document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
      .map((animation) => animation.finished.catch(() => undefined)),
  );
}

beforeEach(async () => {
  await page.viewport(DESKTOP.width, DESKTOP.height);
  document.documentElement.classList.remove("dark");
});

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

describe.each([
  ["the chooser with the app on for one", "&reason=select_account", ["usr_ada"], ["usr_ada"]],
  ["the chooser with the app off", "", [], []],
])("ProfileChoice on %s", (where, search, linked, start) => {
  const heading = "Choose a profile";

  it("is a radio per profile, checked by the choice, moved by a press anywhere in its row or an arrow key", async () => {
    contexts.current = context(linked);
    openAt(search);
    await screen.findByRole("heading", { name: heading });
    const group = screen.getByRole("radiogroup", { name: "Profiles" });
    expect(group).toBeTruthy();
    expect(radios().map((radio) => radio.value)).toEqual(["usr_ada", "usr_ada_work"]);
    expect(checked()).toEqual(start);

    const second = frameOf(radios()[1]!);
    const box = second.getBoundingClientRect();
    await userEvent.click(second, { position: { x: box.width - 4, y: box.height - 3 } });
    await waitFor(() => expect(checked()).toEqual(["usr_ada_work"]));

    await userEvent.keyboard("{ArrowUp}");
    await waitFor(() => expect(checked()).toEqual(["usr_ada"]));
    expect(screen.getByRole("heading", { name: heading })).toBeTruthy();

    await settled();
    const [first, other] = radios().map(frameOf);
    expect(getComputedStyle(first!).borderTopColor).toBe(resolved("var(--foreground)"));
    expect(getComputedStyle(other!).borderTopColor).toBe(resolved("var(--border)"));
    expect(getComputedStyle(first!).borderTopLeftRadius).toBe("8px");

    for (const viewport of [PHONE, DESKTOP]) {
      for (const theme of ["light", "dark"] as const) {
        await page.viewport(viewport.width, viewport.height);
        document.documentElement.classList.toggle("dark", theme === "dark");
        await settled();
        expect(document.documentElement.scrollWidth).toBe(viewport.width);
        await page.screenshot({
          path: `${SHOTS}/${where.replace(/\s+/g, "-")}-${viewport.width}-${theme}.png`,
        });
      }
    }
  });
});

describe("a row under the pointer", () => {
  it.each(["light", "dark"])(
    "washes at half the muted step, and leaves the avatar's circle showing, in %s",
    async (theme) => {
      document.documentElement.classList.toggle("dark", theme === "dark");
      contexts.current = context([]);
      openAt("");
      await screen.findByRole("heading", { name: "Choose a profile" });
      const row = frameOf(radios()[0]!);
      const circle = row.querySelector(".size-9 span")!;
      expect(getComputedStyle(circle).backgroundColor).toBe(resolved("var(--color-muted)"));
      const atRest = painted(row);
      await userEvent.hover(row);
      await settled();

      expect(getComputedStyle(row).backgroundColor).toBe(
        resolved("color-mix(in oklab, var(--color-muted) 50%, transparent)"),
      );
      expect(painted(row)).not.toBe(atRest);
      expect(painted(row)).not.toBe(painted(circle));
      await page.screenshot({ path: `${SHOTS}/row-under-pointer-${theme}.png` });
    },
  );
});

describe("the main profile's row", () => {
  const handle = "a".repeat(30);
  const mark = () => screen.getByText("Main profile");

  function expectMarkWhole(row: HTMLElement) {
    const words = mark();
    expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth);
    expect(words.getClientRects()).toHaveLength(1);
    expect(words.getBoundingClientRect().right).toBeLessThanOrEqual(
      row.getBoundingClientRect().right - 1 - 12,
    );
    const shortened = screen.getByText(`@${handle}`);
    expect(shortened.getBoundingClientRect().right).toBeLessThanOrEqual(
      words.getBoundingClientRect().left - 8,
    );
    expect(shortened.getBoundingClientRect().width).toBeGreaterThan(36);
    expect(document.documentElement.scrollWidth).toBe(window.innerWidth);
  }

  it("ends its radio's name with the mark, and no other row has one", async () => {
    contexts.current = context([]);
    openAt("");
    expect(
      await screen.findByRole("radio", { name: "Ada Lovelace @ada Main profile" }),
    ).toBeTruthy();
    expect(screen.getByRole("radio", { name: "@ada_work" })).toBeTruthy();
  });

  it("stands as tall as the others with a 30-character handle at 320px, there and on consent", async () => {
    await page.viewport(320, 700);
    contexts.current = { ...context([]), profiles: [{ ...ada, handle }, work] };
    openAt("");
    await screen.findByRole("heading", { name: "Choose a profile" });
    await settled();
    const rows = radios().map(frameOf);
    expect(rows.map((row) => row.getBoundingClientRect().height)).toEqual([58, 58]);
    expectMarkWhole(rows[0]!);
    for (const theme of ["light", "dark"]) {
      document.documentElement.classList.toggle("dark", theme === "dark");
      await settled();
      await page.screenshot({ path: `${SHOTS}/long-handle-chooser-320-${theme}.png` });
    }

    await userEvent.click(rows[0]!);
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    const change = await screen.findByRole("button", { name: "Change" });
    await settled();
    expectMarkWhole(change.parentElement!);
    expect(mark().getBoundingClientRect().right).toBeLessThan(change.getBoundingClientRect().left);
    for (const theme of ["light", "dark"]) {
      document.documentElement.classList.toggle("dark", theme === "dark");
      await settled();
      await page.screenshot({ path: `${SHOTS}/long-handle-consent-320-${theme}.png` });
    }
  });
});

describe("a profile's row with a 64-character name and no space", () => {
  const long = { ...work, id: "usr_long", handle: "long_handle", displayName: "W".repeat(64) };

  function endsInEllipsis(row: HTMLElement) {
    const name = [...row.querySelectorAll<HTMLElement>("span")].find(
      (span) => span.textContent === long.displayName,
    )!;
    expect(getComputedStyle(name).textOverflow).toBe("ellipsis");
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
    expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(
      row.getBoundingClientRect().right,
    );
    expect(document.documentElement.scrollWidth).toBe(PHONE.width);
  }

  it("ends the name in an ellipsis on the chooser's row and consent's, at 390px", async () => {
    await page.viewport(PHONE.width, PHONE.height);
    contexts.current = { ...context([]), profiles: [ada, long] };
    openAt("");
    await screen.findByRole("heading", { name: "Choose a profile" });
    await settled();
    endsInEllipsis(frameOf(radios()[1]!));
    await page.screenshot({ path: `${SHOTS}/long-name-chooser-390.png` });

    await userEvent.click(frameOf(radios()[1]!));
    await waitFor(() => expect(checked()).toEqual(["usr_long"]));
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    const change = await screen.findByRole("button", { name: "Change" });
    await settled();
    const row = change.parentElement!;
    endsInEllipsis(row);
    expect(change.getBoundingClientRect().right).toBeLessThanOrEqual(
      row.getBoundingClientRect().right,
    );
    await page.screenshot({ path: `${SHOTS}/long-name-consent-390.png` });
  });
});
