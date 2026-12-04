import { defineBrowserCommand } from "@vitest/browser-playwright";

/**
 * Browser commands available to `*.browser.test.ts(x)` files.
 *
 * A command runs in the Vitest **node** process with the Playwright `page`
 * handle, while the test body runs inside the browser. That split is why media
 * emulation has to be a command: `prefers-reduced-motion` is a property of the
 * browser context, so nothing running inside the page can change it.
 *
 * The alternative — a second `browser.instances` entry with
 * `contextOptions.reducedMotion` — would run the *entire* suite twice, once per
 * motion preference, to test the handful of rules that care. A per-test command
 * keeps it to the tests that actually assert it.
 *
 * `forcedColors` emulates a Windows contrast theme, under which the browser
 * replaces author colours with system ones and drops `box-shadow`.
 *
 * Restore the preference in an `afterEach` (`{ reducedMotion: "no-preference" }`):
 * the browser context is shared across tests in a file, so a leaked preference
 * silently changes every later assertion about animation.
 *
 * A twin of `shared/ui/tests/test-support/browser-commands.ts` and
 * `cire/invites/tests/test-support/browser-commands.ts`, and
 * deliberately a copy rather than a shared module — it is four lines, and a
 * `@shared/*` package existing only to hold a Playwright command that two test
 * configs register is more machinery than the duplication costs.
 */
export const emulateMedia = defineBrowserCommand<
  [{ reducedMotion?: "reduce" | "no-preference"; forcedColors?: "active" | "none" }]
>(async (ctx, options) => {
  await ctx.page.emulateMedia(options);
});

/*
 * The press commands below are twins of `shared/ui`'s, copied for the same
 * reason as `emulateMedia`.
 */

/**
 * Move the real pointer to the centre of an element and hold its button down,
 * until `releasePointer`. A press is `:active` only while the browser holds a
 * real button down on the element: a dispatched `pointerdown` or `mousedown`
 * sets no `:active`, so a claim about how a pressed control looks needs real
 * input. The box is read through the test's frame, so a scaled or offset
 * iframe still lands on the element.
 */
export const pressPointer = defineBrowserCommand<[{ selector: string }]>(
  async (ctx, { selector }) => {
    const box = await ctx.iframe.locator(selector).first().boundingBox();
    if (!box) throw new Error(`nothing to press: ${selector}`);
    await ctx.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await ctx.page.mouse.down();
  },
);

/** Let go of the button `pressPointer` holds down, where the pointer is now. */
export const releasePointer = defineBrowserCommand<[]>(async (ctx) => {
  await ctx.page.mouse.up();
});

/**
 * Hold a key down until `releaseKey` lets it go, through the browser's own
 * input: `"Space"` is `:active` on a focused button while held, and `"Enter"`
 * activates it on the way down. Keys go to whatever has focus, so focus the
 * element first.
 */
export const holdKey = defineBrowserCommand<[string]>(async (ctx, key) => {
  await ctx.page.keyboard.down(key);
});

/** Let go of a key `holdKey` holds down. */
export const releaseKey = defineBrowserCommand<[string]>(async (ctx, key) => {
  await ctx.page.keyboard.up(key);
});
