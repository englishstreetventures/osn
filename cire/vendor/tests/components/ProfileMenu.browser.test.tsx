import { contrastRatio, WCAG_TEXT_MIN } from "@cire/theme";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import ProfileMenu from "../../src/components/ProfileMenu";

const SESSION = {
  osnProfileId: "usr_fixture",
  displayName: "Acme Florals",
  handle: "acme",
  email: "hello@acme.test",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00.000Z",
} as const;

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-theme");
});

function composite(layers: readonly string[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function groundsUnder(el: Element): string[] {
  const layers: string[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    layers.unshift(getComputedStyle(node).backgroundColor);
  }
  return layers;
}

describe("the vendor's account menu", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`reads the build's version at ${WCAG_TEXT_MIN}:1 on the menu, ${theme}`, async () => {
      document.documentElement.setAttribute("data-theme", theme);
      render(() => <ProfileMenu session={SESSION} onSignOut={() => {}} />);
      const trigger = await screen.findByRole("button", { name: /account menu/i });
      fireEvent.pointerDown(trigger, { button: 0 });
      const open = await waitFor(() => screen.getByRole("menu"));
      await Promise.all(open.getAnimations().map((a) => a.finished));
      const line = screen.getByText(/^Version /);
      const under = composite(["#fff", ...groundsUnder(line)]);
      const ratio = contrastRatio(composite([under, getComputedStyle(line).color]), under)!;
      expect(ratio).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    });
  }
});

describe("the vendor's account menu on a 390px phone", () => {
  it("opens below its trigger as a popover inside the screen, and Escape hands focus back", async () => {
    await page.viewport(390, 844);
    render(() => (
      <div class="flex justify-end p-2">
        <ProfileMenu session={SESSION} onSignOut={() => {}} />
      </div>
    ));
    const trigger = await screen.findByRole("button", { name: /account menu/i });
    expect(trigger.hasAttribute("aria-haspopup")).toBe(true);
    await userEvent.click(trigger);
    const panel = await waitFor(() => screen.getByRole("menu"));
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await Promise.all(panel.getAnimations().map((a) => a.finished.catch(() => {})));
    const from = trigger.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(390);
    expect(box.top).toBeGreaterThanOrEqual(from.bottom);
    expect(box.top - from.bottom).toBeLessThanOrEqual(16);
    expect(box.bottom).toBeLessThan(844 - 16);
    expect(box.width).toBeLessThan(390 - 16);

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("menu")).toBeTruthy());
    await waitFor(() => expect(document.activeElement).not.toBe(trigger));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(document.activeElement).not.toBe(document.body);
  });
});
