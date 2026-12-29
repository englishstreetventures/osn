import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const LONG = "The Sharma and Okafor families' welcome dinner ".repeat(60).trim();
const UNBROKEN = "W".repeat(2_000);

vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: async () =>
      Response.json({
        imports: [
          {
            id: "chg_1",
            uploadedAt: 1_700_000_000_000,
            format: "json",
            status: "applied",
            kind: "editor",
            appliedAt: 1_700_000_000_500,
            revertedAt: null,
            revertable: true,
            scope: "events",
            summary: {
              eventUpdates: 1,
              eventCreates: 2,
              events: [
                { name: LONG, change: "added" },
                { name: "Brunch", change: "added" },
                { name: UNBROKEN, change: "changed" },
              ],
            },
          },
        ],
        nextCursor: null,
      }),
  }),
}));

import ChangeHistory from "../../src/components/ChangeHistory";
import { PanelShell } from "../test-support/panel-shell";

afterEach(cleanup);

function placeOf(text: string): DOMRect {
  const walk = document.createTreeWalker(screen.getByRole("listitem"), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode;
    const at = node.textContent!.indexOf(text);
    if (at === -1) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + text.length);
    return range.getBoundingClientRect();
  }
  throw new Error(`no text “${text}”`);
}

it.each([390, 1280])(
  "clips a name as long as the field takes, and keeps what happened to it, at %i",
  async (width) => {
    await page.viewport(width, 900);
    render(() => (
      <PanelShell>
        <ChangeHistory weddingId="wed_a" />
      </PanelShell>
    ));
    await userEvent.click(screen.getByText("Change history"));
    const row = await screen.findByRole("listitem");
    const box = row.getBoundingClientRect();

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    for (const name of [LONG, UNBROKEN]) {
      const shown = screen.getByText(name);
      expect(shown.scrollWidth).toBeGreaterThan(shown.clientWidth);
      expect(shown.getBoundingClientRect().height).toBeLessThan(40);
    }
    const brunch = screen.getByText("Brunch");
    expect(brunch.scrollWidth).toBeLessThanOrEqual(brunch.clientWidth);
    const updated = placeOf("updated");
    expect(updated.width).toBeGreaterThan(0);
    expect(updated.left).toBeGreaterThanOrEqual(box.left);
    expect(updated.right).toBeLessThanOrEqual(box.right);
    const revert = screen.getByRole("button", { name: "Revert" }).getBoundingClientRect();
    expect(revert.right).toBeLessThanOrEqual(box.right);
  },
);
