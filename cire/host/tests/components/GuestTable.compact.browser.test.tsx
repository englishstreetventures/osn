import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";
import { readAfterEscape } from "../../../ui/tests/test-support/read-after-escape";
import { expectCopyGlyph } from "../test-support/copy-glyph";
import { lettersOf, lettersShown } from "../test-support/cut-text";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {} },
  toasts: () => [],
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
}));

import GuestTable from "../../src/components/GuestTable";
import { __resetEventsCache } from "../../src/lib/events-store";
import {
  __resetGuestsCache,
  type OrganiserGuestRow,
  setCachedGuests,
} from "../../src/lib/guests-store";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const ACTIVE = {
  guestId: "g_ada",
  familyId: "fam_a",
  publicId: "SHARMA-WIDGET-AB3K9",
  familyName: "Sharma",
  firstName: "Ada",
  lastName: "Sharma",
  nickname: null,
  events: [],
  plusOneAllowed: false,
  plusOneOf: null,
  codeSharedAt: null,
  firstOpenedAt: null,
  deactivatedAt: null,
};
const DEACTIVATED = {
  ...ACTIVE,
  guestId: "g_bo",
  familyId: "fam_b",
  publicId: "JONES-KITE-77Q2",
  familyName: "Jones",
  firstName: "Bo",
  lastName: "Jones",
  deactivatedAt: 1_700_000_900_000,
};

const writes: string[] = [];
const puts: { url: string; body: unknown }[] = [];
function serve(guests: readonly object[]) {
  authFetch.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST") {
      writes.push(url);
      return json({ familyId: "fam_a", deactivatedAt: 1_700_000_999_000 });
    }
    if (init?.method === "PUT") {
      writes.push(url);
      puts.push({ url, body: JSON.parse(String(init.body)) as unknown });
      return json({ plusOnesRemoved: 0 });
    }
    if (url.endsWith("/guests")) return json(guests);
    if (url.endsWith("/events")) return json([]);
    return json({ inviteMessage: null });
  });
}

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  writes.length = 0;
  puts.length = 0;
  __resetGuestsCache();
  __resetEventsCache();
});

async function mount(
  canManage: boolean,
  opts: { canEdit?: boolean; guests?: readonly object[] } = {},
) {
  serve(opts.guests ?? [ACTIVE, DEACTIVATED]);
  render(() => (
    <GuestTable
      weddingId="wed_a"
      canManage={canManage}
      canEdit={opts.canEdit ?? true}
      compact
      weddingName="Nadia & Sam"
      weddingSlug="nadia-sam"
    />
  ));
  await vi.waitFor(() => expect(screen.getByText("Sharma")).toBeTruthy());
}

async function menuOf(household: string): Promise<string[]> {
  await userEvent.click(screen.getByRole("button", { name: `Actions for ${household}` }));
  const menu = await screen.findByRole("menu");
  return within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent?.trim() ?? "");
}

async function closeMenu() {
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await vi.waitFor(() =>
    expect(screen.queryAllByRole("button", { name: /^Actions for / }).length).toBeGreaterThan(0),
  );
}

const EDITOR_ITEMS = ["Everyone may bring a +1", "No one may bring a +1", "Copy message"];

describe("a household's narrow menu", () => {
  it("offers a co-host no Deactivate and no Reactivate", async () => {
    await mount(false);
    expect(await menuOf("Sharma")).toEqual(EDITOR_ITEMS);
    await closeMenu();
    expect(await menuOf("Jones")).toEqual(EDITOR_ITEMS);
    await closeMenu();
  });

  it("offers an owner Deactivate, which asks in a dialog before it writes", async () => {
    await mount(true);
    expect(await menuOf("Sharma")).toEqual([...EDITOR_ITEMS, "Deactivate"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Deactivate" }));
    const dialog = await screen.findByRole("dialog", { name: "Disable Sharma’s code?" });
    expect(writes).toEqual([]);
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Deactivate" }));
    await vi.waitFor(() =>
      expect(writes).toEqual([
        "https://api.test/api/organiser/weddings/wed_a/families/fam_a/deactivate",
      ]),
    );
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getAllByText(/^Deactivated$/)).toHaveLength(2);
    expect(screen.getAllByText(/— code disabled/)).toHaveLength(2);
  });

  it("offers an owner Reactivate on a deactivated household, which restores its code", async () => {
    await mount(true);
    expect(await menuOf("Jones")).toEqual([...EDITOR_ITEMS, "Reactivate"]);
    await userEvent.click(screen.getByRole("menuitem", { name: "Reactivate" }));
    await vi.waitFor(() =>
      expect(writes).toEqual([
        "https://api.test/api/organiser/weddings/wed_a/families/fam_b/reactivate",
      ]),
    );
  });

  it("lets everyone in a household bring a +1, in one write", async () => {
    await mount(false);
    await menuOf("Sharma");
    await userEvent.click(screen.getByRole("menuitem", { name: "Everyone may bring a +1" }));
    await vi.waitFor(() =>
      expect(puts).toEqual([
        {
          url: "https://api.test/api/organiser/weddings/wed_a/families/fam_a/plus-one",
          body: { allowed: true },
        },
      ]),
    );
  });

  it("marks a +1 choice that would change nothing, and writes nothing for it", async () => {
    await mount(false, {
      guests: [{ ...ACTIVE, plusOneAllowed: true }, DEACTIVATED],
    });
    await menuOf("Sharma");
    const everyone = screen.getByRole("menuitem", { name: "Everyone may bring a +1" });
    expect(everyone.hasAttribute("data-disabled")).toBe(true);
    expect(
      screen.getByRole("menuitem", { name: "No one may bring a +1" }).hasAttribute("data-disabled"),
    ).toBe(false);
    everyone.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(writes).toEqual([]);
    await closeMenu();
    await menuOf("Jones");
    expect(
      screen.getByRole("menuitem", { name: "No one may bring a +1" }).hasAttribute("data-disabled"),
    ).toBe(true);
  });

  it("offers a viewer no +1 choice and writes nothing", async () => {
    await mount(false, { canEdit: false });
    expect(await menuOf("Sharma")).toEqual(["Copy message"]);
    await closeMenu();
    expect(writes).toEqual([]);
  });
});

describe("the one household menu", () => {
  const actions = (household: string) =>
    screen.getByRole("button", { name: `Actions for ${household}` });

  it("opens from the keyboard on its first item, and gives focus back on Escape", async () => {
    await mount(true);
    const sharma = actions("Sharma");
    const jones = actions("Jones");
    sharma.focus();
    await userEvent.keyboard("{Enter}");
    const menu = await screen.findByRole("menu", { name: "Actions for Sharma" });
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        within(menu).getByRole("menuitem", { name: "Everyone may bring a +1" }),
      ),
    );
    expect(sharma.getAttribute("aria-expanded")).toBe("true");
    expect(jones.getAttribute("aria-expanded")).toBe("false");
    await closeMenu();
    expect(document.activeElement).toBe(sharma);
    expect(sharma.getAttribute("aria-expanded")).toBe("false");
    await userEvent.keyboard(" ");
    const spaced = await screen.findByRole("menu");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        within(spaced).getByRole("menuitem", { name: "Everyone may bring a +1" }),
      ),
    );
    await closeMenu();
    await userEvent.keyboard("{ArrowUp}");
    const again = await screen.findByRole("menu");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        within(again).getByRole("menuitem", { name: "Deactivate" }),
      ),
    );
    await closeMenu();
  });

  async function landsOn(menu: HTMLElement, name: string) {
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name })),
    );
  }

  async function press(key: string, menu: HTMLElement, name: string) {
    await userEvent.keyboard(key);
    await landsOn(menu, name);
  }

  it("moves by the arrows, Home and End, and opens on its first row, past a disabled first row", async () => {
    await mount(true, { guests: [{ ...ACTIVE, plusOneAllowed: true }, DEACTIVATED] });
    const sharma = actions("Sharma");
    sharma.focus();
    await userEvent.keyboard("{ArrowDown}");
    const menu = await screen.findByRole("menu", { name: "Actions for Sharma" });
    expect(
      within(menu)
        .getByRole("menuitem", { name: "Everyone may bring a +1" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    await landsOn(menu, "No one may bring a +1");
    await vi.waitFor(() =>
      expect(
        within(menu).getByRole("menuitem", { name: "Copy message" }).getAttribute("aria-disabled"),
      ).not.toBe("true"),
    );
    await press("{ArrowDown}", menu, "Copy message");
    await press("{ArrowDown}", menu, "Deactivate");
    await press("{ArrowDown}", menu, "No one may bring a +1");
    await press("{ArrowUp}", menu, "Deactivate");
    await press("{ArrowUp}", menu, "Copy message");
    await press("{Home}", menu, "No one may bring a +1");
    await press("{End}", menu, "Deactivate");
    await closeMenu();
    expect(document.activeElement).toBe(sharma);
    await userEvent.keyboard("{Enter}");
    await landsOn(
      await screen.findByRole("menu", { name: "Actions for Sharma" }),
      "No one may bring a +1",
    );
    await closeMenu();
  });

  it("moves by the arrows past a disabled row between two usable ones", async () => {
    await mount(true);
    const jones = actions("Jones");
    jones.focus();
    await userEvent.keyboard("{Enter}");
    const menu = await screen.findByRole("menu", { name: "Actions for Jones" });
    expect(
      within(menu)
        .getByRole("menuitem", { name: "No one may bring a +1" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    await landsOn(menu, "Everyone may bring a +1");
    await vi.waitFor(() =>
      expect(
        within(menu).getByRole("menuitem", { name: "Copy message" }).getAttribute("aria-disabled"),
      ).not.toBe("true"),
    );
    await press("{ArrowDown}", menu, "Copy message");
    await press("{ArrowUp}", menu, "Everyone may bring a +1");
    await press("{End}", menu, "Reactivate");
    await press("{Home}", menu, "Everyone may bring a +1");
    await closeMenu();
    expect(document.activeElement).toBe(jones);
  });

  it("moves to the row whose first letter is typed", async () => {
    await mount(true);
    const sharma = actions("Sharma");
    sharma.focus();
    await userEvent.keyboard("{Enter}");
    const menu = await screen.findByRole("menu", { name: "Actions for Sharma" });
    await landsOn(menu, "Everyone may bring a +1");
    await vi.waitFor(() =>
      expect(
        within(menu).getByRole("menuitem", { name: "Copy message" }).getAttribute("aria-disabled"),
      ).not.toBe("true"),
    );
    await press("c", menu, "Copy message");
    await closeMenu();
    await userEvent.keyboard("{Enter}");
    const again = await screen.findByRole("menu", { name: "Actions for Sharma" });
    await landsOn(again, "Everyone may bring a +1");
    await press("d", again, "Deactivate");
    await closeMenu();
    expect(document.activeElement).toBe(sharma);
  });

  it("opens on the up arrow at its last usable row, past a disabled last row", async () => {
    await mount(true);
    const served = authFetch.getMockImplementation()!;
    let finish = () => {};
    authFetch.mockImplementation((input: unknown, init?: RequestInit) =>
      init?.method === "POST"
        ? new Promise<Response>((resolve) => {
            finish = () => resolve(json({ familyId: "fam_b", deactivatedAt: null }));
          })
        : served(input, init),
    );
    await menuOf("Jones");
    await userEvent.click(screen.getByRole("menuitem", { name: "Reactivate" }));
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const jones = actions("Jones");
    jones.focus();
    await userEvent.keyboard("{ArrowUp}");
    const menu = await screen.findByRole("menu", { name: "Actions for Jones" });
    expect(
      within(menu).getByRole("menuitem", { name: "Reactivate" }).getAttribute("aria-disabled"),
    ).toBe("true");
    await landsOn(menu, "Copy message");
    await closeMenu();
    expect(document.activeElement).toBe(jones);
    finish();
    await vi.waitFor(() => expect(screen.queryByText(/^Deactivated$/)).toBeNull());
  });

  it("hands focus from Deactivate to its dialog, and back to the household's button when the dialog closes", async () => {
    await mount(true);
    const sharma = actions("Sharma");
    sharma.focus();
    await userEvent.keyboard("{ArrowUp}");
    const menu = await screen.findByRole("menu", { name: "Actions for Sharma" });
    await landsOn(menu, "Deactivate");
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: "Disable Sharma’s code?" });
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" })),
    );
    expect(screen.queryByRole("menu")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(sharma));

    await userEvent.click(sharma);
    await screen.findByRole("menu", { name: "Actions for Sharma" });
    await userEvent.click(screen.getByRole("menuitem", { name: "Deactivate" }));
    const again = await screen.findByRole("dialog", { name: "Disable Sharma’s code?" });
    await userEvent.click(within(again).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(sharma));
    expect(writes).toEqual([]);
  });

  it("keeps drawn the household it opens for, pressed while the last menu still leaves", async () => {
    const houses = Array.from({ length: 39 }, (_, i) => {
      const n = String(i + 1).padStart(2, "0");
      return {
        ...ACTIVE,
        guestId: `g_${n}`,
        familyId: `fam_${n}`,
        publicId: `HOUSE-${n}-AB3K9`,
        familyName: `House ${n}`,
        lastName: `House ${n}`,
      };
    });
    const leaving = document.createElement("style");
    leaving.textContent =
      '[role="menu"][data-ending-style]{animation:leave-slowly 120ms linear both}' +
      "@keyframes leave-slowly{to{opacity:0}}";
    document.head.append(leaving);
    try {
      await mount(true, { guests: [ACTIVE, ...houses] });
      await menuOf("Sharma");
      const stillLeaving = await readAfterEscape(() => {
        const menu = document.querySelector('[role="menu"][data-ending-style]');
        actions("House 03").click();
        return menu !== null;
      });
      expect(stillLeaving).toBe(true);
      await screen.findByRole("menu", { name: "Actions for House 03" });
      window.scrollTo(0, document.documentElement.scrollHeight);
      await vi.waitFor(() =>
        expect(screen.queryByRole("button", { name: "Actions for House 04" })).toBeNull(),
      );
      expect(actions("House 03").getAttribute("aria-expanded")).toBe("true");
      expect(screen.getByRole("menu", { name: "Actions for House 03" })).toBeTruthy();
    } finally {
      leaving.remove();
    }
  });

  it("closes when its household is no longer drawn", async () => {
    await mount(true);
    const search = screen.getByRole("searchbox", { name: "Search guests" }) as HTMLInputElement;
    await menuOf("Jones");
    search.value = "Sharma";
    search.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await vi.waitFor(() => expect(screen.queryByText("Jones")).toBeNull());
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("opens beside the household pressed, for that household", async () => {
    await mount(true);
    const jones = actions("Jones");
    await menuOf("Jones");
    const menu = screen.getByRole("menu", { name: "Actions for Jones" });
    const button = jones.getBoundingClientRect();
    const box = menu.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(button.bottom);
    expect(box.top - button.bottom).toBeLessThanOrEqual(12);
    expect(box.left < button.right && box.right > button.left).toBe(true);
    await closeMenu();
    await vi.waitFor(() => expect(document.activeElement).toBe(jones));
  });

  it("mounts no menu or tooltip of its own per household", async () => {
    await mount(true);
    const bars = [...document.querySelectorAll("[data-household-bar]")];
    expect(bars).toHaveLength(2);
    for (const bar of bars) {
      expect(
        bar.querySelector(
          "[data-closed], [data-open], [aria-haspopup='menu']:not([data-actions-for])",
        ),
      ).toBeNull();
    }
  });

  it.each(["dark", "light"])(
    "leads Copy message with the copy glyph, and no other row (%s)",
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      try {
        await page.viewport(390, 700);
        await mount(true);
        await menuOf("Sharma");
        const menu = screen.getByRole("menu", { name: "Actions for Sharma" });
        const copy = within(menu).getByRole("menuitem", { name: "Copy message" });
        await vi.waitFor(() => expect(copy.hasAttribute("data-disabled")).toBe(false));
        await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
        expectCopyGlyph(copy, "Copy message");
        const glyphed = within(menu)
          .getAllByRole("menuitem")
          .filter((item) => item.querySelector("svg"));
        expect(glyphed).toEqual([copy]);
        await page.screenshot({
          path: `__screenshots__/GuestTable.compact.browser.test.tsx/menu-copy-message-${theme}.png`,
          element: menu,
        });
        await closeMenu();
      } finally {
        delete document.documentElement.dataset.theme;
      }
    },
  );
});

describe("a household's narrow menu left open", () => {
  it("follows the household as another host changes who may bring a plus-one", async () => {
    const warned = vi.spyOn(console, "warn");
    onTestFinished(() => warned.mockRestore());
    await mount(true, { guests: [ACTIVE] });
    await menuOf("Sharma");
    const greyed = () =>
      EDITOR_ITEMS.slice(0, 2).map(
        (name) => screen.getByRole("menuitem", { name }).getAttribute("aria-disabled") === "true",
      );
    expect(greyed()).toEqual([false, true]);

    setCachedGuests("wed_a", [{ ...ACTIVE, plusOneAllowed: true }] as OrganiserGuestRow[]);
    await vi.waitFor(() => expect(greyed()).toEqual([true, false]));

    setCachedGuests("wed_a", [ACTIVE] as OrganiserGuestRow[]);
    await vi.waitFor(() => expect(greyed()).toEqual([false, true]));
    const untracked = warned.mock.calls.filter(([text]) =>
      String(text).includes("[STRICT_READ_UNTRACKED]"),
    );
    expect(untracked).toEqual([]);
  });
});

it("draws the whole of a guest's email line at 360px", async () => {
  await page.viewport(360, 800);
  const email = `${"maximiliana.wolfeschlegelstein.".repeat(3)}hausen@example.test`;
  const held = { email, emailSource: "guest", emailOptedOut: true };
  const gone = { emailUnsubscribed: true, email: null, emailSource: null };
  await mount(true, { guests: [Object.assign({}, ACTIVE, held), { ...DEACTIVATED, ...gone }] });
  for (const says of [
    `opted out: no wedding email goes here · ${email} · added by the guest`,
    "unsubscribed from wedding emails",
  ]) {
    const line = [...document.querySelectorAll("span.block")].find(
      (span) => span.textContent === says,
    )!;
    expect(lettersShown(line)).toBe(lettersOf(says));
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
  expect(document.querySelector("[title]")).toBeNull();
});
