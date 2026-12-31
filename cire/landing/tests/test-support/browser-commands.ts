import { defineBrowserCommand } from "@vitest/browser-playwright";

/**
 * Emulate a Windows contrast theme, or stop. It is a property of the browser
 * context, so only the Vitest process can set it; put it back in an
 * `afterEach`, since the tests of a file share one context.
 */
export const emulateMedia = defineBrowserCommand<[{ forcedColors: "active" | "none" }]>(
  async (ctx, options) => {
    await ctx.page.emulateMedia(options);
  },
);
