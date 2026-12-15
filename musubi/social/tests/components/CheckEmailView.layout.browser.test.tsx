import { CheckEmailView } from "@osn/auth-ui/CheckEmailView";
import { Dialog } from "@shared/ui/ui/dialog";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/App.css";
import { ResponsiveDialogContent } from "../../src/components/ResponsiveDialogContent";

const LONG_EMAIL = "alexandria.whitfield-oduya.newsletters@mail.subdomain.example.com";

const PHONE = { width: 320, height: 640 };
const DESKTOP = { width: 1280, height: 800 };

const SHOTS = "__screenshots__/CheckEmailView.layout.browser.test.tsx";

afterEach(() => {
  cleanup();
});

async function atViewport({ width, height }: { width: number; height: number }) {
  const resized =
    innerWidth === width && innerHeight === height
      ? Promise.resolve()
      : new Promise<void>((resolve) =>
          window.addEventListener("resize", () => resolve(), { once: true }),
        );
  await page.viewport(width, height);
  await resized;
}

function nextFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function waitFill(): HTMLElement | null {
  return (
    screen
      .queryByRole("button", { name: /^Resend in/ })
      ?.querySelector<HTMLElement>('span[aria-hidden="true"]') ?? null
  );
}

async function settled() {
  await nextFrame();
  await nextFrame();
  await vi.waitFor(() => expect(document.querySelector("[data-starting-style]")).toBeNull());
  const fill = waitFill();
  await Promise.all(
    document
      .getAnimations()
      .filter((animation) => (animation.effect as KeyframeEffect | null)?.target !== fill)
      .map((animation) => animation.finished),
  );
  await document.fonts.ready;
}

async function mountInSheet(email: string, pairingCode?: string) {
  render(() => (
    <Dialog open onOpenChange={() => {}}>
      <ResponsiveDialogContent aria-label="Check your email">
        <div class="flex flex-col">
          <div class="flex flex-col gap-4 p-4">
            <CheckEmailView
              email={email}
              purpose="sign-up"
              status="waiting"
              pairingCode={pairingCode}
              onResend={() => {}}
              onChangeEmail={() => {}}
            />
          </div>
        </div>
      </ResponsiveDialogContent>
    </Dialog>
  ));
  await settled();

  const sheet = screen.getByRole("dialog");
  const view = screen.getByRole("heading", { level: 3 }).parentElement as HTMLElement;
  const resend = screen.getByRole("button", { name: /^Resend in/ });
  const changeEmail = screen.getByRole("button", { name: "Start again" });
  return { sheet, view, resend, changeEmail };
}

describe("CheckEmailView in musubi's auth sheet", () => {
  it("breaks a long address inside a 320px phone's column, so nothing scrolls sideways", async () => {
    await atViewport(PHONE);
    const { sheet, view } = await mountInSheet(LONG_EMAIL);

    expect(view.clientWidth).toBe(288);

    expect(view.scrollWidth).toBeLessThanOrEqual(view.clientWidth);
    expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(PHONE.width);

    const address = screen.getByText(LONG_EMAIL);
    const sentence = address.closest("p") as HTMLElement;
    expect(address.getBoundingClientRect().right).toBeLessThanOrEqual(
      sentence.getBoundingClientRect().right,
    );

    await page.screenshot({ path: `${SHOTS}/long-address-320.png` });
  });

  it("draws the countdown as one run of text on one line at 320px", async () => {
    await atViewport(PHONE);
    const { resend } = await mountInSheet(LONG_EMAIL);

    const label = resend.firstElementChild as HTMLElement;
    expect(label.textContent).toBe("Resend in 30s");
    expect(label.getClientRects()).toHaveLength(1);

    const walker = document.createTreeWalker(resend, NodeFilter.SHOW_TEXT);
    const pieces: DOMRect[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      pieces.push(range.getBoundingClientRect());
    }
    expect(pieces).toHaveLength(3);
    for (let i = 1; i < pieces.length; i++) {
      const before = pieces[i - 1] as DOMRect;
      const piece = pieces[i] as DOMRect;
      expect(Math.abs(piece.left - before.right)).toBeLessThanOrEqual(0.5);
      expect(piece.top).toBe(before.top);
    }

    await page.screenshot({ path: `${SHOTS}/countdown-320.png` });
  });

  it("draws the widest number inside a 320px phone's column, at 24px in tabular figures, its label hidden", async () => {
    await atViewport(PHONE);
    const { sheet, view } = await mountInSheet(LONG_EMAIL, "123456");

    expect(view.scrollWidth).toBeLessThanOrEqual(view.clientWidth);
    expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(PHONE.width);

    const digits = view.querySelector('span[translate="no"]') as HTMLElement;
    expect(digits.textContent).toBe("123456");
    const number = digits.parentElement as HTMLElement;

    const range = document.createRange();
    range.selectNodeContents(digits);
    expect(range.getBoundingClientRect().right).toBeLessThanOrEqual(
      view.getBoundingClientRect().right,
    );

    const style = getComputedStyle(number);
    expect(style.fontVariantNumeric).toContain("tabular-nums");
    expect(style.fontSize).toBe("24px");
    expect(style.lineHeight).toBe("30px");
    expect(style.fontWeight).toBe("500");

    const label = number.firstElementChild as HTMLElement;
    expect(label.textContent).toBe("Your number:");
    const box = label.getBoundingClientRect();
    expect([box.width, box.height]).toEqual([1, 1]);
    await expect
      .element(page.elementLocator(number))
      .toMatchAriaInlineSnapshot(`- paragraph: "Your number: 123456"`);

    await page.screenshot({ path: `${SHOTS}/pairing-code-320.png` });
  });

  it("draws both buttons 40px tall below md", async () => {
    await atViewport(PHONE);
    const { resend, changeEmail } = await mountInSheet(LONG_EMAIL);

    expect(resend.getBoundingClientRect().height).toBe(40);
    expect(changeEmail.getBoundingClientRect().height).toBe(40);
  });

  it("draws both buttons at Button's own 32px from md up", async () => {
    await atViewport(DESKTOP);
    const { resend, changeEmail } = await mountInSheet(LONG_EMAIL);

    expect(resend.getBoundingClientRect().height).toBe(32);
    expect(changeEmail.getBoundingClientRect().height).toBe(32);

    await page.screenshot({ path: `${SHOTS}/desktop-1280.png` });
  });

  for (const [frame, viewport] of [
    ["the phone sheet", PHONE],
    ["the centred dialog", DESKTOP],
    ["a frame that grows downward", { width: 390, height: 844 }],
  ] as const) {
    it(`keeps "Start again" out from under a tap aimed at Resend as the junk-mail line arrives, in ${frame}`, async () => {
      await atViewport(viewport);
      const view = () => (
        <div class="mx-auto max-w-sm px-4 py-8">
          <CheckEmailView
            email={LONG_EMAIL}
            purpose="sign-up"
            productName="Musubi"
            status="waiting"
            resendWaitSeconds={1}
            onResend={() => {}}
            onChangeEmail={() => {}}
          />
        </div>
      );
      render(() =>
        frame === "a frame that grows downward" ? (
          <main class="p-4">{view()}</main>
        ) : (
          <Dialog open onOpenChange={() => {}}>
            <ResponsiveDialogContent aria-label="Check your email">
              {view()}
            </ResponsiveDialogContent>
          </Dialog>
        ),
      );
      await settled();

      const resend = screen.getByRole("button", { name: /^Resend in/ });
      const box = resend.getBoundingClientRect();
      const aim = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      expect(screen.queryByText(/^Can't find it\?/)).toBeNull();

      await new Promise((resolve) => setTimeout(resolve, 1_200));
      await nextFrame();
      await nextFrame();
      const line = screen.getByText(/^Can't find it\?/);
      const changeEmail = screen.getByRole("button", { name: "Start again" });
      const hit = document.elementFromPoint(aim.x, aim.y);
      expect(hit).not.toBeNull();
      expect(changeEmail.contains(hit)).toBe(false);
      expect(line.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        screen.getByRole("button", { name: "Resend link" }).getBoundingClientRect().top,
      );

      await page.screenshot({ path: `${SHOTS}/junk-line-${viewport.width}.png` });
    });
  }
});

function drain(fill: HTMLElement): CSSTransition {
  const transitions = fill.getAnimations().filter((a) => a instanceof CSSTransition);
  expect(transitions).toHaveLength(1);
  const run = transitions[0] as CSSTransition;
  expect(run.transitionProperty).toBe("translate");
  return run;
}

async function progressAtUnlock(run: CSSTransition, waitMs: number): Promise<number> {
  await run.ready;
  const start = Number(run.startTime);
  const delay = Number(run.effect?.getTiming().delay ?? 0);
  return new Promise<number>((resolve) => {
    const watch = new MutationObserver(() => {
      if (!screen.queryByRole("button", { name: "Resend link" })) return;
      watch.disconnect();
      resolve((performance.now() - start - delay) / waitMs);
    });
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}

function paint(value: string): string {
  const probe = document.createElement("div");
  probe.style.backgroundColor = value;
  document.body.append(probe);
  const painted = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return painted;
}

async function mountWaiting(seconds: number, onResend: () => void | Promise<void> = () => {}) {
  const [sent, setSent] = createSignal(false);
  render(() => (
    <Dialog open onOpenChange={() => {}}>
      <ResponsiveDialogContent aria-label="Check your email">
        <div class="flex flex-col gap-4 p-4">
          <Show when={sent()} fallback={<p>Sending your link…</p>}>
            <CheckEmailView
              email="ada@example.com"
              purpose="sign-up"
              status="waiting"
              resendWaitSeconds={seconds}
              onResend={onResend}
              onChangeEmail={() => {}}
            />
          </Show>
        </div>
      </ResponsiveDialogContent>
    </Dialog>
  ));
  await settled();
  setSent(true);
  await settled();
}

describe("the fill that empties behind Resend's label over the wait", () => {
  afterEach(async () => {
    document.documentElement.classList.remove("dark");
    await commands.emulateMedia({ reducedMotion: "no-preference", forcedColors: "none" });
  });

  for (const [viewport, height] of [
    [PHONE, 40],
    [DESKTOP, 32],
  ] as const) {
    it(`starts full and empties at an even pace over the whole wait, behind the label, at ${viewport.width}px`, async () => {
      await atViewport(viewport);
      await mountWaiting(30);

      const resend = screen.getByRole("button", { name: "Resend in 30s" });
      const fill = waitFill() as HTMLElement;
      expect(resend.childElementCount).toBe(1);
      expect(fill.parentElement).toBe(resend.firstElementChild);
      expect(fill.textContent).toBe("");
      expect(resend.getBoundingClientRect().height).toBe(height);

      const run = drain(fill);
      const timing = run.effect?.getComputedTiming();
      expect(timing?.duration).toBe(30_000);
      expect(timing?.progress).toBeLessThan(0.02);
      expect(getComputedStyle(fill).transitionTimingFunction).toBe("linear");

      const style = getComputedStyle(fill);
      expect([fill.offsetWidth, fill.offsetHeight]).toEqual([resend.offsetWidth, height]);
      expect(style.zIndex).toBe("-10");
      expect(getComputedStyle(resend).isolation).toBe("isolate");
      expect(getComputedStyle(resend).overflow).toBe("clip");
      expect([style.borderRightWidth, style.borderRightStyle]).toEqual(["2px", "solid"]);

      run.pause();
      const delay = Number(run.effect?.getTiming().delay ?? 0);
      const button = resend.getBoundingClientRect();
      for (const [at, share] of [
        [1_000, 29 / 30],
        [15_000, 1 / 2],
        [29_000, 1 / 30],
      ] as const) {
        run.currentTime = at + delay;
        await nextFrame();
        expect(fill.getBoundingClientRect().right - button.left).toBeCloseTo(
          button.width * share,
          0,
        );
      }
      run.play();
    });
  }

  it("empties on the deadline, as the label reads Resend link, and is gone with the countdown", async () => {
    await atViewport(PHONE);
    await mountWaiting(2);
    const fill = waitFill() as HTMLElement;

    const progress = await progressAtUnlock(drain(fill), 2_000);
    expect(progress).toBeGreaterThan(0.9);
    expect(progress).toBeLessThan(1.1);
    expect(fill.isConnected).toBe(false);
    expect(waitFill()).toBeNull();
  });

  it("drains over the whole wait again after a Resend, from where the wait stands once the send ends", async () => {
    await atViewport(PHONE);
    let finishSend!: () => void;
    await mountWaiting(2, () => new Promise<void>((resolve) => (finishSend = resolve)));

    await expect
      .element(page.getByRole("button", { name: "Resend link" }), { timeout: 5_000 })
      .toBeInTheDocument();
    screen.getByRole("button", { name: "Resend link" }).click();
    await expect.element(page.getByRole("button", { name: "Sending…" })).toBeInTheDocument();
    const busy = screen.getByRole("button", { name: "Sending…" });
    expect(busy.getAnimations({ subtree: true }).filter((a) => a instanceof CSSTransition)).toEqual(
      [],
    );

    await new Promise((resolve) => setTimeout(resolve, 500));
    finishSend();
    await expect.element(page.getByRole("button", { name: /^Resend in/ })).toBeInTheDocument();

    const run = drain(waitFill() as HTMLElement);
    const timing = run.effect?.getComputedTiming();
    expect(timing?.duration).toBe(2_000);
    expect(timing?.progress).toBeGreaterThan(0.2);
    expect(timing?.progress).toBeLessThan(0.4);

    const progress = await progressAtUnlock(run, 2_000);
    expect(progress).toBeGreaterThan(0.9);
    expect(progress).toBeLessThan(1.1);
  });

  for (const theme of ["light", "dark"] as const) {
    for (const viewport of [PHONE, DESKTOP]) {
      it(`paints the ghost button's own fill, led by an edge in the faintest ink, in ${theme} at ${viewport.width}px`, async () => {
        if (theme === "dark") document.documentElement.classList.add("dark");
        await atViewport(viewport);
        await mountWaiting(4);

        const fill = waitFill() as HTMLElement;
        const style = getComputedStyle(fill);
        expect(style.display).not.toBe("none");
        expect(style.backgroundColor).toBe(paint("var(--ui-surface-sunk)"));
        expect(style.borderRightColor).toBe(paint("var(--ui-ink-tertiary)"));
        expect(style.backgroundColor).not.toBe(
          getComputedStyle(screen.getByRole("dialog")).backgroundColor,
        );

        const shot = new Set<string>();
        while (!screen.queryByRole("button", { name: "Resend link" })) {
          const seconds = screen
            .queryByRole("button", { name: /^Resend in \d+s$/ })
            ?.textContent?.match(/\d+/)?.[0];
          if (seconds && !shot.has(seconds)) {
            shot.add(seconds);
            await page.screenshot({
              path: `${SHOTS}/wait-fill-${theme}-${viewport.width}-${seconds}s.png`,
            });
          }
          await nextFrame();
        }
        expect(shot.has("4")).toBe(true);
        await page.screenshot({
          path: `${SHOTS}/wait-fill-${theme}-${viewport.width}-unlocked.png`,
        });
      });
    }
  }

  it("draws no fill under reduced motion, and the label still counts", async () => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    expect(matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
    await atViewport(PHONE);
    await mountWaiting(30);

    const resend = screen.getByRole("button", { name: "Resend in 30s" });
    const fill = waitFill() as HTMLElement;
    expect(getComputedStyle(fill).display).toBe("none");
    expect(fill.getAnimations()).toHaveLength(0);
    expect((resend.firstElementChild as HTMLElement).getClientRects()).toHaveLength(1);

    await page.screenshot({ path: `${SHOTS}/wait-fill-reduced-motion-320.png` });
  });

  it("draws no fill under forced colours, and the label stays on show", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    expect(matchMedia("(forced-colors: active)").matches).toBe(true);
    await atViewport(PHONE);
    await mountWaiting(30);

    const resend = screen.getByRole("button", { name: "Resend in 30s" });
    expect(getComputedStyle(waitFill() as HTMLElement).display).toBe("none");
    const label = resend.firstElementChild as HTMLElement;
    expect(label.getClientRects()).toHaveLength(1);
    expect(label.getBoundingClientRect().width).toBeGreaterThan(0);
    expect(getComputedStyle(label).color).not.toBe("rgba(0, 0, 0, 0)");

    await page.screenshot({ path: `${SHOTS}/wait-fill-forced-colours-320.png` });
  });
});
