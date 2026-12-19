import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ShareEventButton } from "../../src/components/ShareEventButton";

import "../../src/app.css";

afterEach(() => cleanup());

it("opens the desktop share panel at its own 288px, over the house panel's width", async () => {
  await page.viewport(1280, 800);
  render(() => <ShareEventButton eventId="evt_1" eventTitle="Picnic" />);
  await userEvent.click(screen.getByRole("button", { name: "Share event" }));
  const panel = await vi.waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
    if (!el) throw new Error("no panel");
    return el;
  });
  await Promise.all(panel.getAnimations().map((a) => a.finished.catch(() => undefined)));
  expect(panel.getBoundingClientRect().width).toBe(288);
});
