import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import CommandPalette from "../../src/components/CommandPalette";
import type { Module } from "../../src/lib/dashboard-route";
import { setThemePreference } from "../../src/lib/preferences";
import type { WeddingSummary } from "../../src/lib/wedding-summary";

const wedding = (id: string, displayName: string, slug: string): WeddingSummary => ({
  id,
  slug,
  displayName,
  role: "owner",
  tier: "ivory",
  entitlements: [],
  guestCap: 100,
});

const RUTH = wedding("wed_1", "Ruth & Vik", "ruth-and-vik");
const MAYA = wedding("wed_2", "Maya & Sol", "maya-and-sol");

function mount(
  opts: {
    open?: boolean;
    wedding?: WeddingSummary | null;
    onHelp?: () => void;
    onHelpNear?: () => void;
  } = {},
) {
  const [open, setOpen] = createSignal(opts.open ?? true);
  const spies = {
    onModule: vi.fn<(module: Module) => void>(),
    onWedding: vi.fn<(w: WeddingSummary) => void>(),
    onAll: vi.fn(),
    onSecurity: vi.fn(),
    onSignOut: vi.fn(),
  };
  const onOpenChange = vi.fn((next: boolean) => setOpen(next));
  const utils = render(() => (
    <CommandPalette
      open={open()}
      onOpenChange={onOpenChange}
      wedding={opts.wedding === undefined ? RUTH : opts.wedding}
      weddings={[RUTH, MAYA]}
      onHelp={opts.onHelp}
      onHelpNear={opts.onHelpNear}
      {...spies}
    />
  ));
  const openNow = (next: boolean) => {
    setOpen(next);
    flush();
  };
  return { ...utils, ...spies, onOpenChange, open, setOpen: openNow };
}

const input = () => screen.getByRole("combobox", { name: /search commands/i }) as HTMLInputElement;
const options = () => screen.getAllByRole("option");
const activeRow = () => document.getElementById(input().getAttribute("aria-activedescendant")!);
const type = (value: string) => fireEvent.input(input(), { target: { value } });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setThemePreference("system");
});

describe("CommandPalette", () => {
  it("offers Help while it is open, and not otherwise", () => {
    mount();
    expect(screen.queryByRole("option", { name: "Help" })).toBeNull();
    cleanup();
    const onHelp = vi.fn();
    mount({ onHelp });
    fireEvent.click(screen.getByRole("option", { name: "Help" }));
    expect(onHelp).toHaveBeenCalledTimes(1);
  });

  it("tells the page that Help may be opened once its row is highlighted", async () => {
    const onHelpNear = vi.fn();
    mount({ onHelp: () => {}, onHelpNear });
    type("sign");
    expect(onHelpNear).not.toHaveBeenCalled();
    type("support contact");
    await waitFor(() => expect(activeRow()?.textContent).toBe("Help"));
    expect(onHelpNear).toHaveBeenCalled();
    cleanup();
    onHelpNear.mockClear();
    mount({ onHelp: () => {}, onHelpNear });
    fireEvent.pointerMove(screen.getByRole("option", { name: "Help" }));
    expect(activeRow()?.textContent).toBe("Help");
    expect(onHelpNear).toHaveBeenCalled();
  });

  it("marks the theme row with the theme it switches to", () => {
    setThemePreference("dark");
    mount();
    const toLight = screen.getByRole("option", { name: /switch to light theme/i });
    expect(toLight.querySelector("svg")!.classList.contains("lucide-sun")).toBe(true);

    setThemePreference("light");
    flush();
    const toDark = screen.getByRole("option", { name: /switch to dark theme/i });
    expect(toDark.querySelector("svg")!.classList.contains("lucide-moon")).toBe(true);
  });

  it("offers every module of the open wedding, grouped under Go to", () => {
    mount();
    expect(screen.getByText("Go to")).toBeTruthy();
    for (const label of ["Overview", "Events", "Guests", "Invite", "Settings"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
  });

  it("omits every module the wedding's tier does not include", () => {
    mount();
    for (const label of ["Checklist", "Run sheet", "Budget", "Seating", "Registry"]) {
      expect(screen.queryByText(label), `${label} row`).toBeNull();
    }
  });

  it("offers the Gold modules on Gold, and Vendors on every plan", () => {
    mount({ wedding: { ...RUTH, tier: "gold" } });
    for (const label of ["Checklist", "Budget", "Registry"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    cleanup();

    for (const tier of ["ivory", "gold", "crimson"] as const) {
      mount({ wedding: { ...RUTH, tier } });
      expect(screen.getByText("Vendors"), `Vendors on ${tier}`).toBeTruthy();
      cleanup();
    }
  });

  it("asks for Vendors by its module alone, so the page picks the view it opens on", () => {
    const { onModule } = mount();
    fireEvent.click(screen.getByText("Vendors"));
    expect(onModule).toHaveBeenCalledWith("vendors");
  });

  it("drops the module group when no wedding is open", () => {
    mount({ wedding: null });
    expect(screen.queryByText("Go to")).toBeNull();
    expect(screen.queryByText("Overview")).toBeNull();
    expect(screen.getByText("All weddings")).toBeTruthy();
  });

  it("lists the other weddings but not the one already open", () => {
    mount();
    expect(screen.getByText("Maya & Sol")).toBeTruthy();
    expect(screen.queryByText("Ruth & Vik")).toBeNull();
  });

  it("matches on the hint and keywords, not just the label", () => {
    mount();
    type("rsvp");
    const labels = options().map((o) => o.textContent);
    expect(labels.some((l) => l?.includes("Guests"))).toBe(true);
    expect(labels.some((l) => l?.includes("Sign out"))).toBe(false);
    expect(labels.find((l) => l?.includes("Guests"))).toContain("Households, invites, and RSVPs");
  });

  it("says so plainly when nothing matches", async () => {
    mount();
    type("zzzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    await waitFor(() => expect(screen.getByText(/nothing matches/i)).toBeTruthy());
    expect(input().getAttribute("aria-activedescendant")).toBeNull();
    expect(fireEvent.keyDown(input(), { key: "Home" })).toBe(true);
    expect(input().getAttribute("aria-activedescendant")).toBeNull();
  });

  it("keeps focus in a field the spell checker leaves alone, and moves the highlight with the arrows", async () => {
    mount();
    expect(input().getAttribute("spellcheck")).toBe("false");
    input().focus();
    await waitFor(() => expect(activeRow()?.textContent).toContain("Overview"));
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(document.activeElement).toBe(input());
    expect(activeRow()?.textContent).toContain("Events");
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    expect(activeRow()?.textContent).toContain("Overview");
  });

  it("marks the highlighted row alone as selected", () => {
    mount();
    fireEvent.keyDown(input(), { key: "End" });
    expect(options().filter((row) => row.getAttribute("aria-selected") === "true")).toEqual([
      activeRow(),
    ]);
  });

  it("wraps the highlight at both ends", () => {
    mount();
    const last = () => options().at(-1);
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    expect(activeRow()).toBe(last());
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(activeRow()).toBe(options()[0]);
  });

  it("jumps to the ends with Home and End", () => {
    mount();
    expect(fireEvent.keyDown(input(), { key: "End" })).toBe(false);
    expect(activeRow()).toBe(options().at(-1));
    expect(fireEvent.keyDown(input(), { key: "Home" })).toBe(false);
    expect(activeRow()).toBe(options()[0]);
  });

  it("pulls the highlight back in range as the result set shrinks", () => {
    mount();
    fireEvent.keyDown(input(), { key: "End" });
    type("sign out");
    expect(options()).toHaveLength(1);
    expect(activeRow()).toBe(options()[0]);
  });

  it("keeps a highlight on the last row when the list shrinks under it while open", () => {
    const [weddings, setWeddings] = createSignal([RUTH, MAYA]);
    const onSignOut = vi.fn();
    render(() => (
      <CommandPalette
        open
        onOpenChange={() => {}}
        wedding={RUTH}
        weddings={weddings()}
        onModule={() => {}}
        onWedding={() => {}}
        onAll={() => {}}
        onSecurity={() => {}}
        onSignOut={onSignOut}
      />
    ));
    fireEvent.keyDown(input(), { key: "End" });
    const before = options().length;

    setWeddings([RUTH]);
    flush();
    expect(options()).toHaveLength(before - 1);
    expect(activeRow()).toBe(options().at(-1));

    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("runs the highlighted command on Enter, and closes first", async () => {
    const { onModule, onOpenChange } = mount();
    await waitFor(() => expect(activeRow()?.textContent).toContain("Overview"));
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onModule).toHaveBeenCalledWith("events");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("runs a command on click", () => {
    const { onSignOut } = mount();
    type("sign out");
    fireEvent.click(options()[0]!);
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("switching wedding reports the whole wedding, not its id", () => {
    const { onWedding } = mount();
    type("maya");
    fireEvent.click(options()[0]!);
    expect(onWedding).toHaveBeenCalledWith(MAYA);
  });

  it("routes the account rows", () => {
    const { onSecurity } = mount();
    type("passkey");
    fireEvent.click(options()[0]!);
    expect(onSecurity).toHaveBeenCalledOnce();
  });

  it("moves the highlight to whatever the pointer is over", () => {
    mount();
    const schedule = options()[1]!;
    fireEvent.pointerMove(schedule);
    expect(activeRow()).toBe(schedule);
  });

  it("reopens empty and at the top", async () => {
    const { setOpen } = mount();
    type("sign out");
    fireEvent.keyDown(input(), { key: "End" });
    setOpen(false);
    setOpen(true);
    await waitFor(() => expect(input().value).toBe(""));
    expect(activeRow()).toBe(options()[0]);
  });
});
