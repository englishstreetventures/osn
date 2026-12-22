import { buttonClass } from "@cire/ui/button";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import ModuleSidebar from "../../src/components/ModuleSidebar";
import type { Module } from "../../src/lib/dashboard-route";
import { MODULE_NAV } from "../../src/lib/module-nav";
import { __resetModuleRowsStore, moduleRowsAccessor } from "../../src/lib/module-rows-store";
import type { RailCard } from "../../src/lib/rail-card";
import { RAIL_PREFERENCE_KEY } from "../../src/lib/rail-preference";
import type { Tier } from "../../src/lib/tiers";

let moduleRows: () => Response;
const authFetch = vi.fn(async (url: string) => {
  if (url.endsWith("/module-rows")) return moduleRows();
  if (url.endsWith(".csv")) return new Response("Header\r\n", { status: 200 });
  return new Response(JSON.stringify({ upgrades: [] }), { status: 200 });
});
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("@shared/toast", () => ({ toast }));
const downloadBlob = vi.fn();
vi.mock("../../src/lib/download", () => ({
  downloadBlob: (name: string, blob: Blob) => downloadBlob(name, blob),
}));

const counts = (body: Partial<{ budgetLines: number; tasks: number; gifts: number }>) => () =>
  new Response(JSON.stringify({ budgetLines: 0, tasks: 0, gifts: 0, ...body }), { status: 200 });

class NarrowResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(target: Element) {
    queueMicrotask(() =>
      this.callback(
        [{ target, contentRect: { width: 1, height: 1 } } as unknown as ResizeObserverEntry],
        this as unknown as ResizeObserver,
      ),
    );
  }
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", NarrowResizeObserver);
  moduleRows = counts({ budgetLines: 0, tasks: 0 });
  authFetch.mockClear();
  downloadBlob.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  __resetModuleRowsStore();
});

const TOP: Tier = "crimson";

describe("ModuleSidebar", () => {
  beforeAll(async () => {
    await import("../../src/components/MenuSheet");
  });
  afterEach(() => cleanup());

  const rail = () => {
    const navs = screen.getAllByRole("navigation", { name: /Wedding modules/i });
    const found = navs.find((nav) => !nav.closest('[role="dialog"]'));
    if (!found) throw new Error("no module rail outside the sheet");
    return found;
  };

  it("inks the rail's selected label for reading and leaves its icon gold", () => {
    render(() => (
      <ModuleSidebar
        weddingId="wed_test"
        weddingSlug="test-wedding"
        canManage={false}
        active="guests"
        tier={TOP}
        onSelect={vi.fn()}
      />
    ));
    for (const row of within(rail()).getAllByRole("button")) {
      const active = row.getAttribute("aria-current") === "page";
      expect(row.classList.contains("text-gold-ink")).toBe(active);
      expect(row.classList.contains("text-gold")).toBe(false);
      expect(row.querySelector("svg")!.classList.contains("text-gold")).toBe(active);
    }
    expect(
      within(rail())
        .getAllByRole("button")
        .some((b) => b.hasAttribute("aria-current")),
    ).toBe(true);
  });

  it("inks the sheet's selected label for reading and leaves its icon gold", async () => {
    render(() => (
      <ModuleSidebar
        weddingId="wed_test"
        weddingSlug="test-wedding"
        canManage={false}
        active="guests"
        tier={TOP}
        onSelect={vi.fn()}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: /^More, open wedding navigation$/ }));
    const sheet = await screen.findByRole("dialog", { name: /Wedding modules/i });
    const selected = within(sheet)
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-current") === "page");
    expect(selected).toHaveLength(1);
    expect(selected[0]!.classList.contains("text-gold-ink")).toBe(true);
    expect(selected[0]!.classList.contains("text-gold")).toBe(false);
    expect(selected[0]!.querySelector("svg")!.classList.contains("text-gold")).toBe(true);
  });

  it("draws the sheet's own × as the frame's close, not as one of the page's pills", async () => {
    render(() => (
      <ModuleSidebar
        weddingId="wed_test"
        weddingSlug="test-wedding"
        canManage={false}
        active="guests"
        tier={TOP}
        onSelect={vi.fn()}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: /^More, open wedding navigation$/ }));
    const sheet = await screen.findByRole("dialog", { name: /Wedding modules/i });
    const close = within(sheet).getByRole("button", { name: "Close modules" });
    expect(close.className).toContain(buttonClass({ variant: "bare", size: "icon" }));
  });

  it("names the open module on More when the bar does not hold it", () => {
    render(() => (
      <ModuleSidebar
        weddingId="wed_test"
        weddingSlug="test-wedding"
        canManage={false}
        active="budget"
        tier={TOP}
        onSelect={vi.fn()}
      />
    ));
    const bar = screen.getByRole("navigation", { name: "Main modules" });
    expect(within(bar).queryAllByRole("button", { current: "page" })).toHaveLength(0);
    const more = within(bar).getByRole("button", {
      name: /^Budget, open wedding navigation$/,
    });
    expect(more.textContent).toBe("Budget");
  });

  it("marks the active module with aria-current and no others", () => {
    render(() => (
      <ModuleSidebar
        weddingId="wed_test"
        weddingSlug="test-wedding"
        canManage={false}
        active="invite"
        tier={TOP}
        onSelect={vi.fn()}
      />
    ));
    const marked = within(rail())
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-current") === "page");
    expect(marked).toHaveLength(1);
    expect(marked[0]!.textContent).toContain("Invite");
  });

  it("opens a sheet listing every module and closes it on a selection", async () => {
    const onSelect = vi.fn();
    render(() => (
      <ModuleSidebar
        weddingId="wed_test"
        weddingSlug="test-wedding"
        canManage={false}
        active="overview"
        tier={TOP}
        onSelect={onSelect}
      />
    ));

    const bar = screen.getByRole("navigation", { name: "Main modules" });
    expect(
      within(bar)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Overview", "Guests", "Events", "Invite", "More"]);
    expect(within(bar).getByRole("button", { name: "Overview" }).getAttribute("aria-current")).toBe(
      "page",
    );
    const trigger = screen.getByRole("button", {
      name: /^More, open wedding navigation$/,
    });
    expect(trigger.textContent).toBe("More");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);

    const sheet = await screen.findByRole("dialog", { name: /Wedding modules/i });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const sheetLabels = within(sheet)
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-label") !== "Close modules")
      .map((b) => b.textContent);
    expect(sheetLabels).toHaveLength(MODULE_NAV.length);
    expect(sheetLabels[0]).toContain("Overview");
    expect(sheetLabels.some((l) => l?.includes("Settings"))).toBe(true);

    const rows = within(sheet)
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-label") !== "Close modules");
    for (const row of rows) {
      const icons = row.querySelectorAll("svg.size-icon");
      expect(icons).toHaveLength(1);
      const active = row.textContent?.startsWith("Overview");
      expect(icons[0]!.classList.contains(active ? "text-gold" : "text-gold-dim")).toBe(true);
    }

    fireEvent.click(within(sheet).getByRole("button", { name: /Budget/ }));
    expect(onSelect).toHaveBeenCalledWith("budget");
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
  });

  it("reports the selected module up via onSelect", () => {
    const onSelect = vi.fn();
    render(() => (
      <ModuleSidebar
        weddingId="wed_test"
        weddingSlug="test-wedding"
        canManage={false}
        active="overview"
        tier={TOP}
        onSelect={onSelect}
      />
    ));
    fireEvent.click(within(rail()).getByRole("button", { name: /Settings/ }));
    expect(onSelect).toHaveBeenCalledWith("settings");
  });

  describe("sections and the footer", () => {
    const mount = (opts: { tier?: Tier; canManage?: boolean; active?: Module } = {}) =>
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={opts.canManage ?? false}
          active={opts.active ?? "overview"}
          tier={opts.tier ?? TOP}
          onSelect={vi.fn()}
        />
      ));
    const rowName = (b: HTMLElement) =>
      (b.getAttribute("aria-label") ?? b.textContent ?? "").split(" — ")[0];

    it("heads the planning and the people modules, in the rail's order", () => {
      mount();
      const order: string[] = [];
      for (const el of rail().querySelectorAll<HTMLElement>("h2, button")) {
        order.push(el.tagName === "H2" ? `# ${el.textContent}` : rowName(el));
      }
      expect(order).toEqual([
        "Overview",
        "Events",
        "# Planning",
        "Checklist",
        "Run sheet",
        "Budget",
        "Vendors",
        "# People",
        "Guests",
        "Seating",
        "Invite",
        "Registry",
        "Settings",
      ]);
    });

    it("ends the rail with the plan, then Settings, under a rule", () => {
      mount({ tier: "gold" });
      const settings = within(rail()).getByRole("button", { name: /^Settings/ });
      const foot = settings.parentElement!;
      expect(foot.textContent).toMatch(/^Gold plan/);
      expect(foot.lastElementChild).toBe(settings);
    });

    it("marks Settings as the open module in the footer", () => {
      mount({ active: "settings" });
      const settings = within(rail()).getByRole("button", { name: /^Settings/ });
      expect(settings.getAttribute("aria-current")).toBe("page");
    });

    for (const [tier, next, blurb] of [
      ["ivory", "Gold", "Opens Checklist, Run sheet, Budget, Seating, and Registry."],
      ["gold", "Crimson", "Opens Vendors."],
    ] as const) {
      it(`offers an owner on ${tier} the ${next} plan from the footer`, async () => {
        mount({ tier, canManage: true });
        const upgrade = within(rail()).getByRole("button", {
          name: `Upgrade to the ${next} plan`,
        });
        expect(upgrade.textContent).toBe("Upgrade");
        fireEvent.click(upgrade);
        const dialog = await screen.findByRole("dialog", {
          name: new RegExp(`upgrade: ${next}`, "i"),
        });
        expect(within(dialog).getByText(blurb)).toBeTruthy();
      });
    }

    it("names Crimson with nothing to buy", () => {
      mount({ tier: "crimson", canManage: true });
      expect(within(rail()).getByText("Crimson plan")).toBeTruthy();
      expect(within(rail()).queryByRole("button", { name: /^Upgrade/ })).toBeNull();
    });

    it("shows a co-host the plan and no upgrade", () => {
      mount({ tier: "ivory", canManage: false });
      expect(within(rail()).getByText("Ivory plan")).toBeTruthy();
      expect(within(rail()).queryByRole("button", { name: /^Upgrade to the/ })).toBeNull();
    });

    it("groups the sheet's tiles under the same headings, Settings beside Overview", async () => {
      mount();
      fireEvent.click(screen.getByRole("button", { name: /^More, open wedding navigation$/ }));
      const sheet = await screen.findByRole("dialog", { name: /Wedding modules/i });
      const groups = within(sheet)
        .getAllByRole("list")
        .map((list) =>
          [
            list.getAttribute("aria-labelledby")
              ? `# ${document.getElementById(list.getAttribute("aria-labelledby")!)!.textContent}`
              : "",
            ...within(list)
              .getAllByRole("button")
              .map((b) => rowName(b)),
          ].filter(Boolean),
        );
      expect(groups).toEqual([
        ["Overview", "Events", "Settings"],
        ["# Planning", "Checklist", "Run sheet", "Budget", "Vendors"],
        ["# People", "Guests", "Seating", "Invite", "Registry"],
      ]);
      expect(
        within(sheet)
          .getAllByRole("heading", { level: 3 })
          .map((h) => h.textContent),
      ).toEqual(["Planning", "People"]);
    });
  });

  describe("a locked module", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const lockedRow = () => within(rail()).getByRole("button", { name: /Registry/ });

    it("fades the row, names the lock and its tier, and drops its native tooltip", () => {
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      const row = lockedRow();
      expect(row.getAttribute("aria-label")).toBe("Registry — locked. Included with Gold.");
      expect(row.hasAttribute("disabled")).toBe(false);
      expect(row.hasAttribute("aria-disabled")).toBe(false);
      expect(row.getAttribute("class")).toContain("text-text-faint");
      expect(row.getAttribute("class")).not.toContain("opacity-");
      expect(row.hasAttribute("title")).toBe(false);
    });

    it("reports the card's state on the trigger", () => {
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      expect(lockedRow().getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(lockedRow());
      expect(lockedRow().getAttribute("aria-expanded")).toBe("true");
    });

    it("navigates nowhere when clicked, and offers the upgrade instead", async () => {
      const onSelect = vi.fn();
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={onSelect}
        />
      ));
      fireEvent.click(lockedRow());
      expect(onSelect).not.toHaveBeenCalled();
      expect(await screen.findByText("Gift registry")).toBeTruthy();
      expect(screen.getByText(/List the gifts you'd like/)).toBeTruthy();
    });

    it("names the tier that includes the module in the card", async () => {
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      fireEvent.click(lockedRow());
      expect(await screen.findByText("Included with Gold")).toBeTruthy();
    });

    it("names Crimson on the Vendors card, the one module Gold does not open", async () => {
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage
          active="overview"
          tier="gold"
          onSelect={vi.fn()}
        />
      ));
      const vendors = within(rail()).getByRole("button", { name: /Vendors/ });
      expect(vendors.getAttribute("aria-label")).toBe("Vendors — locked. Included with Crimson.");
      fireEvent.click(vendors);
      expect(await screen.findByText("Included with Crimson")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: /^upgrade to crimson$/i }));
      expect(await screen.findByRole("dialog", { name: /upgrade: crimson/i })).toBeTruthy();
    });

    it("opens nothing until the pointer has rested for three seconds", async () => {
      vi.useFakeTimers();
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      fireEvent.pointerEnter(lockedRow(), { pointerType: "mouse" });

      await vi.advanceTimersByTimeAsync(2900);
      expect(screen.queryByText("Gift registry")).toBeNull();

      await vi.advanceTimersByTimeAsync(200);
      expect(screen.getByText("Gift registry")).toBeTruthy();
    });

    it("offers a live Upgrade button that opens the purchase dialog", async () => {
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      fireEvent.click(lockedRow());
      await screen.findByText("Gift registry");
      const upgrade = screen.getByRole("button", { name: /^upgrade to gold$/i });
      expect((upgrade as HTMLButtonElement).disabled).toBe(false);

      fireEvent.click(upgrade);
      const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
      expect(dialog).toBeTruthy();
    });

    it("gives a co-host the card's explanation and no upgrade, on the rail and in the sheet", async () => {
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      fireEvent.click(lockedRow());
      expect(await screen.findByText("Gift registry")).toBeTruthy();
      expect(screen.getByText(/List the gifts you'd like/)).toBeTruthy();
      expect(screen.getByText("Included with Gold")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^upgrade to gold$/i })).toBeNull();
      fireEvent.click(lockedRow());

      fireEvent.click(screen.getByRole("button", { name: /^More, open wedding navigation$/ }));
      const sheet = await screen.findByRole("dialog", { name: /Wedding modules/i });
      fireEvent.click(within(sheet).getByRole("button", { name: /^Registry — locked/ }));
      expect(await screen.findByText("Gift registry")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^upgrade to gold$/i })).toBeNull();
    });

    it("opens nothing on keyboard focus alone", async () => {
      vi.useFakeTimers();
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      fireEvent.focus(lockedRow());

      await vi.advanceTimersByTimeAsync(6000);
      expect(screen.queryByText("Gift registry")).toBeNull();
    });

    it("closes a card the pointer opened once the pointer has left it", async () => {
      vi.useFakeTimers();
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      const row = lockedRow();
      fireEvent.pointerEnter(row, { pointerType: "mouse" });
      await vi.advanceTimersByTimeAsync(3000);
      expect(lockedRow().getAttribute("aria-expanded")).toBe("true");

      fireEvent.pointerLeave(row, { pointerType: "mouse" });
      await vi.advanceTimersByTimeAsync(400);
      expect(lockedRow().getAttribute("aria-expanded")).toBe("false");
    });

    it("closes a previewed card when the row is pressed", async () => {
      vi.useFakeTimers();
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      const row = lockedRow();
      fireEvent.pointerEnter(row, { pointerType: "mouse" });
      await vi.advanceTimersByTimeAsync(3000);
      expect(lockedRow().getAttribute("aria-expanded")).toBe("true");

      fireEvent.click(row);
      expect(lockedRow().getAttribute("aria-expanded")).toBe("false");
    });

    it("keeps a card the pointer opened while the pointer is on the card", async () => {
      vi.useFakeTimers();
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      const row = lockedRow();
      fireEvent.pointerEnter(row, { pointerType: "mouse" });
      await vi.advanceTimersByTimeAsync(3000);
      const card = screen.getByRole("dialog", { name: "Gift registry" });

      fireEvent.pointerLeave(row, { pointerType: "mouse" });
      await vi.advanceTimersByTimeAsync(100);
      fireEvent.pointerEnter(card, { pointerType: "mouse" });
      await vi.advanceTimersByTimeAsync(2000);
      expect(lockedRow().getAttribute("aria-expanded")).toBe("true");
    });

    it("keeps a pressed card when the pointer leaves", async () => {
      vi.useFakeTimers();
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      const row = lockedRow();
      fireEvent.pointerEnter(row, { pointerType: "mouse" });
      fireEvent.click(row);
      fireEvent.pointerLeave(row, { pointerType: "mouse" });

      await vi.advanceTimersByTimeAsync(4000);
      expect(lockedRow().getAttribute("aria-expanded")).toBe("true");
    });

    it("opens nothing when the pointer leaves before the dwell is up", async () => {
      vi.useFakeTimers();
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      const row = lockedRow();
      fireEvent.pointerEnter(row, { pointerType: "mouse" });
      await vi.advanceTimersByTimeAsync(2000);
      fireEvent.pointerLeave(row, { pointerType: "mouse" });

      await vi.advanceTimersByTimeAsync(4000);
      expect(screen.queryByText("Gift registry")).toBeNull();
    });

    it("opens nothing for a touch pointer, which is why the click path exists", async () => {
      vi.useFakeTimers();
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      fireEvent.pointerEnter(lockedRow(), { pointerType: "touch" });

      await vi.advanceTimersByTimeAsync(6000);
      expect(screen.queryByText("Gift registry")).toBeNull();
    });

    it("closes the card on a second tap", async () => {
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      fireEvent.click(lockedRow());
      await screen.findByText("Gift registry");

      fireEvent.click(lockedRow());
      await waitFor(() => expect(lockedRow().getAttribute("aria-expanded")).toBe("false"));
    });

    it("locks the sheet's row too, and a tap there offers the upgrade", async () => {
      const onSelect = vi.fn();
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={onSelect}
        />
      ));
      fireEvent.click(screen.getByRole("button", { name: /^More, open wedding navigation$/ }));
      const sheet = await screen.findByRole("dialog", { name: /Wedding modules/i });

      const row = within(sheet).getByRole("button", { name: /Registry/ });
      expect(row.getAttribute("aria-label")).toBe("Registry — locked. Included with Gold.");
      expect(row.getAttribute("class")).toContain("text-text-faint");

      fireEvent.click(row);
      expect(onSelect).not.toHaveBeenCalled();
      expect(await screen.findByText("Gift registry")).toBeTruthy();
      expect(screen.getByRole("dialog", { name: /Wedding modules/i })).toBeTruthy();
    });

    it("opens nothing in the sheet for a resting pointer", async () => {
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      fireEvent.click(screen.getByRole("button", { name: /^More, open wedding navigation$/ }));
      const sheet = await screen.findByRole("dialog", { name: /Wedding modules/i });
      vi.useFakeTimers();
      const row = within(sheet).getByRole("button", { name: /Registry/ });
      fireEvent.pointerEnter(row, { pointerType: "mouse" });

      await vi.advanceTimersByTimeAsync(6000);
      expect(row.getAttribute("aria-expanded")).toBe("false");
    });

    it("unlocks the row when the tier rises, without a remount", () => {
      const [tier, setTier] = createSignal<Tier>("ivory");
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier={tier()}
          onSelect={vi.fn()}
        />
      ));
      expect(lockedRow().getAttribute("aria-label")).toContain("locked");

      setTier("gold");
      flush();
      const row = within(rail()).getByRole("button", { name: /Registry/ });
      expect(row.getAttribute("aria-label")).toBeNull();
      expect(row.getAttribute("title")).toBe("Your gift list and what has arrived");
    });

    it("locks only the modules the tier does not include", () => {
      const lockedOn = (tier: Tier) => {
        const { unmount } = render(() => (
          <ModuleSidebar
            weddingId="wed_test"
            weddingSlug="test-wedding"
            canManage={false}
            active="overview"
            tier={tier}
            onSelect={vi.fn()}
          />
        ));
        const locked = within(rail())
          .getAllByRole("button")
          .filter((b) => (b.getAttribute("aria-label") ?? "").includes("locked"))
          .map((b) => b.querySelector("[data-rail-label]")?.textContent);
        unmount();
        return locked;
      };
      expect(lockedOn("ivory")).toEqual([
        "Checklist",
        "Run sheet",
        "Budget",
        "Vendors",
        "Seating",
        "Registry",
      ]);
      expect(lockedOn("gold")).toEqual(["Vendors"]);
      expect(lockedOn("crimson")).toEqual([]);
    });

    it("names the plan on each locked row of the expanded rail, and only there", async () => {
      localStorage.removeItem(RAIL_PREFERENCE_KEY);
      render(() => (
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="test-wedding"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={vi.fn()}
        />
      ));
      const pills = () =>
        within(rail())
          .getAllByRole("button")
          .filter((b) => (b.getAttribute("aria-label") ?? "").includes("locked"))
          .map((b) => b.querySelector("[data-rail-plan-pill]")?.textContent ?? null);
      expect(pills()).toEqual(["Gold", "Gold", "Gold", "Crimson", "Gold", "Gold"]);
      expect(
        within(rail())
          .getByRole("button", { name: /^Vendors/ })
          .getAttribute("aria-label"),
      ).toBe("Vendors — locked. Included with Crimson.");
      fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
      flush();
      expect(pills().every((pill) => pill === null)).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
      flush();

      fireEvent.click(screen.getByRole("button", { name: /open wedding navigation/ }));
      const sheet = await screen.findByRole("dialog");
      const vendorsTile = within(sheet).getByRole("button", { name: /^Vendors/ });
      expect(vendorsTile.querySelector("[data-rail-plan-pill]")).toBeNull();
      expect(vendorsTile.querySelector("svg.absolute")).not.toBeNull();
    });

    describe("the counts on Guests, Checklist and Vendors", () => {
      beforeEach(() => localStorage.removeItem(RAIL_PREFERENCE_KEY));
      const COUNTS = {
        guests: { shown: "84/120", spoken: "84 of 120 replied" },
        checklist: { shown: "6 due", spoken: "6 tasks due within 14 days" },
        vendors: { shown: "3 to book", spoken: "3 vendors to book" },
      };
      const withCounts = (tier: Tier, shown: typeof COUNTS | Record<string, never> = COUNTS) =>
        render(() => (
          <ModuleSidebar
            weddingId="wed_test"
            weddingSlug="test-wedding"
            canManage={false}
            active="overview"
            tier={tier}
            counts={shown}
            onSelect={vi.fn()}
          />
        ));
      const names = () =>
        within(rail())
          .getAllByRole("button")
          .map((b) => b.textContent ?? "");

      it("says the count in the row's name, expanded and collapsed", () => {
        withCounts("crimson");
        const counted = [
          "Guests, 84 of 120 replied",
          "Checklist, 6 tasks due within 14 days",
          "Vendors, 3 vendors to book",
        ];
        for (const name of counted) {
          expect(within(rail()).getByRole("button", { name })).toBeTruthy();
        }
        fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
        flush();
        for (const name of counted) {
          expect(within(rail()).getByRole("button", { name })).toBeTruthy();
        }
      });

      it("shows the count on the expanded rail, and a dot in its place collapsed", () => {
        withCounts("crimson");
        const guests = within(rail()).getByRole("button", { name: /^Guests/ });
        expect(guests.querySelector("[data-rail-count]")?.textContent).toBe("84/120");
        expect(guests.querySelector("[data-rail-dot]")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
        flush();
        expect(guests.querySelector("[data-rail-count]")).toBeNull();
        expect(guests.querySelector("[data-rail-dot]")).not.toBeNull();
      });

      it("shows nothing on a row with no count", () => {
        withCounts("crimson", {});
        expect(within(rail()).getByRole("button", { name: "Guests" })).toBeTruthy();
        expect(rail().querySelector("[data-rail-count], [data-rail-dot]")).toBeNull();
      });

      it("shows no count on a locked row", () => {
        withCounts("ivory");
        const vendors = within(rail()).getByRole("button", { name: /^Vendors/ });
        expect(vendors.getAttribute("aria-label")).toBe("Vendors — locked. Included with Crimson.");
        expect(vendors.querySelector("[data-rail-count], [data-rail-dot]")).toBeNull();
        expect(names().some((name) => name.includes("6 due"))).toBe(false);
      });
    });

    describe("the wedding card", () => {
      beforeEach(() => localStorage.removeItem(RAIL_PREFERENCE_KEY));
      const DATED: RailCard = {
        date: { days: 142, text: "Saturday, 20 March 2027" },
        replies: { responded: 84, invited: 120 },
      };
      const onOpen = vi.fn();
      const mountCard = (card: RailCard | null, owner = true, active: Module = "guests") =>
        render(() => (
          <ModuleSidebar
            weddingId="wed_test"
            weddingSlug="test-wedding"
            canManage={owner}
            active={active}
            tier="crimson"
            card={card}
            setDateLink={owner ? { href: "#/date", onOpen } : undefined}
            onSelect={vi.fn()}
          />
        ));
      const group = () => within(rail()).queryByRole("group", { name: "Wedding date and replies" });
      const collapse = () => {
        fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
        flush();
      };

      it("says the days, the date and the replies, with the bar named by its count", () => {
        mountCard(DATED);
        expect(group()!.textContent).toBe("142 days to goSaturday, 20 March 202784 of 120 replied");
        const bar = within(group()!).getByRole("progressbar", { name: "84 of 120 replied" });
        expect(bar.getAttribute("aria-valuenow")).toBe("70");
        expect(within(group()!).queryByRole("link")).toBeNull();
      });

      it("collapses to the day count, still read whole", () => {
        mountCard(DATED);
        collapse();
        const drawn = [...group()!.querySelectorAll("[aria-hidden='true']")];
        expect(drawn.map((el) => el.textContent)).toEqual(["142", "days"]);
        expect(within(group()!).getByRole("img").getAttribute("aria-label")).toBe(
          "142 days to go. Saturday, 20 March 2027. 84 of 120 replied",
        );
      });

      it.each([
        [1, ["1", "day"]],
        [0, ["Today"]],
        [-1, ["1", "ago"]],
        [-400, ["400", "ago"]],
      ])("draws %i days on the collapsed tile as %j", (days, words) => {
        mountCard({ ...DATED, date: { days, text: "a day" } });
        collapse();
        const drawn = [...group()!.querySelectorAll("[aria-hidden='true']")];
        expect(drawn.map((el) => el.textContent)).toEqual(words);
      });

      it("keeps an owner's way to set the date, by the same name, collapsed too", () => {
        mountCard({ ...DATED, date: "unset" });
        for (const step of [() => {}, collapse]) {
          step();
          const link = within(group()!).getByRole("link", { name: "Set a date" });
          expect(link.getAttribute("href")).toBe("#/date");
          onOpen.mockClear();
          fireEvent.click(link);
          expect(onOpen).toHaveBeenCalledTimes(1);
          expect(group()!.textContent).toContain("84 of 120 replied");
        }
      });

      it("tells anyone else there is no date yet, with nothing to press", () => {
        mountCard({ ...DATED, date: "unset" }, false);
        expect(group()!.textContent).toContain("No date yet");
        expect(within(group()!).queryByRole("link")).toBeNull();
        collapse();
        expect(
          within(group()!).getByRole("img", { name: "No date yet. 84 of 120 replied" }),
        ).toBeTruthy();
        expect(within(group()!).queryByRole("link")).toBeNull();
      });

      it("has no bar while nobody is invited", () => {
        mountCard({ ...DATED, replies: null });
        expect(within(group()!).queryByRole("progressbar")).toBeNull();
        expect(group()!.textContent).not.toContain("replied");
      });

      it("reads the collapsed tile with nothing for what is missing", () => {
        mountCard({ ...DATED, date: "unset" }, false);
        collapse();
        const spoken = () => within(group()!).getByRole("img").getAttribute("aria-label");
        expect(spoken()).toBe("No date yet. 84 of 120 replied");
        cleanup();
        localStorage.removeItem(RAIL_PREFERENCE_KEY);
        mountCard({ date: { days: 0, text: "Saturday, 20 March 2027" }, replies: null });
        collapse();
        expect(spoken()).toBe("Today. Saturday, 20 March 2027");
      });

      it("drops the bar in place when the last invitation goes", () => {
        const [card, setCard] = createSignal<RailCard>(DATED);
        render(() => (
          <ModuleSidebar
            weddingId="wed_test"
            weddingSlug="test-wedding"
            canManage
            active="guests"
            tier="crimson"
            card={card()}
            onSelect={vi.fn()}
          />
        ));
        const drawn = group();
        setCard({ ...DATED, replies: null });
        flush();
        expect(group()).toBe(drawn);
        expect(within(drawn!).queryByRole("progressbar")).toBeNull();
        expect(drawn!.textContent).toBe("142 days to goSaturday, 20 March 2027");
      });

      it("draws no empty box when neither read gave anything", () => {
        mountCard({ date: null, replies: null });
        expect(group()).toBeNull();
      });

      it("draws no blank tile collapsed when only the replies are known", () => {
        mountCard({ ...DATED, date: null });
        expect(group()!.textContent).toBe("84 of 120 replied");
        collapse();
        expect(group()).toBeNull();
      });

      it("is not on the Overview, on the phone's bar or in its menu", async () => {
        mountCard(DATED, true, "overview");
        expect(group()).toBeNull();
        cleanup();
        mountCard(DATED);
        fireEvent.click(screen.getByRole("button", { name: /open wedding navigation$/ }));
        const sheet = await screen.findByRole("dialog", { name: /Wedding modules/i });
        expect(within(sheet).queryByText(/replied|to go/)).toBeNull();
        const bar = screen.getByRole("navigation", { name: "Main modules" });
        expect(bar.textContent).not.toMatch(/replied|to go/);
      });
    });

    describe("the rows the couple entered before it locked", () => {
      const asOwner = (tier: Tier = "ivory") =>
        render(() => (
          <ModuleSidebar
            weddingId="wed_test"
            weddingSlug="our-day"
            canManage
            active="overview"
            tier={tier}
            onSelect={vi.fn()}
          />
        ));
      const row = (name: RegExp) => within(rail()).getByRole("button", { name });
      const probes = () =>
        authFetch.mock.calls.filter(([url]) => String(url).endsWith("/module-rows"));

      it("asks nothing until an owner opens the card", () => {
        asOwner();
        expect(probes()).toHaveLength(0);
      });

      it("offers the budget as a CSV, with how many lines it holds", async () => {
        moduleRows = counts({ budgetLines: 2, tasks: 0 });
        asOwner();
        fireEvent.click(row(/^Budget/));

        expect(await screen.findByText("Your 2 budget lines are still here.")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Download as CSV" }));

        await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
        expect(downloadBlob.mock.calls[0]![0]).toBe("cire-budget-our-day.csv");
        expect(authFetch.mock.calls.map(([url]) => String(url))).toContainEqual(
          expect.stringMatching(/\/api\/organiser\/weddings\/wed_test\/budget\.csv$/),
        );
        expect(toast.success).toHaveBeenCalledWith("Budget downloaded");
      });

      it("offers the checklist as tasks.csv, and names one task as one", async () => {
        moduleRows = counts({ budgetLines: 0, tasks: 1 });
        asOwner();
        fireEvent.click(row(/^Checklist/));

        expect(await screen.findByText("Your 1 task is still here.")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Download as CSV" }));
        await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
        expect(downloadBlob.mock.calls[0]![0]).toBe("cire-tasks-our-day.csv");
      });

      it("offers nothing when the module holds no rows", async () => {
        moduleRows = counts({ budgetLines: 0, tasks: 5 });
        asOwner();
        fireEvent.click(row(/^Budget/));
        await waitFor(() => expect(moduleRowsAccessor("wed_test")()).not.toBeNull());
        expect(screen.queryByRole("button", { name: "Download as CSV" })).toBeNull();
        expect(screen.queryByText(/still here/)).toBeNull();
      });

      it("asks once for the wedding, however many cards open", async () => {
        moduleRows = counts({ budgetLines: 3, tasks: 4 });
        asOwner();
        fireEvent.click(row(/^Budget/));
        expect(await screen.findByText("Your 3 budget lines are still here.")).toBeTruthy();
        fireEvent.click(row(/^Checklist/));
        expect(await screen.findByText("Your 4 tasks are still here.")).toBeTruthy();
        expect(probes()).toHaveLength(1);
      });

      it("still offers the download when the count cannot be read", async () => {
        moduleRows = () => new Response(JSON.stringify({ error: "rate_limited" }), { status: 429 });
        asOwner();
        fireEvent.click(row(/^Budget/));
        expect(await screen.findByText("Anything in your budget is still here.")).toBeTruthy();
        expect(screen.getByRole("button", { name: "Download as CSV" })).toBeTruthy();
      });

      it("says so when the download fails, and saves nothing", async () => {
        moduleRows = counts({ budgetLines: 2, tasks: 0 });
        asOwner();
        fireEvent.click(row(/^Budget/));
        await screen.findByText("Your 2 budget lines are still here.");
        authFetch.mockImplementationOnce(
          async () => new Response(JSON.stringify({ error: "rate_limited" }), { status: 429 }),
        );
        fireEvent.click(screen.getByRole("button", { name: "Download as CSV" }));
        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith("Budget download failed. Try again."),
        );
        expect(downloadBlob).not.toHaveBeenCalled();
      });

      it("offers a co-host nothing and asks nothing", async () => {
        moduleRows = counts({ budgetLines: 2, tasks: 2 });
        render(() => (
          <ModuleSidebar
            weddingId="wed_test"
            weddingSlug="our-day"
            canManage={false}
            active="overview"
            tier="ivory"
            onSelect={vi.fn()}
          />
        ));
        fireEvent.click(row(/^Budget/));
        expect(await screen.findByText("Included with Gold")).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Download as CSV" })).toBeNull();
        expect(probes()).toHaveLength(0);
      });

      it("offers the download from the sheet's locked card too", async () => {
        moduleRows = counts({ budgetLines: 2 });
        asOwner();
        fireEvent.click(screen.getByRole("button", { name: /^More, open wedding navigation$/ }));
        const sheet = await screen.findByRole("dialog", { name: /Wedding modules/i });
        fireEvent.click(within(sheet).getByRole("button", { name: /^Budget/ }));

        expect(await screen.findByText("Your 2 budget lines are still here.")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Download as CSV" }));
        await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
        expect(downloadBlob.mock.calls[0]![0]).toBe("cire-budget-our-day.csv");
      });

      it("offers the gift log as gifts.csv on the Registry card", async () => {
        moduleRows = counts({ gifts: 3 });
        asOwner();
        fireEvent.click(lockedRow());
        expect(await screen.findByText("Your 3 gifts are still here.")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Download as CSV" }));
        await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
        expect(downloadBlob.mock.calls[0]![0]).toBe("cire-gifts-our-day.csv");
        expect(toast.success).toHaveBeenCalledWith("Gift log downloaded");
      });

      it("offers nothing on a card whose module has no export", async () => {
        moduleRows = counts({ budgetLines: 2, tasks: 2, gifts: 2 });
        asOwner("gold");
        fireEvent.click(row(/^Vendors/));
        expect(await screen.findByText("Included with Crimson")).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Download as CSV" })).toBeNull();
        expect(probes()).toHaveLength(0);
      });
    });
  });
});
