import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import {
  chromium,
  devices,
  errors as playwrightErrors,
  type BrowserContext,
  type Page,
} from "@playwright/test";

import { resolveChromium } from "../../src/chromium";
import { CIRE_ORGANISER, ORIGINS, SCREENSHOT_DIR } from "../../src/config";
import { expect, NO_HTML_IN_CANVAS, test, type Flow } from "../support/fixtures";

const SHOTS = resolve(SCREENSHOT_DIR, "cire-invite-envelope");
const INVITE = `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_ORGANISER.envelope.slug}`;
const PLAIN = `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_ORGANISER.envelope.plainSlug}`;
const NO_ENVELOPE = `${ORIGINS.cireInvites}/cire/invite?slug=${CIRE_ORGANISER.envelope.noneSlug}`;
const HERO_IMAGE = `**/api/invite/${CIRE_ORGANISER.envelope.slug}/image/hero*`;
const SCENE_MODULE = "**/cire/envelope/src/scene.ts*";
const PHONE = { ...devices["Pixel 7"], deviceScaleFactor: 2 };
const OVERLAY = "[data-envelope-overlay]";
const SEEN_PREFIX = "cire:envelope:";
const HANDOVER_TOLERANCE = 0.005;
const HANDOVER_MEAN = 2;
const DESK = { width: 800, height: 500 };
const FRAME_MS = 16;
const OPENING_STEP_MS = 80;
const TIMED_STEP_MS = 25;
const ARRIVAL_MS = 2400;
const LONG_STEP_MS = 800;
const SEAL_MOVED_PX = 0.25;
const FLOAT_STEP_MS = 64;
const SMALL = { width: 206, height: 420 };

type Colour = readonly [red: number, green: number, blue: number];
interface Sight {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly across?: number;
  readonly looks: (colour: Colour) => boolean;
}

const isPaper = (colour: Colour) => Math.min(...colour) > 190;
const isShaded = (colour: Colour) => Math.min(...colour) > 110 && Math.max(...colour) < 210;
const isWax = ([red, green, blue]: Colour) => red > 60 && red > 2 * Math.max(green, blue);
const isLining = (colour: Colour) =>
  Math.min(...colour) > 30 && Math.max(...colour) < 110 && colour[1] >= colour[0];
const isCard = (colour: Colour) => !isLining(colour) && !isPaper(colour);

const sealedSights = (height: number): readonly Sight[] => [
  { name: "the seal is red wax", x: 206, y: Math.round(height * 0.5), looks: isWax },
  { name: "the envelope is pale paper", x: 80, y: Math.round(height * 0.56), looks: isPaper },
];
const OPENING_SHOTS: readonly {
  readonly at: number;
  readonly phase: string;
  readonly sights: readonly Sight[];
}[] = [
  {
    at: 760,
    phase: "flap",
    sights: [
      { name: "the open flap is lined", x: 200, y: 400, looks: isLining },
      { name: "the front of the pocket is lit", x: 72, y: 600, looks: isPaper },
    ],
  },
  {
    at: 1000,
    phase: "slide",
    sights: [
      { name: "the card stands in the mouth of the pocket", x: 200, y: 440, looks: isCard },
      { name: "the front of the pocket is lit", x: 72, y: 760, looks: isPaper },
    ],
  },
  {
    at: 1200,
    phase: "fill",
    sights: [
      { name: "the emptied envelope is lined", x: 200, y: 760, looks: isLining },
      { name: "it has sunk below the card", x: 56, y: 824, looks: isPaper },
    ],
  },
];
const BACKDROP_WAIT_MS = 1500;
const OVERLAY_STEP_CAP_MS = 500;
const CLOCK_STEP_WAIT_MS = 100;
const ARMED_STEP_CAP_MS = 2500;

let bundled: string | undefined;
try {
  bundled = chromium.executablePath();
} catch {
  bundled = undefined;
}

test.use({
  envelope: true,
  ...PHONE,
  launchOptions: {
    executablePath: resolveChromium(process.env, bundled),
    args: ["--enable-blink-features=CanvasDrawElement"],
  },
});

async function envelopeState(page: Page) {
  return page.evaluate((prefix) => {
    const root = document.documentElement;
    const overlay = document.querySelector<HTMLElement>("[data-envelope-overlay]");
    const flags = Object.keys(localStorage).filter((k) => k.startsWith(prefix));
    return {
      state: root.getAttribute("data-envelope"),
      capable: root.hasAttribute("data-envelope-capable"),
      key: root.getAttribute("data-envelope-key"),
      frame: root.getAttribute("data-frame"),
      backdrop:
        document.querySelector("[data-edge-hero]")?.getAttribute("data-hero-backdrop") ?? null,
      overlay: overlay !== null,
      phase: overlay?.dataset["phase"] ?? null,
      breakStyle: overlay?.getAttribute("data-envelope-break") ?? null,
      seen:
        flags.length === 1 ? localStorage.getItem(flags[0]!) : flags.length === 0 ? null : "many",
    };
  }, SEEN_PREFIX);
}

async function focusOnHero(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement?.matches("[data-edge-hero]") ?? false);
}

async function shownCropLayers(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLImageElement>('img[aria-hidden="true"].object-cover')]
      .filter((img) => getComputedStyle(img).display !== "none")
      .map((img) => {
        const style = getComputedStyle(img);
        const breakpoint = img.classList.contains("md:hidden") ? "narrow" : "wide";
        return `${breakpoint} ${style.transitionProperty} ${style.transitionDuration}`;
      }),
  );
}

const HIDE_DEV_TOOLBAR = `document.addEventListener("DOMContentLoaded", () => {
  const style = document.createElement("style");
  style.textContent = "astro-dev-toolbar{display:none!important}";
  document.head.append(style);
});`;

function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${message.text()} @ ${message.location().url}`);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function countHeroDownloads(context: BrowserContext, page: Page): Promise<() => number> {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  const hero = new Set<string>();
  let downloads = 0;
  cdp.on("Network.requestWillBeSent", (event) => {
    if (event.request.url.includes(`/api/invite/${CIRE_ORGANISER.envelope.slug}/image/hero`)) {
      hero.add(event.requestId);
    }
  });
  cdp.on("Network.loadingFinished", (event) => {
    if (hero.has(event.requestId) && event.encodedDataLength > 0) downloads++;
  });
  return () => downloads;
}

async function rejectConsent(page: Page): Promise<void> {
  const prompt = page.getByRole("dialog", { name: "Privacy choices" });
  await expect(prompt).toBeVisible({ timeout: 60_000 });
  await prompt.getByRole("button", { name: "Reject all" }).click();
  await expect(prompt).toBeHidden();
}

async function waitForState(page: Page, state: string | null): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute("data-envelope")), {
      timeout: 30_000,
    })
    .toBe(state);
}

async function pauseClock(page: Page): Promise<void> {
  const now = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(now);
  await page.clock.pauseAt(now + 16);
  const paused = await page.evaluate(() => performance.now());
  await page.clock.setSystemTime(now + 16);
  expect(
    await page.evaluate(() => performance.now()),
    "the page clock holds still once paused",
  ).toBe(paused);
}

async function stepClockUntil(
  page: Page,
  selector: string,
  { stepMs, capMs, missed }: { stepMs: number; capMs: number; missed: string },
): Promise<void> {
  const wanted = page.locator(selector);
  for (let stepped = 0; ; stepped += stepMs) {
    const attached = await wanted.waitFor({ state: "attached", timeout: CLOCK_STEP_WAIT_MS }).then(
      () => true,
      (error: unknown) => {
        if (error instanceof playwrightErrors.TimeoutError) return false;
        throw error;
      },
    );
    if (attached) return;
    if (stepped >= capMs) {
      throw new Error(
        `${missed}: the paused clock was stepped ${capMs} ms, ${stepMs} ms at a time`,
      );
    }
    await finishDrawing(page);
    await page.clock.runFor(stepMs);
  }
}

const stepClockUntilOverlay = (page: Page) =>
  stepClockUntil(page, OVERLAY, {
    stepMs: 1,
    capMs: OVERLAY_STEP_CAP_MS,
    missed: `the overlay never attached, and the hero's ${BACKDROP_WAIT_MS} ms backdrop fallback must not fire first`,
  });

const stepClockUntilArmed = (page: Page) =>
  stepClockUntil(page, `${OVERLAY}[data-armed]`, {
    stepMs: FRAME_MS,
    capMs: ARMED_STEP_CAP_MS,
    missed: "the envelope was not armed",
  });

async function alignToFrame(page: Page): Promise<void> {
  const past = await page.evaluate((frame) => performance.now() % frame, FRAME_MS);
  await page.clock.runFor(Math.max(1, Math.round(FRAME_MS - past)));
}

async function advance(page: Page, ms: number, stepMs = OPENING_STEP_MS): Promise<void> {
  await page.clock.runFor(FRAME_MS);
  for (let left = ms - FRAME_MS; left > 0; left -= stepMs) {
    await page.clock.fastForward(Math.min(stepMs, left));
  }
}

async function finishDrawing(page: Page): Promise<void> {
  await page.evaluate(() => {
    const gl = document
      .querySelector<HTMLCanvasElement>('[data-envelope-overlay][data-state="shown"] canvas')
      ?.getContext("webgl2");
    gl?.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  });
}

async function floatFor(page: Page, ms: number, stepMs = FLOAT_STEP_MS): Promise<void> {
  await finishDrawing(page);
  await page.clock.runFor(FRAME_MS);
  for (let left = ms - FRAME_MS; left > 0; left -= stepMs) {
    await finishDrawing(page);
    await page.clock.fastForward(Math.min(stepMs, left));
  }
}

async function cardIsPainted(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((painted) => {
        const canvas = document.querySelector<HTMLCanvasElement & { requestPaint(): void }>(
          "[data-envelope-overlay] canvas",
        )!;
        canvas.addEventListener("paint", () => painted(), { once: true });
        canvas.requestPaint();
      }),
  );
}

async function sealCentre(page: Page): Promise<{ x: number; y: number }> {
  const shot = await page.screenshot();
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    let [count, x, y] = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! <= 60 || data[i]! <= 2 * Math.max(data[i + 1]!, data[i + 2]!)) continue;
      count++;
      x += (i / 4) % bitmap.width;
      y += Math.floor(i / 4 / bitmap.width);
    }
    if (count === 0) throw new Error("no wax on the screen");
    const scale = bitmap.width / innerWidth;
    return { x: x / count / scale, y: y / count / scale };
  }, shot.toString("base64"));
}

async function sealMoves(page: Page, wait: () => Promise<void>): Promise<boolean> {
  const before = await sealCentre(page);
  await wait();
  const after = await sealCentre(page);
  return Math.hypot(after.x - before.x, after.y - before.y) > SEAL_MOVED_PX;
}

async function captureLastFrame(page: Page): Promise<void> {
  await page.evaluate(() => {
    new MutationObserver((_records, observer) => {
      if (document.documentElement.getAttribute("data-envelope") !== "open") return;
      observer.disconnect();
      const canvas = document.querySelector<HTMLCanvasElement>("[data-envelope-overlay] canvas");
      (window as unknown as { lastFrame: string }).lastFrame = canvas?.toDataURL("image/png") ?? "";
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-envelope"] });
  });
}

async function handoverMatches(page: Page, shot: Buffer): Promise<boolean> {
  const { differing, mean } = await handoverDifference(page, shot);
  const matches = differing < HANDOVER_TOLERANCE && mean < HANDOVER_MEAN;
  expect(
    matches,
    `the last frame and the hero: ${differing.toFixed(4)} of pixels differ (limit ${HANDOVER_TOLERANCE}), by ${mean.toFixed(2)} on average (limit ${HANDOVER_MEAN})`,
  ).toBe(true);
  return matches;
}

async function checkSights(
  flow: Flow,
  page: Page,
  input: { prefix: string; shot: Buffer; sights: readonly Sight[] },
): Promise<void> {
  const colours = await page.evaluate(
    async ({ base64, points }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      const scale = bitmap.width / innerWidth;
      return points.map(({ x, y, across }) => {
        const side = Math.round(across * scale);
        const { data } = ctx.getImageData(x * scale - side / 2, y * scale - side / 2, side, side);
        const mean = (channel: number) => {
          let total = 0;
          for (let i = channel; i < data.length; i += 4) total += data[i]!;
          return Math.round(total / (data.length / 4));
        };
        return [mean(0), mean(1), mean(2)] as const;
      });
    },
    {
      base64: input.shot.toString("base64"),
      points: input.sights.map(({ x, y, across = 12 }) => ({ x, y, across })),
    },
  );
  input.sights.forEach((sight, index) => {
    const colour = colours[index]!;
    const seen = sight.looks(colour);
    expect(
      seen,
      `${input.prefix}: ${sight.name}, but ${sight.x},${sight.y} is ${colour.join(" ")}`,
    ).toBe(true);
    flow.check(`${input.prefix}: ${sight.name}`, true, seen);
  });
}

async function bufferFits(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      await page.clock.runFor(16);
      return page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>("[data-envelope-overlay] canvas");
        return canvas?.height === Math.floor(innerHeight * devicePixelRatio);
      });
    })
    .toBe(true);
}

async function handoverDifference(
  page: Page,
  shot: Buffer,
): Promise<{ differing: number; mean: number }> {
  return page.evaluate(
    async (input) => {
      const lastFrame = (window as unknown as { lastFrame?: string }).lastFrame;
      const decode = async (base64: string) => {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        return createImageBitmap(new Blob([bytes], { type: "image/png" }));
      };
      if (!lastFrame) return { differing: 1, mean: 255 };
      const [frame, shown] = await Promise.all([
        decode(lastFrame.split(",")[1]!),
        decode(input.shot),
      ]);
      const pixels = (bitmap: ImageBitmap) => {
        const canvas = new OffscreenCanvas(shown.width, shown.height);
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0, shown.width, shown.height);
        return ctx.getImageData(0, 0, shown.width, shown.height).data;
      };
      const a = pixels(frame);
      const b = pixels(shown);
      let differing = 0;
      let total = 0;
      for (let i = 0; i < a.length; i += 4) {
        const d = Math.max(
          Math.abs(a[i]! - b[i]!),
          Math.abs(a[i + 1]! - b[i + 1]!),
          Math.abs(a[i + 2]! - b[i + 2]!),
        );
        if (d > 16) differing++;
        total += d;
      }
      const count = a.length / 4;
      return { differing: differing / count, mean: total / count };
    },
    { shot: shot.toString("base64") },
  );
}

async function playOpening(
  flow: Flow,
  page: Page,
  input: { style: string; how: "tap" | "enter"; midMs: number; shot: string },
): Promise<void> {
  await expect(page.locator(`${OVERLAY}[data-armed]`)).toBeAttached();
  await captureLastFrame(page);
  await pauseClock(page);
  await alignToFrame(page);
  await floatFor(page, ARRIVAL_MS, LONG_STEP_MS);
  if (input.how === "tap") await page.locator(`${OVERLAY} button`).tap();
  else await page.keyboard.press("Enter");
  await advance(page, input.midMs);
  const mid = await envelopeState(page);
  flow.check(`${input.style}: the seal breaks`, "breaking", mid.phase ?? "none");
  flow.check(
    `${input.style}: the scene draws the ${input.style} break`,
    input.style,
    mid.breakStyle ?? "none",
  );
  if (input.how === "enter") {
    flow.check(
      `${input.style}: the button keeps its focus ring while it takes keys`,
      true,
      await page.evaluate(() => {
        const button = document.querySelector("[data-envelope-overlay] button");
        return (
          button !== null &&
          button === document.activeElement &&
          button.matches(":focus-visible") &&
          getComputedStyle(button).outlineStyle === "solid"
        );
      }),
    );
  }
  await page.screenshot({ path: resolve(SHOTS, input.shot) });
  let elapsed = input.midMs;
  for (const { at, phase, sights } of OPENING_SHOTS) {
    await advance(page, at - elapsed);
    elapsed = at;
    flow.check(
      `${input.style}: ${at} ms in, the opening is in its ${phase} phase`,
      phase,
      (await envelopeState(page)).phase ?? "none",
    );
    const shot = await page.screenshot({
      path: resolve(SHOTS, input.shot.replace(".png", `-${phase}.png`)),
    });
    await checkSights(flow, page, { prefix: `${input.style}, ${at} ms in`, shot, sights });
  }
  await advance(page, 3000 - elapsed);
  flow.check(
    `${input.style}: lands within 3000 ms at rate 1`,
    "open",
    (await envelopeState(page)).state ?? "none",
  );
  await expect(page.locator(OVERLAY)).toHaveCount(0);
  flow.check(`${input.style}: focus moves to the top of the page`, true, await focusOnHero(page));
  await page.clock.resume();
  const shot = await page.screenshot();
  flow.check(
    `${input.style}: the last frame matches the hero beneath it`,
    true,
    await handoverMatches(page, shot),
  );
}

async function newPhonePage(
  flow: Flow,
  browser: import("@playwright/test").Browser,
  options: Parameters<import("@playwright/test").Browser["newContext"]>[0] = {},
): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await browser.newContext({ ...PHONE, deviceScaleFactor: 1, ...options });
  await context.addInitScript(HIDE_DEV_TOOLBAR);
  const page = await flow.newPage(context);
  return { context, page, errors: consoleErrors(page) };
}

async function holdRequests(page: Page, glob: string) {
  let release: () => void = () => {};
  let held = Promise.resolve();
  const hold = {
    url: "",
    arm() {
      held = new Promise<void>((resolveHeld) => {
        release = resolveHeld;
      });
      hold.url = "";
    },
    release: () => release(),
  };
  hold.arm();
  await page.route(glob, async (route) => {
    hold.url = route.request().url();
    await held;
    await route.continue();
  });
  return hold;
}

async function finishHeldModule(page: Page, url: string): Promise<void> {
  await page.evaluate(async (moduleUrl) => {
    await import(moduleUrl);
    return true;
  }, url);
  await page.clock.runFor(100);
}

test("cire-invite-envelope", async ({ page, context, browser, flow }) => {
  test.slow();
  mkdirSync(SHOTS, { recursive: true });
  await context.addInitScript(HIDE_DEV_TOOLBAR);
  const errors = consoleErrors(page);
  const heroDownloads = await countHeroDownloads(context, page);

  await flow.step("warm the dev server's scene modules", async () => {
    const warm = await newPhonePage(flow, browser);
    for (const invite of [INVITE, PLAIN]) {
      await warm.page.goto(`${invite}&envelope=1`);
      await expect
        .poll(
          () => warm.page.evaluate(() => document.documentElement.getAttribute("data-envelope")),
          {
            timeout: 90_000,
          },
        )
        .not.toBe("sealed");
    }
    await warm.context.close();
  });

  await flow.step("a first visit is sealed, behind the consent prompt", async () => {
    await page.goto(`${INVITE}&envelope-break=split`);
    await waitForState(page, "ready");
    const state = await envelopeState(page);
    flow.check("the browser can play the opening", true, state.capable);
    flow.check("the server gave a hashed key", true, /^[0-9a-f]{64}$/.test(state.key ?? ""));
    flow.check("the key holds no part of the slug", false, (state.key ?? "").includes("envelope"));
    flow.check("the envelope wedding renders the classic pack", "classic", state.frame ?? "none");
    flow.check("the hero's image loaded", "loaded", state.backdrop ?? "none");
    flow.check("the hero image is downloaded once", 1, heroDownloads());
    flow.check(
      "waits for the consent answer",
      false,
      (await page.locator(`${OVERLAY}[data-armed]`).count()) > 0,
    );
    await page.locator(`${OVERLAY} button`).dispatchEvent("click");
    flow.check(
      "a tap before the answer does nothing",
      "sealed",
      (await envelopeState(page)).phase ?? "none",
    );
    await rejectConsent(page);
    await expect(page.locator(`${OVERLAY}[data-armed]`)).toBeAttached();
    flow.check(
      "the overlay covers the hero",
      true,
      await page.evaluate(() => {
        const hit = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        return hit?.closest("[data-envelope-overlay]") !== null;
      }),
    );
    flow.check(
      "the overlay's button has focus",
      true,
      await page.evaluate(
        () => document.activeElement?.closest("[data-envelope-overlay]") !== null,
      ),
    );
    await page.keyboard.press("Tab");
    flow.check(
      "Tab never lands on the page under the cover",
      false,
      await page.evaluate(
        () => document.activeElement?.closest("body > :not([data-envelope-overlay])") != null,
      ),
    );
    flow.check(
      "focus that lands outside the page comes back to the overlay",
      true,
      await page.evaluate(() => {
        const stray = document.createElement("button");
        document.documentElement.append(stray);
        stray.focus({ preventScroll: true });
        const back = document.activeElement?.closest("[data-envelope-overlay]") != null;
        stray.remove();
        return back;
      }),
    );
    flow.check("the page under the cover stays at the top", 0, await page.evaluate(() => scrollY));
  });

  await flow.step("the prompt words appear when the guest waits", async () => {
    await expect(page.locator(`${OVERLAY}[data-prompt]`)).toBeAttached();
    await expect(page.getByRole("button", { name: "Open your invitation" })).toBeVisible();
    const sealed = await page.screenshot({ path: resolve(SHOTS, "02-prompt.png") });
    await checkSights(flow, page, {
      prefix: "sealed",
      shot: sealed,
      sights: sealedSights(PHONE.viewport.height),
    });
  });

  await flow.step(
    "a viewport change while sealed; then a tap, one haptic and the split; a second tap lands it within 1000 ms",
    async () => {
      await page.setViewportSize({ width: 412, height: 780 });
      const rebuilt = () =>
        page.evaluate(() => {
          const canvas = document.querySelector<HTMLCanvasElement>(
            "[data-envelope-overlay] canvas",
          );
          return innerHeight === 780 && canvas?.height === Math.floor(780 * devicePixelRatio);
        });
      await expect.poll(rebuilt).toBe(true);
      flow.check("the scene's drawing buffer follows the new viewport", true, await rebuilt());
      flow.check(
        "still sealed after the change",
        "sealed",
        (await envelopeState(page)).phase ?? "none",
      );
      await page.evaluate(() => {
        const calls: unknown[] = [];
        const vibrate = navigator.vibrate.bind(navigator);
        (navigator as { vibrate: (pattern: VibratePattern) => boolean }).vibrate = (pattern) => {
          calls.push(pattern);
          return vibrate(pattern);
        };
        (window as unknown as { vibrations: unknown[] }).vibrations = calls;
      });
      await captureLastFrame(page);
      await pauseClock(page);
      await page.locator(`${OVERLAY} button`).tap();
      flow.check(
        "the first tap fires one haptic",
        1,
        await page.evaluate(
          () => (window as unknown as { vibrations: unknown[] }).vibrations.length,
        ),
      );
      await advance(page, 250, TIMED_STEP_MS);
      const mid = await envelopeState(page);
      flow.check("split: the seal breaks", "breaking", mid.phase ?? "none");
      flow.check("split: the scene draws the split break", "split", mid.breakStyle ?? "none");
      const resized = await page.screenshot({ path: resolve(SHOTS, "03-split.png") });
      await checkSights(flow, page, {
        prefix: "split, at the new size",
        shot: resized,
        sights: sealedSights(780),
      });
      await page.locator(`${OVERLAY} button`).tap();
      await advance(page, 250, TIMED_STEP_MS);
      flow.check(
        "split: 500 ms in, the card is leaving the pocket",
        "slide",
        (await envelopeState(page)).phase ?? "none",
      );
      await cardIsPainted(page);
      await advance(page, 500, TIMED_STEP_MS);
      flow.check(
        "two taps land within 1000 ms of page time",
        "open",
        (await envelopeState(page)).state ?? "none",
      );
      flow.check(
        "only the first tap fires a haptic",
        1,
        await page.evaluate(
          () => (window as unknown as { vibrations: unknown[] }).vibrations.length,
        ),
      );
      await expect(page.locator(OVERLAY)).toHaveCount(0);
      flow.check("focus moves to the top of the page", true, await focusOnHero(page));
      await page.clock.resume();
      await expect(page.getByLabel("Invitation code")).toBeAttached();
      const shot = await page.screenshot({ path: resolve(SHOTS, "04-landed.png") });
      flow.check(
        "the last frame matches the hero beneath it, at the new size",
        true,
        await handoverMatches(page, shot),
      );
      await page.setViewportSize(PHONE.viewport);
    },
  );

  const replay = page.getByRole("button", { name: "Open the envelope again" });

  await flow.step("a reload goes straight to the hero; the footer button replays it", async () => {
    await page.goto(`${INVITE}&envelope-break=peel`);
    await expect(page.getByLabel("Invitation code")).toBeAttached();
    const state = await envelopeState(page);
    flow.check("seen: no envelope on reload", "none", state.state ?? "none");
    flow.check("seen: no overlay on reload", false, state.overlay);
    flow.check("seen: the flag says it played", "1", state.seen ?? "none");
    flow.check(
      "a phone shows the narrow crop layer, fading on 0.7s",
      "narrow opacity 0.7s",
      (await shownCropLayers(page)).join(" | ") || "none",
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    flow.check(
      "a desk shows the wide crop layer, fading on 0.7s",
      "wide opacity 0.7s",
      (await shownCropLayers(page)).join(" | ") || "none",
    );
    await page.setViewportSize(PHONE.viewport);
    await replay.click();
    await waitForState(page, "ready");
    await playOpening(flow, page, { style: "peel", how: "tap", midMs: 300, shot: "05-peel.png" });
  });

  await flow.step(
    "replayed with no reload on a desk, it floats, rests when frames are slow, and three taps land it; turned part way, it lands at the new size",
    async () => {
      const button = page.locator(`${OVERLAY} button`);
      const reopen = async () => {
        await page.setViewportSize(DESK);
        await pauseClock(page);
        await replay.click();
        await stepClockUntilArmed(page);
        await captureLastFrame(page);
        await alignToFrame(page);
      };
      const lands = async (name: string, afterMs: number) => {
        await advance(page, afterMs);
        flow.check(
          `${name}: lands within ${afterMs} ms`,
          "open",
          (await envelopeState(page)).state ?? "none",
        );
        await expect(page.locator(OVERLAY)).toHaveCount(0);
        await page.clock.resume();
        const shot = await page.screenshot();
        flow.check(
          `${name}: the last frame matches the hero beneath it`,
          true,
          await handoverMatches(page, shot),
        );
      };

      await reopen();
      await floatFor(page, ARRIVAL_MS, ARRIVAL_MS / 2);
      flow.check(
        "desk: the sealed envelope floats",
        true,
        await sealMoves(page, () => floatFor(page, LONG_STEP_MS)),
      );
      await floatFor(page, 4 * LONG_STEP_MS, LONG_STEP_MS);
      flow.check(
        "desk: after a run of slow frames it rests",
        false,
        await sealMoves(page, () => floatFor(page, 2 * LONG_STEP_MS, LONG_STEP_MS)),
      );
      await button.tap();
      await advance(page, 520);
      const shot = await page.screenshot({ path: resolve(SHOTS, "11-desk-flap.png") });
      await checkSights(flow, page, {
        prefix: "desk, 520 ms in",
        shot,
        sights: [
          { name: "the lifted flap shades the paper", x: 448, y: 264, looks: isShaded },
          { name: "the paper beside it is lit", x: 260, y: 360, looks: isPaper },
        ],
      });
      await button.tap();
      await button.tap();
      await lands("desk, two more taps", 600);

      await reopen();
      await button.tap();
      await advance(page, 840);
      await page.setViewportSize(PHONE.viewport);
      await bufferFits(page);
      flow.check(
        "turned: still opening once the scene has the new size",
        "slide",
        (await envelopeState(page)).phase ?? "none",
      );
      await page.screenshot({ path: resolve(SHOTS, "12-turned.png") });
      await lands("turned", 2000);
    },
  );

  await flow.step("a replay after a reload opens from the keyboard", async () => {
    await page.goto(`${INVITE}&envelope-break=crumble`);
    await replay.click();
    await waitForState(page, "ready");
    await expect(page.locator(`${OVERLAY} button`)).toBeFocused();
    await playOpening(flow, page, {
      style: "crumble",
      how: "enter",
      midMs: 250,
      shot: "06-crumble.png",
    });
  });

  await flow.step(
    "an envelope over a hero with no image opens without one, in the gala pack",
    async () => {
      await page.goto(`${PLAIN}&envelope-break=split`);
      await waitForState(page, "ready");
      const state = await envelopeState(page);
      flow.check("plain: the page renders the gala pack", "gala", state.frame ?? "none");
      flow.check("plain: the hero says it has no image", "none", state.backdrop ?? "missing");
      await playOpening(flow, page, {
        style: "split",
        how: "tap",
        midMs: 250,
        shot: "07-plain.png",
      });
      flow.check("the main context logged no console errors", "none", errors.join(" | ") || "none");
    },
  );

  await flow.step(
    "reduced motion, and a browser without the API, get the page as it is",
    async () => {
      for (const [name, setup] of [
        [
          "reduced motion",
          (b: typeof browser) => newPhonePage(flow, b, { reducedMotion: "reduce" }),
        ],
        [
          "no HTML-in-Canvas",
          async (b: typeof browser) => {
            const opened = await newPhonePage(flow, b);
            await opened.context.addInitScript(NO_HTML_IN_CANVAS);
            return opened;
          },
        ],
      ] as const) {
        const opened = await setup(browser);
        await opened.page.goto(INVITE);
        await expect(opened.page.getByLabel("Invitation code")).toBeAttached();
        const state = await envelopeState(opened.page);
        flow.check(`${name}: not capable`, false, state.capable);
        flow.check(`${name}: not sealed`, "none", state.state ?? "none");
        flow.check(`${name}: no overlay`, false, state.overlay);
        await expect(
          opened.page.getByRole("button", { name: "Open the envelope again" }),
        ).toBeHidden();
        flow.check(`${name}: no console errors`, "none", opened.errors.join(" | ") || "none");
        await opened.context.close();
      }
    },
  );

  await flow.step(
    "a refused scene module, no WebGL context and a lost one all fall back to the page",
    async () => {
      const refused = await newPhonePage(flow, browser);
      await refused.page.route(SCENE_MODULE, (route) => route.abort());
      await refused.page.goto(INVITE);
      await waitForState(refused.page, null);
      const after = await envelopeState(refused.page);
      flow.check("refused: no overlay", false, after.overlay);
      flow.check("refused: the flag says it failed", "failed", after.seen ?? "none");
      await expect(refused.page.getByLabel("Invitation code")).toBeAttached();
      flow.check(
        "refused: the only console error is the refused module",
        "none",
        refused.errors.filter((e) => !e.includes("net::ERR_FAILED")).join(" | ") || "none",
      );
      await refused.context.close();

      const unbuilt = await newPhonePage(flow, browser);
      await unbuilt.context.addInitScript(`{
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
          return kind === "webgl2" ? null : getContext.call(this, kind, ...rest);
        };
      }`);
      await unbuilt.page.goto(INVITE);
      await waitForState(unbuilt.page, null);
      const bare = await envelopeState(unbuilt.page);
      flow.check("no WebGL context: the browser looked capable", true, bare.capable);
      flow.check("no WebGL context: no overlay", false, bare.overlay);
      flow.check("no WebGL context: the flag says it failed", "failed", bare.seen ?? "none");
      await expect(unbuilt.page.getByLabel("Invitation code")).toBeAttached();
      await unbuilt.context.close();

      const lost = await newPhonePage(flow, browser);
      await lost.page.goto(INVITE);
      await waitForState(lost.page, "ready");
      await rejectConsent(lost.page);
      await expect(lost.page.locator(`${OVERLAY}[data-armed]`)).toBeAttached();
      await lost.page.locator(`${OVERLAY} button`).tap();
      await lost.page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>("[data-envelope-overlay] canvas");
        canvas?.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
      });
      await waitForState(lost.page, null);
      const gone = await envelopeState(lost.page);
      flow.check("context lost: no overlay", false, gone.overlay);
      flow.check("context lost: the flag says it failed", "failed", gone.seen ?? "none");
      await lost.context.close();
    },
  );

  await flow.step(
    "a scene module that arrives after the watchdog is thrown away, and so is a replay's",
    async () => {
      const slow = await newPhonePage(flow, browser);
      const held = await holdRequests(slow.page, SCENE_MODULE);
      await pauseClock(slow.page);
      await slow.page.goto(INVITE, { waitUntil: "commit" });
      await waitForState(slow.page, "sealed");
      await expect.poll(() => held.url).not.toBe("");
      await expect(slow.page.getByLabel("Invitation code")).toBeAttached();
      flow.check(
        "held: the page under the cover is inert from the first paint",
        "inert",
        await slow.page.evaluate(() =>
          getComputedStyle(document.querySelector("[data-edge-hero]")!).getPropertyValue(
            "interactivity",
          ),
        ),
      );
      await slow.page.getByLabel("Invitation code").focus();
      flow.check(
        "held: the code field under the cover cannot take focus",
        false,
        await slow.page.evaluate(() => document.activeElement?.matches("input") ?? false),
      );
      await slow.page.clock.runFor(3000);
      await waitForState(slow.page, null);
      flow.check(
        "held: the flag says it failed",
        "failed",
        (await envelopeState(slow.page)).seen ?? "none",
      );
      held.release();
      await finishHeldModule(slow.page, held.url);
      flow.check(
        "held: the late scene draws nothing",
        false,
        (await envelopeState(slow.page)).overlay,
      );

      held.arm();
      await slow.page.goto(INVITE, { waitUntil: "commit" });
      await slow.page.clock.resume();
      await rejectConsent(slow.page);
      await pauseClock(slow.page);
      await slow.page.getByRole("button", { name: "Open the envelope again" }).click();
      await waitForState(slow.page, "sealed");
      await expect.poll(() => held.url).not.toBe("");
      await slow.page.clock.runFor(3000);
      await waitForState(slow.page, null);
      const replayed = await envelopeState(slow.page);
      flow.check("held replay: no overlay", false, replayed.overlay);
      flow.check("held replay: the flag says it failed", "failed", replayed.seen ?? "none");
      flow.check(
        "held replay: focus moves to the top of the page",
        true,
        await focusOnHero(slow.page),
      );
      held.release();
      await finishHeldModule(slow.page, held.url);
      flow.check(
        "held replay: the late scene draws nothing",
        false,
        (await envelopeState(slow.page)).overlay,
      );
      await slow.context.close();
    },
  );

  await flow.step(
    "a scene whose first paint never comes is disposed when the watchdog fires, and only by its own",
    async () => {
      const unpainted = await newPhonePage(flow, browser);
      await unpainted.context.addInitScript(
        'Object.defineProperty(HTMLCanvasElement.prototype, "onpaint", { configurable: true, get() { return null; }, set() {} });',
      );
      await pauseClock(unpainted.page);
      await unpainted.page.goto(INVITE, { waitUntil: "commit" });
      await stepClockUntilOverlay(unpainted.page);
      await expect(unpainted.page.locator(OVERLAY)).toBeAttached();
      await unpainted.page.clock.runFor(3000);
      await waitForState(unpainted.page, null);
      await expect(unpainted.page.locator(OVERLAY)).toHaveCount(0);
      flow.check(
        "unpainted: the flag says it failed",
        "failed",
        (await envelopeState(unpainted.page)).seen ?? "none",
      );
      await unpainted.page.clock.resume();
      await rejectConsent(unpainted.page);
      await pauseClock(unpainted.page);
      await unpainted.page.getByRole("button", { name: "Open the envelope again" }).click();
      flow.check(
        "unpainted: the replay button still answers",
        "sealed",
        (await envelopeState(unpainted.page)).state ?? "none",
      );
      await stepClockUntilOverlay(unpainted.page);
      await unpainted.page.clock.runFor(1000);
      await unpainted.page.evaluate(() =>
        document.documentElement.removeAttribute("data-envelope"),
      );
      await expect(unpainted.page.locator(OVERLAY)).toHaveCount(0);
      await expect(async () => {
        await unpainted.page.getByRole("button", { name: "Open the envelope again" }).click();
        expect((await envelopeState(unpainted.page)).state).toBe("sealed");
      }).toPass();
      await unpainted.page.clock.runFor(2500);
      flow.check(
        "unpainted: the watchdog of the replay before does not end this one",
        "sealed",
        (await envelopeState(unpainted.page)).state ?? "none",
      );
      await unpainted.page.clock.runFor(500);
      await waitForState(unpainted.page, null);
      await expect(unpainted.page.locator(OVERLAY)).toHaveCount(0);
      await unpainted.context.close();
    },
  );

  await flow.step("an opening that does not land within 6 s gives the page back", async () => {
    const stalled = await newPhonePage(flow, browser);
    await stalled.page.goto(INVITE);
    await waitForState(stalled.page, "ready");
    await rejectConsent(stalled.page);
    await expect(stalled.page.locator(`${OVERLAY}[data-armed]`)).toBeAttached();
    await pauseClock(stalled.page);
    await stalled.page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
    });
    await stalled.page.locator(`${OVERLAY} button`).tap();
    await stalled.page.clock.runFor(6000);
    await waitForState(stalled.page, null);
    const after = await envelopeState(stalled.page);
    flow.check("deadline: no overlay", false, after.overlay);
    flow.check("deadline: the flag says it failed", "failed", after.seen ?? "none");
    flow.check(
      "deadline: focus moves to the top of the page",
      true,
      await focusOnHero(stalled.page),
    );
    await stalled.context.close();
  });

  await flow.step(
    "a consent prompt that never mounts does not hold the envelope shut",
    async () => {
      const opened = await newPhonePage(flow, browser, { viewport: SMALL });
      await opened.page.route("**/src/components/consent/ConsentBanner.tsx*", (route) =>
        route.abort(),
      );
      await opened.page.goto(INVITE);
      await expect
        .poll(
          () => opened.page.evaluate(() => document.documentElement.getAttribute("data-envelope")),
          { timeout: 30_000, intervals: [50] },
        )
        .toBe("ready");
      flow.check(
        "no prompt: not armed at first",
        false,
        (await opened.page.locator(`${OVERLAY}[data-armed]`).count()) > 0,
      );
      await pauseClock(opened.page);
      await floatFor(opened.page, 5000);
      flow.check(
        "no prompt: the envelope comes to rest while it cannot be opened",
        false,
        await sealMoves(opened.page, () => advance(opened.page, 1600, LONG_STEP_MS)),
      );
      flow.check(
        "no prompt: not armed 6.5 s on",
        false,
        (await opened.page.locator(`${OVERLAY}[data-armed]`).count()) > 0,
      );
      await advance(opened.page, 1600, LONG_STEP_MS);
      flow.check(
        "no prompt: armed after 8 s",
        true,
        (await opened.page.locator(`${OVERLAY}[data-armed]`).count()) > 0,
      );
      flow.check(
        "no prompt: it floats again once armed",
        true,
        await sealMoves(opened.page, () => floatFor(opened.page, ARRIVAL_MS)),
      );
      await opened.context.close();
    },
  );

  await flow.step("a hero image that fails to load: the envelope opens without it", async () => {
    const broken = await newPhonePage(flow, browser, {
      deviceScaleFactor: PHONE.deviceScaleFactor,
    });
    await broken.page.route(HERO_IMAGE, (route) =>
      route.fulfill({
        status: 404,
        headers: { "access-control-allow-origin": ORIGINS.cireInvites, vary: "Accept, Origin" },
        body: "",
      }),
    );
    await broken.page.goto(`${INVITE}&envelope-break=split`);
    await waitForState(broken.page, "ready");
    flow.check(
      "failed image: the hero says its image failed",
      "error",
      (await envelopeState(broken.page)).backdrop ?? "none",
    );
    await rejectConsent(broken.page);
    await expect(broken.page.locator(`${OVERLAY}[data-armed]`)).toBeAttached();
    await captureLastFrame(broken.page);
    await pauseClock(broken.page);
    await broken.page.locator(`${OVERLAY} button`).tap();
    await advance(broken.page, 3000);
    flow.check("failed image: lands", "open", (await envelopeState(broken.page)).state ?? "none");
    await expect(broken.page.locator(OVERLAY)).toHaveCount(0);
    await broken.page.clock.resume();
    const shot = await broken.page.screenshot({ path: resolve(SHOTS, "09-failed-image.png") });
    flow.check(
      "failed image: the last frame matches the hero beneath it",
      true,
      await handoverMatches(broken.page, shot),
    );
    flow.check(
      "failed image: the flag says it played",
      "1",
      (await envelopeState(broken.page)).seen ?? "none",
    );
    flow.check(
      "failed image: the only console errors are the image's",
      "none",
      broken.errors.filter((e) => !e.includes("404")).join(" | ") || "none",
    );
    await broken.context.close();
  });

  await flow.step(
    "a hero image that never arrives: the envelope stops waiting and opens without it",
    async () => {
      const waiting = await newPhonePage(flow, browser, {
        deviceScaleFactor: PHONE.deviceScaleFactor,
      });
      const image = await holdRequests(waiting.page, HERO_IMAGE);
      await pauseClock(waiting.page);
      const sceneRequested = waiting.page.waitForRequest(SCENE_MODULE);
      await waiting.page.goto(`${INVITE}&envelope-break=split`, { waitUntil: "commit" });
      await sceneRequested;
      await waitForState(waiting.page, "sealed");
      await waiting.page.clock.runFor(BACKDROP_WAIT_MS);
      await waitForState(waiting.page, "ready");
      flow.check(
        "held image: the hero is still waiting for it",
        "pending",
        (await envelopeState(waiting.page)).backdrop ?? "none",
      );
      await waiting.page.clock.resume();
      await rejectConsent(waiting.page);
      await expect(waiting.page.locator(`${OVERLAY}[data-armed]`)).toBeAttached();
      await captureLastFrame(waiting.page);
      await pauseClock(waiting.page);
      await waiting.page.locator(`${OVERLAY} button`).tap();
      await advance(waiting.page, 3000);
      flow.check("held image: lands", "open", (await envelopeState(waiting.page)).state ?? "none");
      await expect(waiting.page.locator(OVERLAY)).toHaveCount(0);
      await waiting.page.clock.resume();
      const shot = await waiting.page.screenshot({ path: resolve(SHOTS, "10-held-image.png") });
      flow.check(
        "held image: the last frame matches the hero beneath it",
        true,
        await handoverMatches(waiting.page, shot),
      );
      flow.check(
        "held image: the flag says it played",
        "1",
        (await envelopeState(waiting.page)).seen ?? "none",
      );
      image.release();
      await waiting.context.close();
    },
  );

  await flow.step("a wedding with no envelope draws none", async () => {
    await page.goto(NO_ENVELOPE);
    await expect(page.getByLabel("Invitation code")).toBeAttached();
    const state = await envelopeState(page);
    flow.check(
      "no envelope: the hero is shown",
      true,
      await page.locator("section[data-edge-hero]").isVisible(),
    );
    flow.check("no envelope: the page renders the classic pack", "classic", state.frame ?? "none");
    flow.check("no envelope: the hero says it has no image", "none", state.backdrop ?? "missing");
    flow.check(
      "no envelope: the browser is capable",
      true,
      await page.evaluate(() => "requestPaint" in HTMLCanvasElement.prototype),
    );
    flow.check("no envelope: the page carries no boot script", false, state.capable);
    flow.check("no envelope: no key", "none", state.key ?? "none");
    flow.check("no envelope: not sealed", "none", state.state ?? "none");
    flow.check("no envelope: no overlay", false, state.overlay);
    await expect(page.locator("[data-envelope-replay]")).toHaveCount(0);
    await page.screenshot({ path: resolve(SHOTS, "08-no-envelope.png") });
  });
});
