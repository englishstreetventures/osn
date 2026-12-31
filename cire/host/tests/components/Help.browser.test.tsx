import type { SendOutcome } from "@cire/ui/help/help-form";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({ authFetch, activeProfileId: () => "usr_1" }),
}));
vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  apiUrl: (path: string) => `https://api.test${path}`,
  isAuthExpired: () => false,
  redirectToLogin: () => {},
}));

import HelpDialog from "../../src/components/HelpDialog";
import { nextFrame } from "../test-support/bar-frames";
import { HELP_PLACE } from "../test-support/help";
import { renderOrganiserPage, routeFetch } from "../test-support/organiser-page";
import { resetViewCaches } from "../test-support/view-caches";

const SIZES = [
  [390, 844],
  [1280, 800],
] as const;

afterEach(() => {
  cleanup();
  authFetch.mockReset();
  resetViewCaches();
  document.documentElement.removeAttribute("style");
  window.scrollTo(0, 0);
});

const rect = (el: Element) => el.getBoundingClientRect();
// WARNING: hidden classic scrollbars leave the root's gutter in `clientWidth` and `innerWidth`; only the root's box is the page.
const pageWidth = () => rect(document.documentElement).width;
const isEnding = (motion: Animation) =>
  motion.timeline === document.timeline &&
  Number.isFinite(Number(motion.effect?.getComputedTiming().endTime));
const settled = async () => {
  await Promise.allSettled(
    document
      .getAnimations()
      .filter(isEnding)
      .map((motion) => motion.finished),
  );
  await nextFrame();
};

describe.each(SIZES)("Help at the foot of a page, at %i by %i", (width, height) => {
  const way = () => screen.getByRole("button", { name: "Help with this page" });

  async function open(module: "guests" | "settings", sub: string) {
    await page.viewport(width, height);
    routeFetch(authFetch, {});
    renderOrganiserPage({ module, sub, onHelp: () => {} });
    await waitFor(way);
    await settled();
  }

  it("stands under a hairline, 40px below what the page holds", async () => {
    await open("settings", "wedding");
    const foot = way().closest("footer")!;
    expect(rect(foot).top - rect(foot.previousElementSibling!).bottom).toBeCloseTo(40, 0);
    expect(getComputedStyle(foot).borderTopWidth).toBe("1px");
    expect(rect(way()).height).toBeGreaterThanOrEqual(24);
  });

  it("scrolls clear of the unsaved-changes bar, whose coming and going moves nothing", async () => {
    await open("guests", "edit");
    const add = (await screen.findAllByRole("button", { name: "Add household" }))[0]!;
    const panel = way().closest("footer")!.parentElement!;
    const room = () => Number.parseFloat(getComputedStyle(panel).paddingBottom);
    const rest = room();
    for (let i = 0; i < 4; i++) add.click();
    const discard = await screen.findByRole("button", { name: "Discard changes" });
    await settled();
    const bar = discard.closest(".fixed")!;
    expect(room()).toBe(rest);
    window.scrollTo(0, document.documentElement.scrollHeight);
    await nextFrame();
    expect(rect(way()).bottom).toBeLessThanOrEqual(rect(bar).top);
    discard.click();
    await nextFrame();
    expect(room()).toBe(rest);
  });

  it("is on the screen, clear of the bar, when focus reaches it", async () => {
    await open("guests", "edit");
    const add = (await screen.findAllByRole("button", { name: "Add household" }))[0]!;
    for (let i = 0; i < 4; i++) add.click();
    const discard = await screen.findByRole("button", { name: "Discard changes" });
    await settled();
    window.scrollBy(0, rect(way()).bottom - (innerHeight - 4));
    await nextFrame();
    const top = () => rect(discard.closest(".fixed")!).top;
    expect(rect(way()).bottom).toBeGreaterThan(top());
    way().focus();
    await nextFrame();
    await nextFrame();
    const box = rect(way());
    expect(box.bottom).toBeLessThanOrEqual(top());
    expect(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)).toBe(
      way(),
    );
  });
});

describe.each(SIZES)("the form over a page, at %i by %i", (width, height) => {
  const title = () => screen.getByRole("heading", { name: "Ask for help" });
  const cross = () => screen.getByRole("button", { name: "Close" });

  async function open(windowHeight: number = height) {
    await page.viewport(width, windowHeight);
    const [isOpen, setOpen] = createSignal(true);
    const send = async (): Promise<SendOutcome> => ({ ok: true, reference: "CS-7K4M2Q" });
    render(() => (
      <div class="chrome-scope">
        <HelpDialog
          open={isOpen()}
          place={{ ...HELP_PLACE, reason: "plan_full" }}
          send={send}
          onClose={() => setOpen(false)}
        />
      </div>
    ));
    await screen.findByRole("dialog");
    await settled();
    return async () => {
      setOpen(true);
      flush();
      await screen.findByRole("dialog");
      await settled();
    };
  }

  it("stands 7.5% from the window's top, centred on the page and no wider than 32rem", async () => {
    await open();
    const box = rect(screen.getByRole("dialog"));
    expect(box.top).toBeCloseTo(height * 0.075, 0);
    expect(box.width).toBeLessThanOrEqual(512);
    expect(box.width).toBeGreaterThan(Math.min(pageWidth() - 48, 511));
    expect(Math.abs(box.left - (pageWidth() - box.right))).toBeLessThanOrEqual(1);
  });

  it("puts focus on its title each time it opens", async () => {
    const reopen = await open();
    expect(document.activeElement).toBe(title());
    await userEvent.click(cross());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await reopen();
    expect(document.activeElement).toBe(title());
  });

  it("keeps its title and its cross in place while the form scrolls under them", async () => {
    await open(320);
    const size = rect(cross());
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(24);
    const place = [rect(title()).top, size.top];
    screen.getByRole("button", { name: "Send" }).focus();
    await nextFrame();
    await nextFrame();
    const scroller = title().closest("[role='dialog'], dialog")!.querySelector(".overflow-y-auto")!;
    expect(scroller.scrollTop).toBeGreaterThan(0);
    expect([rect(title()).top, rect(cross()).top]).toEqual(place);
    const at = rect(cross());
    expect(
      cross().contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)),
    ).toBe(true);
  });
});
