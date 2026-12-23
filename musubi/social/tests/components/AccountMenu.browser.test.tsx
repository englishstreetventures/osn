import { AuthContext } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/App.css";
import { AccountMenu } from "../../src/components/AccountMenu";

const SHOTS = "__screenshots__/AccountMenu.browser.test.tsx";

type Face = { id: string; handle: string; displayName: string | null; avatarUrl: null };

const face = (id: string, handle: string, displayName: string | null): Face => ({
  id,
  handle,
  displayName,
  avatarUrl: null,
});

function authValue(profiles: Face[], main: string | null) {
  const resource = <T,>(value: T) =>
    Object.assign(() => value, {
      state: "ready",
      loading: false,
      error: undefined,
      latest: value,
      refetch: () => {},
      mutate: () => {},
    });
  const claims = btoa(JSON.stringify({ sub: profiles[0]!.id, handle: profiles[0]!.handle }));
  return {
    sessionError: () => undefined,
    session: resource({
      accessToken: `e30.${claims}.sig`,
      expiresAt: epochMilliseconds() + 300_000,
    }),
    profiles: resource(profiles),
    maxProfiles: () => 5,
    mainProfileId: () => main,
    activeProfileId: () => profiles[0]!.id,
    logout: () => Promise.resolve(),
    switchProfile: () => new Promise(() => {}),
  };
}

async function openMenu(profiles: Face[], main: string | null = null) {
  render(() => (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mocked AuthContext
    <AuthContext value={authValue(profiles, main) as any}>
      <div class="p-4">
        <AccountMenu triggerLabel="Account menu">
          <span>Open</span>
        </AccountMenu>
      </div>
    </AuthContext>
  ));
  await userEvent.click(await screen.findByRole("button", { name: "Account menu" }));
  await waitFor(() => expect(screen.getAllByRole("menuitemradio")).toHaveLength(profiles.length));
  await document.fonts.ready;
}

beforeEach(async () => {
  await page.viewport(390, 844);
  document.documentElement.classList.remove("dark");
});

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

describe("the account menu's profile rows", () => {
  it("fit the initials inside the 20px circle, on one line", async () => {
    const names = ["MW", "WW", "山田", "👩‍🚀👨‍🚀"];
    await openMenu(names.map((name, i) => face(`usr_${i}`, `p${i}`, name)));

    const drawn = screen.getAllByRole("menuitemradio").map((row) => {
      const circle = row.querySelector<HTMLElement>("[aria-hidden='true']")!;
      const range = document.createRange();
      range.selectNodeContents(circle.firstElementChild!);
      return {
        initials: circle.textContent,
        circle: circle.getBoundingClientRect(),
        lines: [...range.getClientRects()],
      };
    });
    expect(drawn.map((d) => d.initials)).toEqual(["M", "W", "山", "👩‍🚀"]);
    for (const d of drawn) {
      expect(d.circle.width, `${d.initials}'s circle`).toBe(20);
      expect(d.lines, `${d.initials} on one line`).toHaveLength(1);
      expect(d.lines[0]!.width, `${d.initials} as wide as its circle at most`).toBeLessThanOrEqual(
        d.circle.width,
      );
      expect(d.lines[0]!.left).toBeGreaterThanOrEqual(d.circle.left);
      expect(d.lines[0]!.right).toBeLessThanOrEqual(d.circle.right);
    }
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.classList.toggle("dark", theme === "dark");
      await page.screenshot({ path: `${SHOTS}/initials-390-${theme}.png` });
    }
  });

  it("end a 64-character name with no space in an ellipsis, with nothing scrolling sideways", async () => {
    const long = "W".repeat(64);
    await openMenu([face("usr_ada", "ada", "Ada"), face("usr_long", "long_handle", long)]);

    const row = screen.getAllByRole("menuitemradio")[1]!;
    const name = [...row.querySelectorAll<HTMLElement>("span")].find((span) =>
      span.textContent?.startsWith(long),
    )!;
    expect(getComputedStyle(name).textOverflow).toBe("ellipsis");
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
    expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(
      screen.getByRole("menu").getBoundingClientRect().right,
    );
    expect(document.documentElement.scrollWidth).toBe(390);
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.classList.toggle("dark", theme === "dark");
      await page.screenshot({ path: `${SHOTS}/long-name-390-${theme}.png` });
    }
  });
});

describe("the account menu's main profile", () => {
  const ALICE = face("usr_alice", "alice", "Alice");
  const WORK = face("usr_work", "alice_work", null);
  const named = () => screen.queryAllByRole("menuitemradio", { name: /Main profile/ });

  it.each([
    ["in use", [ALICE, WORK]],
    ["not in use", [WORK, ALICE]],
  ])("is named so in its own row and in no other, %s", async (_, profiles) => {
    await openMenu(profiles, ALICE.id);
    expect(named()).toHaveLength(1);
    expect(named()[0]).toBe(
      screen.getByRole("menuitemradio", { name: "Alice @alice Main profile" }),
    );
    expect(screen.getByRole("menuitemradio", { name: "@alice_work" })).toBeTruthy();
  });

  it("is named in no row while the list names none", async () => {
    await openMenu([ALICE, WORK], null);
    expect(named()).toHaveLength(0);
    expect(screen.queryByText("Main profile")).toBeNull();
  });

  it.each([
    ["a short name", "Alice", "alice"],
    ["the longest name and handle", "W".repeat(100), "a".repeat(30)],
    ["the longest name and a short handle", "W".repeat(100), "al"],
    ["no name and the longest handle", null, "a".repeat(30)],
  ])("keeps its row one line at 240px, with %s", async (_, displayName, handle) => {
    await openMenu([face("usr_main", handle, displayName), face("usr_b", "bo", "Bo")], "usr_main");
    expect(screen.getByRole("menu").getBoundingClientRect().width).toBe(240);
    const [row, plain] = screen.getAllByRole("menuitemradio");
    const box = row!.getBoundingClientRect();
    expect(box.height).toBe(plain!.getBoundingClientRect().height);

    const mark = within(row!).getByText("Main profile");
    const words = document.createRange();
    words.selectNodeContents(mark);
    expect(words.getClientRects()).toHaveLength(1);
    expect(mark.scrollWidth).toBeLessThanOrEqual(mark.clientWidth);
    const shown = within(row!).getByText(`@${handle}`).getBoundingClientRect();
    expect(shown.width).toBeGreaterThanOrEqual(48);
    expect(shown.right).toBeLessThanOrEqual(mark.getBoundingClientRect().left);
    const check = row!.querySelector("[data-menu-check]")!.getBoundingClientRect();
    expect(mark.getBoundingClientRect().right).toBeLessThan(check.left);
    expect(check.right).toBeLessThanOrEqual(box.right);
  });

  it("leaves a short name and handle whole beside the mark and the check", async () => {
    await openMenu([ALICE, WORK], ALICE.id);
    const row = screen.getByRole("menuitemradio", { name: /Main profile/ });
    for (const text of ["Alice", "@alice"]) {
      const word = within(row).getByText(text);
      expect(word.scrollWidth, `${text} is whole`).toBeLessThanOrEqual(word.clientWidth);
    }
  });

  it("keeps a short name whole beside the longest handle, which keeps 48px", async () => {
    const handle = "a".repeat(30);
    await openMenu([face("usr_main", handle, "Alice"), face("usr_b", "bo", "Bo")], "usr_main");
    expect(screen.getByRole("menu").getBoundingClientRect().width).toBe(240);
    const row = screen.getByRole("menuitemradio", { name: /Main profile/ });
    const name = within(row).getByText("Alice");
    const shown = within(row).getByText(`@${handle}`);
    expect(
      name.scrollWidth,
      `name ${name.getBoundingClientRect().width}px, handle ${shown.getBoundingClientRect().width}px`,
    ).toBeLessThanOrEqual(name.clientWidth);
    expect(shown.getBoundingClientRect().width).toBeGreaterThanOrEqual(48);
  });
});
