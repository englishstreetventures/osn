/**
 * A locked module's upgrade, reached from the keyboard alone.
 *
 * The card a locked row opens is portalled to the end of `<body>`, so in the
 * document it sits nowhere near its row, and the sheet it opens from on a
 * phone is a modal with a focus trap. Whether Tab, Enter and Escape walk a
 * person from the row to "Upgrade to Gold", into the purchase dialog and back
 * is a property of real focus in a real engine: the unit tier can fire a
 * `focus` event at an element, but it has no Tab key, no `:focus-visible`
 * and no top layer.
 */

import { cleanup, render, screen, within } from "@solidjs/testing-library";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("@shared/toast", () => ({
  toast: { success: () => {}, error: () => {}, info: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: () => {} }));

import ModuleSidebar from "../../src/components/ModuleSidebar";
import { __resetModuleRowsStore } from "../../src/lib/module-rows-store";
import { __resetUpgradeStore } from "../../src/lib/upgrade-store";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  __resetModuleRowsStore();
  __resetUpgradeStore();
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: string) => {
    if (url.endsWith("/module-rows")) return json({ budgetLines: 3, tasks: 0, gifts: 0 });
    if (url.endsWith("/catalogue")) {
      return json({
        tier: "ivory",
        upgrades: [
          {
            tier: "gold",
            fromTier: "ivory",
            title: "Gold tier",
            blurb: "Your budget, checklist and gift registry.",
            amountMinor: 2900,
            currency: "AUD",
          },
        ],
      });
    }
    return new Response("{}", { status: 404 });
  });
});

afterEach(() => {
  // A `showModal()` dialog sits in the top layer and survives a render
  // cleanup; the next test would mount behind it with its page inert.
  for (const d of document.querySelectorAll("dialog[open]")) (d as HTMLDialogElement).close();
  cleanup();
});

/** Mount inside a `shell` container of an explicit width, as `ModuleShell` does. */
function mountAt(width: number, opts: { canManage?: boolean } = {}) {
  return render(() => (
    <div class="@container/shell" style={{ width: `${width}px` }}>
      <ModuleSidebar
        weddingId="wed_test"
        weddingSlug="our-day"
        canManage={opts.canManage ?? false}
        active="overview"
        tier="ivory"
        onSelect={() => {}}
      />
    </div>
  ));
}

/** Press Tab until `target` holds focus, as a person would; fail if it never does. */
async function tabTo(target: Element, limit = 12): Promise<void> {
  for (let i = 0; i < limit && document.activeElement !== target; i++) await userEvent.tab();
  expect(document.activeElement).toBe(target);
}

const focused = () => document.activeElement;
const upgradeButton = () => screen.queryByRole("button", { name: "Upgrade to Gold" });

/** An outline the browser actually paints, not just a declared one. */
function paintsOutline(el: Element): boolean {
  const style = getComputedStyle(el);
  return style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0;
}

describe("on the rail", () => {
  const rail = (container: HTMLElement) =>
    container.querySelector<HTMLElement>("nav[aria-label='Wedding modules']")!;
  const lockedRow = (container: HTMLElement, label: string) =>
    within(rail(container)).getByRole("button", { name: new RegExp(`^${label} — locked`) });

  it("moves focus from the locked row to a ringed, named Upgrade button on Enter", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");

    await tabTo(row);
    await userEvent.keyboard("{Enter}");

    await expect.poll(focused).toBe(upgradeButton());
    expect(upgradeButton()).not.toBeNull();
    expect(paintsOutline(upgradeButton()!)).toBe(true);
  });

  it("keeps the card after the row in the tab order, both ways", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());

    // Back to the row, and the card stays open for the way forward.
    await userEvent.tab({ shift: true });
    expect(focused()).toBe(row);
    expect(upgradeButton()).not.toBeNull();

    // Tab from the open row goes into the card, not past it.
    await userEvent.tab();
    expect(focused()).toBe(upgradeButton());

    // Tab from the card's last control goes on to the row after this one,
    // and the card goes.
    await userEvent.tab();
    expect(focused()).toBe(lockedRow(container, "Run sheet"));
    await expect.poll(upgradeButton).toBeNull();
  });

  it("reaches an owner's download after the upgrade, then the next row", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200, { canManage: true });
    const row = lockedRow(container, "Budget");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());
    const download = await screen.findByRole("button", { name: "Download as CSV" });

    await userEvent.tab();
    expect(focused()).toBe(download);

    await userEvent.tab();
    expect(focused()).toBe(lockedRow(container, "Vendors"));
  });

  it("closes the card on Escape and gives focus back to the row", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());

    await userEvent.keyboard("{Escape}");

    await expect.poll(upgradeButton).toBeNull();
    await expect.poll(focused).toBe(row);
  });

  it("opens the purchase dialog with focus on Cancel, and Escape comes back to the row", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());

    await userEvent.keyboard("{Enter}");

    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    // Cancel, not "Continue to payment": a held Enter must never reach Stripe.
    await expect.poll(focused).toBe(within(dialog).getByRole("button", { name: "Cancel" }));

    await userEvent.keyboard("{Escape}");

    await expect.poll(() => screen.queryByRole("dialog", { name: /upgrade: gold/i })).toBeNull();
    await expect.poll(focused).toBe(row);
  });

  it("gives focus back to the row when the dialog's Cancel is pressed", async () => {
    // Cancel holds focus when the dialog opens, so Enter on it is the likeliest
    // way out, and it closes the dialog from inside rather than natively.
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    await expect.poll(focused).toBe(upgradeButton());
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    await expect.poll(focused).toBe(within(dialog).getByRole("button", { name: "Cancel" }));

    await userEvent.keyboard("{Enter}");

    await expect.poll(() => screen.queryByRole("dialog", { name: /upgrade: gold/i })).toBeNull();
    await expect.poll(focused).toBe(row);
  });

  it("leaves focus where it was when a pointer's preview closes", async () => {
    // Kobalte hands focus to the trigger whenever a popover closes. For a card
    // the pointer only previewed, that would move keyboard focus onto a row
    // nobody pressed.
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    expect(focused()).toBe(document.body);

    await userEvent.hover(row);
    await expect.poll(upgradeButton, { timeout: 5000 }).not.toBeNull();
    await userEvent.unhover(row);

    await expect.poll(upgradeButton).toBeNull();
    await new Promise((done) => setTimeout(done, 100));
    expect(focused()).toBe(document.body);
  });

  it("keeps a card the pointer opened once the keyboard has gone into it", async () => {
    await page.viewport(1280, 900);
    const { container } = mountAt(1200);
    const row = lockedRow(container, "Checklist");
    await tabTo(row);

    // A pointer resting on the row opens the card without taking focus.
    await userEvent.hover(row);
    await expect.poll(upgradeButton, { timeout: 5000 }).not.toBeNull();
    expect(focused()).toBe(row);

    await userEvent.tab();
    expect(focused()).toBe(upgradeButton());

    // The pointer leaves. A card being used from the keyboard is not a
    // pointer's preview any more, so it stays, and focus with it.
    await userEvent.unhover(row);
    await new Promise((done) => setTimeout(done, 600));
    expect(upgradeButton()).not.toBeNull();
    expect(focused()).toBe(upgradeButton());
  });
});

describe("in the sheet", () => {
  // The sheet is `lazy()`. Cold, its chunk (the shared dialog and all it
  // imports) can take longer to load than the one-second wait for the sheet
  // on a loaded runner, so it is loaded here, inside the hook's own budget
  // (wiki/conventions/testing-patterns.md, "A `lazy()` component's first
  // render in a test").
  beforeAll(async () => {
    await import("../../src/components/MenuSheet");
  });
  const sheet = () => screen.getByRole("dialog", { name: "Wedding modules" });
  const sheetTrigger = () => screen.getByRole("button", { name: /open wedding navigation$/ });
  const lockedRow = (label: string) =>
    within(sheet()).getByRole("button", { name: new RegExp(`^${label} — locked`) });

  async function openSheetAndCard() {
    await page.viewport(414, 896);
    mountAt(375);
    await tabTo(sheetTrigger());
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Wedding modules" });
    const row = lockedRow("Checklist");
    await tabTo(row);
    await userEvent.keyboard("{Enter}");
    return row;
  }

  it("gives focus back to More when the menu closes, by Escape or by its ×", async () => {
    await page.viewport(414, 896);
    mountAt(375);
    const more = sheetTrigger();
    await tabTo(more);
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Wedding modules" });
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull();
    await expect.poll(focused).toBe(more);

    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Wedding modules" });
    await userEvent.click(within(sheet()).getByRole("button", { name: "Close modules" }));
    await expect.poll(() => screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull();
    await expect.poll(focused).toBe(more);
  });

  it("gives focus to the rail's open module when the shell widens with the menu open", async () => {
    await page.viewport(1280, 896);
    const { container } = mountAt(375);
    await tabTo(sheetTrigger());
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("dialog", { name: "Wedding modules" });
    // The shell grows past the rail breakpoint: the bar, More with it, goes.
    container.querySelector<HTMLElement>("div.\\@container\\/shell")!.style.width = "1100px";
    await expect.poll(() => screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull();
    const open = document.querySelector<HTMLElement>('[data-rail] [aria-current="page"]')!;
    await expect.poll(focused).toBe(open);
  });

  it("lets focus into the card past the sheet's focus trap", async () => {
    const row = await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());
    expect(paintsOutline(upgradeButton()!)).toBe(true);

    await userEvent.tab({ shift: true });
    expect(focused()).toBe(row);
    await userEvent.tab();
    expect(focused()).toBe(upgradeButton());
  });

  it("moves on from the card's last button to the next row in the sheet", async () => {
    // The sheet's own focus trap stands down while a card is open; the step
    // forward has to land on the next sheet row, not leave the modal.
    await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());

    await userEvent.tab();

    expect(focused()).toBe(lockedRow("Run sheet"));
    await expect.poll(upgradeButton).toBeNull();
    expect(sheet()).toBeTruthy();
  });

  it("closes only the card on Escape, leaving the sheet open on the row", async () => {
    const row = await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());

    await userEvent.keyboard("{Escape}");

    await expect.poll(upgradeButton).toBeNull();
    await expect.poll(focused).toBe(row);
    expect(sheet()).toBeTruthy();
  });

  it("hands the upgrade to the purchase dialog, and Escape returns to the sheet's trigger", async () => {
    await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());

    // The sheet hides everything outside itself from assistive tech, and lifts
    // that a frame after it closes. The dialog has to land outside what it
    // hid, or the moment its name and focused button are announced is the
    // moment they are hidden. Read where focus lands as it lands.
    let hiddenWhenFocused: Element | null | undefined;
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Element;
      if (target.textContent === "Cancel") {
        hiddenWhenFocused = target.closest('[aria-hidden="true"]');
      }
    };
    document.addEventListener("focusin", onFocusIn);
    await userEvent.keyboard("{Enter}");
    document.removeEventListener("focusin", onFocusIn);

    expect(hiddenWhenFocused).toBeNull();
    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    await expect.poll(focused).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    // The sheet plays its exit before it unmounts.
    await expect.poll(() => screen.queryByRole("dialog", { name: "Wedding modules" })).toBeNull();
    expect(focused()).toBe(within(dialog).getByRole("button", { name: "Cancel" }));

    await userEvent.keyboard("{Escape}");

    await expect.poll(() => screen.queryByRole("dialog", { name: /upgrade: gold/i })).toBeNull();
    await expect.poll(focused).toBe(sheetTrigger());
  });

  it("returns to the sheet's trigger when the dialog's Cancel is pressed", async () => {
    await openSheetAndCard();
    await expect.poll(focused).toBe(upgradeButton());
    await userEvent.keyboard("{Enter}");
    const dialog = await screen.findByRole("dialog", { name: /upgrade: gold/i });
    await expect.poll(focused).toBe(within(dialog).getByRole("button", { name: "Cancel" }));

    await userEvent.keyboard("{Enter}");

    await expect.poll(() => screen.queryByRole("dialog", { name: /upgrade: gold/i })).toBeNull();
    await expect.poll(focused).toBe(sheetTrigger());
  });
});
