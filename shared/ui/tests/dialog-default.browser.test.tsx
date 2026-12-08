import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "../src/ui/dialog";
import { frames, watchAnimations } from "./test-support/motion";

import "./test-support/tailwind.css";

const shot = (name: string) => `__screenshots__/dialog-default.browser.test.tsx/${name}.png`;

function settle() {
  for (const animation of document.getAnimations()) {
    if (animation.timeline instanceof DocumentTimeline) animation.finish();
  }
}

function readStyle(element: Element, names: Iterable<string> = []): Map<string, string> {
  const style = getComputedStyle(element);
  const out = new Map<string, string>();
  for (const name of [...Array.from(style), ...names]) out.set(name, style.getPropertyValue(name));
  return out;
}

function differences(ours: Map<string, string>, theirs: Map<string, string>) {
  const out: Record<string, string> = {};
  const names = [...new Set([...ours.keys(), ...theirs.keys()])];
  names.sort();
  for (const name of names) {
    const value = ours.get(name) ?? "";
    if (value !== (theirs.get(name) ?? "")) out[name] = value;
  }
  return out;
}

describe("DialogTitle with no weight token set", () => {
  it("computes the styles it computed before the token, beside a plain heading", async () => {
    render(() => (
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle data-testid="target" />
          {/* oxlint-disable-next-line jsx-a11y/heading-has-content -- a style baseline, never read out: empty so no height comes from a platform font. */}
          <h2 data-testid="plain" />
        </DialogContent>
      </Dialog>
    ));
    const target = await vi.waitFor(() => screen.getByTestId("target"));
    const plain = screen.getByTestId("plain");
    settle();
    const ours = readStyle(target);
    const dump = differences(ours, readStyle(plain, ours.keys()));

    expect(Object.keys(dump)).toContain("font-weight");
    expect(Object.keys(dump)).toContain("--tw-font-weight");
    expect(dump).toMatchSnapshot("computed style");
  });

  for (const width of [390, 1440] as const) {
    it(`sets the share sheet's title at 600 and 16.8px in the ink, at ${width}px`, async () => {
      await page.viewport(width, 800);
      render(() => (
        <Dialog defaultOpen>
          <DialogContent presentation="sheet">
            <DialogHeader>
              <DialogTitle>Share event</DialogTitle>
            </DialogHeader>
            <p class="p-4">A link anyone can open.</p>
          </DialogContent>
        </Dialog>
      ));
      const title = await vi.waitFor(() => screen.getByRole("heading", { name: "Share event" }));
      settle();
      await frames();
      await page.screenshot({ path: shot(`sheet-${width}`) });
      const style = getComputedStyle(title);
      expect(style.fontWeight).toBe("600");
      expect(style.fontSize).toBe("16.8px");
      expect(style.color).toBe("rgb(26, 26, 34)");
    });
  }
});

describe("Dialog's motion with no scale token set", () => {
  it("enters from 0.96 over 120ms and leaves to 0.98 over 80ms, both on one curve", async () => {
    render(() => (
      <Dialog>
        <DialogTrigger>Open dialog</DialogTrigger>
        <DialogContent>
          <DialogTitle>A dialog</DialogTitle>
        </DialogContent>
      </Dialog>
    ));
    const watch = watchAnimations();
    await userEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    const panel = await vi.waitFor(() => screen.getByRole("dialog"));
    await Promise.all(panel.getAnimations().map((a) => a.finished));
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 2000 });
    watch.stop();
    const on = (name: string) => watch.started.find((s) => s.target === panel && s.name === name);
    const curve = "cubic-bezier(0.22, 1, 0.36, 1)";
    expect(on("ui-enter"), "no entry animation").toMatchObject({
      duration: 120,
      easing: curve,
      enterScale: "0.96",
    });
    expect(on("ui-exit"), "no exit animation").toMatchObject({
      duration: 80,
      easing: curve,
      exitScale: "0.98",
    });
  });
});
