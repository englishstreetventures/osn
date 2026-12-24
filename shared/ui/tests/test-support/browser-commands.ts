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
 * The page is shared by every test in a file, and by the files that run after
 * it, so a leaked preference silently changes every later assertion about
 * animation. `browser-setup.ts` turns both preferences off after every test;
 * a file whose every test wants one sets it in a `beforeEach`.
 *
 * A twin of `cire/invites/tests/test-support/browser-commands.ts`, and
 * deliberately a copy rather than a shared module — it is four lines, and a
 * `@shared/*` package existing only to hold a Playwright command that two test
 * configs register is more machinery than the duplication costs.
 */
export const emulateMedia = defineBrowserCommand<
  [{ reducedMotion?: "reduce" | "no-preference"; forcedColors?: "active" | "none" }]
>(async (ctx, options) => {
  await ctx.page.emulateMedia(options);
});

/**
 * Move the real pointer to a point on an element, in `steps` moves from where
 * it is now. `x` and `y` are fractions of the element's box, so `0.5, 0.5` is
 * its centre and `0.5, 1.2` is just below it.
 *
 * Playwright's mouse sends input through the browser, which then fires
 * `pointerleave`, `pointerenter` and `pointermove` in its own order. A test that
 * dispatched those events itself would set the order it is meant to check, so a
 * claim about how a hover panel behaves while the pointer crosses to it needs
 * the real thing. The box is read through the test's frame, so a scaled or
 * offset iframe still lands on the element.
 */
export const movePointer = defineBrowserCommand<
  [{ selector: string; x?: number; y?: number; steps?: number }]
>(async (ctx, { selector, x = 0.5, y = 0.5, steps = 1 }) => {
  const box = await ctx.iframe.locator(selector).first().boundingBox();
  if (!box) throw new Error(`nothing to point at: ${selector}`);
  await ctx.page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps });
});

/**
 * Move the real pointer to the centre of an element and hold its button down,
 * until `releasePointer`. A press is `:active` only while the browser holds a
 * real button down on the element: a dispatched `pointerdown` or `mousedown`
 * sets no `:active`, so a claim about how a pressed control looks needs real
 * input. The box is read through the test's frame, as `movePointer` reads it.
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
 * Hold a key down until `releaseKey` lets it go: `" "` holds Space, which a
 * browser treats as a press on a focused button while it is held. Keys go to
 * whatever has focus, so focus the element first.
 */
export const holdKey = defineBrowserCommand<[string]>(async (ctx, key) => {
  await ctx.page.keyboard.down(key);
});

/** Let go of a key `holdKey` holds down. */
export const releaseKey = defineBrowserCommand<[string]>(async (ctx, key) => {
  await ctx.page.keyboard.up(key);
});

/**
 * Fail every request the calling test file's frame makes for a URL matching
 * `pattern` (a Playwright glob), as a dropped connection does, until
 * `allowRequests` is called with the same pattern. Other files' frames fetch as
 * usual, so a file that runs beside this one is not affected.
 */
export const failRequests = defineBrowserCommand<[string]>(async (ctx, pattern) => {
  const frame = await ctx.frame();
  await ctx.page.route(pattern, (route) =>
    route.request().frame() === frame ? route.abort("failed") : route.fallback(),
  );
});

/** Undo `failRequests` for `pattern`. */
export const allowRequests = defineBrowserCommand<[string]>(async (ctx, pattern) => {
  await ctx.page.unroute(pattern);
});

/**
 * A PNG, as base64, of what the page paints over an element's box `pad` CSS
 * pixels out on every side, drawn at `scale` device pixels per CSS pixel — 1
 * for most desktop screens, 2 for a phone's or a Retina one. Sub-pixel layout
 * is snapped to device pixels when it paints, so a claim that one painted
 * thing is centred in another holds only at the ratios it was measured at.
 *
 * Through the DevTools protocol, not `page.screenshot`: Playwright puts the
 * context's own ratio back before it shoots, and a device pixel ratio is the
 * browser context's, fixed when it opens. The ratio is set back to 1 after.
 */
export const paintedBox = defineBrowserCommand<[{ selector: string; scale: 1 | 2; pad?: number }]>(
  async (ctx, { selector, scale, pad = 4 }): Promise<{ png: string; scale: number }> => {
    const session = await ctx.page.context().newCDPSession(ctx.page);
    const size = ctx.page.viewportSize() ?? { width: 414, height: 896 };
    const metrics = (deviceScaleFactor: number) =>
      session.send("Emulation.setDeviceMetricsOverride", {
        width: size.width,
        height: size.height,
        deviceScaleFactor,
        mobile: false,
      });
    try {
      await metrics(scale);
      const frame = await ctx.frame();
      await frame.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      const box = await ctx.iframe.locator(selector).first().boundingBox();
      if (!box) throw new Error(`nothing painted: ${selector}`);
      const shot = await session.send("Page.captureScreenshot", {
        format: "png",
        clip: {
          x: box.x - pad,
          y: box.y - pad,
          width: box.width + 2 * pad,
          height: box.height + 2 * pad,
          scale: 1,
        },
      });
      return { png: shot.data, scale };
    } finally {
      await metrics(1);
      await session.detach();
    }
  },
);

interface CdpNode {
  readonly nodeId: number;
  readonly attributes?: readonly string[];
  readonly children?: readonly CdpNode[];
  readonly shadowRoots?: readonly CdpNode[];
  readonly contentDocument?: CdpNode;
}

function* nodesOf(node: CdpNode): Generator<CdpNode> {
  yield node;
  for (const child of node.children ?? []) yield* nodesOf(child);
  for (const root of node.shadowRoots ?? []) yield* nodesOf(root);
  if (node.contentDocument) yield* nodesOf(node.contentDocument);
}

/** What `cancelButton` reads off a search field's clear button. */
export interface CancelButton {
  /** The computed value of each property asked for, by name. */
  readonly style: Readonly<Record<string, string>>;
  /** The border box, in whole CSS pixels, as the protocol rounds it. */
  readonly width: number;
  readonly height: number;
  /** With `picture`, a PNG, as base64, of what the page paints over the border box, one device pixel per CSS pixel. */
  readonly png?: string;
}

/**
 * The clear button Chromium draws inside a search field — the user-agent
 * shadow node whose `pseudo` is `-webkit-search-cancel-button` — as its
 * computed `properties` and its border box, read through the DevTools protocol.
 * `getComputedStyle(input, "::-webkit-search-cancel-button")` returns the
 * input's own style, not the button's, and a page cannot reach a user-agent
 * shadow root, so neither the style nor the box is readable from the test.
 *
 * With `hover`, the real pointer moves to the centre of the button before the
 * style is read; a test that reads the colour it ends on emulates reduced
 * motion first, so no fade is under way. With `picture`, the page is shot over
 * the button's box, which the button's position inside the field places.
 */
export const cancelButton = defineBrowserCommand<
  [{ selector: string; properties: readonly string[]; hover?: boolean; picture?: boolean }]
>(async (ctx, { selector, properties, hover = false, picture = false }): Promise<CancelButton> => {
  const input = ctx.iframe.locator(selector).first();
  const probe = `cancel-${Math.random().toString(36).slice(2)}`;
  await input.evaluate((el, p) => el.setAttribute("data-cancel-probe", p), probe);
  const session = await ctx.page.context().newCDPSession(ctx.page);
  try {
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    const { root } = await session.send("DOM.getDocument", { depth: -1, pierce: true });
    const field = [...nodesOf(root as CdpNode)].find((n) => n.attributes?.includes(probe));
    if (!field) throw new Error(`no field: ${selector}`);
    const button = [...nodesOf(field)].find((n) => {
      const a = n.attributes ?? [];
      const at = a.indexOf("pseudo");
      return at % 2 === 0 && a[at + 1] === "-webkit-search-cancel-button";
    });
    if (!button) throw new Error(`no clear button: ${selector}`);
    const { model } = await session.send("DOM.getBoxModel", { nodeId: button.nodeId });
    const own = await session.send("DOM.getBoxModel", { nodeId: field.nodeId });
    const frame = await input.boundingBox();
    if (!frame) throw new Error(`nothing to point at: ${selector}`);
    const [bx, by, , , cx, cy] = model.border;
    const [fx, fy] = own.model.border;
    const left = frame.x + bx! - fx!;
    const top = frame.y + by! - fy!;
    if (hover) {
      await ctx.page.mouse.move(left + (cx! - bx!) / 2, top + (cy! - by!) / 2);
    }
    const { computedStyle } = await session.send("CSS.getComputedStyleForNode", {
      nodeId: button.nodeId,
    });
    const style = Object.fromEntries(
      computedStyle.filter((p) => properties.includes(p.name)).map((p) => [p.name, p.value]),
    );
    const shot = picture
      ? await session.send("Page.captureScreenshot", {
          format: "png",
          clip: { x: left, y: top, width: model.width, height: model.height, scale: 1 },
        })
      : undefined;
    return { style, width: model.width, height: model.height, png: shot?.data };
  } finally {
    await session.detach();
    await input.evaluate((el) => el.removeAttribute("data-cancel-probe"));
  }
});
