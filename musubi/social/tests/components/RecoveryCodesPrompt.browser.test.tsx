import { MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../src/App.css";

/**
 * The recovery-codes prompt's two controls on a phone, in a real browser: the
 * dismiss and "Go to Security settings" are 40px tall below `md`, the touch
 * floor (DESIGN.md §Responsive layout), and the dismiss is as wide. Layout
 * takes a browser; `RecoveryCodesPrompt.test.tsx` holds when it shows. The
 * prompt is shot in both schemes into `e2e-artifacts/musubi-profiles/`.
 */

vi.mock("../../src/lib/authClients", () => ({
  recoveryClient: {
    getRecoveryCodesStatus: () => Promise.resolve({ active: 0, total: 0, generatedAt: null }),
  },
}));

import { RecoveryCodesPrompt } from "../../src/components/RecoveryCodesPrompt";

/** Relative to this file: the repository's `e2e-artifacts/`. */
const SHOTS = "../../../../e2e-artifacts/musubi-profiles";

afterEach(() => {
  cleanup();
});

it("draws its dismiss and its link 40px tall at 390px", async () => {
  await page.viewport(390, 844);
  render(() => (
    <MemoryRouter>
      <Route path="*" component={() => <RecoveryCodesPrompt profileId="prof_1" />} />
    </MemoryRouter>
  ));
  const dismiss = await screen.findByRole("button", { name: "Dismiss" });
  const link = screen.getByRole("link", { name: "Go to Security settings" });
  expect(dismiss.getBoundingClientRect().height).toBe(40);
  expect(dismiss.getBoundingClientRect().width).toBe(40);
  expect(link.getBoundingClientRect().height).toBe(40);
  for (const theme of ["light", "dark"] as const) {
    document.documentElement.classList.toggle("dark", theme === "dark");
    await page.screenshot({ path: `${SHOTS}/recovery-prompt-390-${theme}.png` });
  }
  document.documentElement.classList.remove("dark");
});
