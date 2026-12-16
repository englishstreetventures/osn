import { resetToasts, toast, Toaster } from "@shared/toast";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));
vi.mock("../../src/lib/touch-feedback", () => ({ haptic: () => {} }));

import ModuleSidebar from "../../src/components/ModuleSidebar";
import { __resetModuleRowsStore } from "../../src/lib/module-rows-store";
import { __resetUpgradeStore } from "../../src/lib/upgrade-store";

const shot = (name: string) => `__screenshots__/MenuSheet.toasts.browser.test.tsx/${name}.png`;

beforeAll(async () => {
  await import("../../src/components/MenuSheet");
});

beforeEach(() => {
  __resetModuleRowsStore();
  __resetUpgradeStore();
  authFetch.mockReset();
  authFetch.mockResolvedValue(new Response("{}", { status: 404 }));
});

afterEach(() => {
  cleanup();
  resetToasts();
});

function mount() {
  render(() => (
    <>
      <div class="@container/shell" style={{ width: "390px" }}>
        <ModuleSidebar
          weddingId="wed_test"
          weddingSlug="our-day"
          canManage={false}
          active="overview"
          tier="ivory"
          onSelect={() => {}}
        />
      </div>
      <Toaster position="bottom-right" topLayer />
    </>
  ));
}

function onTop(el: Element): boolean {
  const box = el.getBoundingClientRect();
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return hit !== null && el.contains(hit);
}

const toastOf = (text: string) =>
  screen.findByText(text).then((found) => found.closest<HTMLElement>(".ui-toast")!);

it("paints the organiser's toasts above the menu's scrim, shown before it opened or while it is open", async () => {
  await page.viewport(390, 844);
  mount();
  toast.success("Saved before", { duration: 60_000 });
  const before = await toastOf("Saved before");

  await userEvent.click(screen.getByRole("button", { name: /open wedding navigation$/ }));
  const sheet = await screen.findByRole("dialog", { name: "Wedding modules" });
  await expect.poll(() => sheet.hasAttribute("data-starting-style")).toBe(false);
  await Promise.all(sheet.getAnimations().map((run) => run.finished));

  expect(before.closest("[inert]")).toBeNull();
  expect(onTop(before), "the toast shown before the menu opened").toBe(true);

  toast.success("Saved while open", { duration: 60_000 });
  const during = await toastOf("Saved while open");
  expect(during.closest("[inert]")).toBeNull();
  expect(onTop(during), "the toast shown while the menu is open").toBe(true);
  await page.screenshot({ path: shot("toasts-over-menu-390") });
});
