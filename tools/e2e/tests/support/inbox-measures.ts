import type { Locator, Page } from "@playwright/test";

/** What one drawing of an inbox page falls short on. */
export interface Looks {
  /** Each link, button and field whose press area is under 44px one way. */
  readonly small: readonly string[];
  /** Each piece of text under 4.5:1 against what is behind it. */
  readonly faint: readonly string[];
}

/** Measures the page as it is drawn now. A link stretched over its row is as large as the row. */
export function looksOf(page: Page): Promise<Looks> {
  return page.evaluate(() => {
    getComputedStyle(document.body).getPropertyValue("color");
    for (const animation of document.getAnimations()) animation.finish();

    const named = (element: Element): string =>
      `${element.tagName.toLowerCase()} "${(element.textContent ?? "").trim().slice(0, 30)}"`;

    const small: string[] = [];
    const controls = document.querySelectorAll(
      "a[href], button, input:not([type=hidden]), textarea",
    );
    for (const control of controls) {
      let { width, height } = control.getBoundingClientRect();
      const stretched = getComputedStyle(control, "::after");
      if (stretched.content !== "none" && stretched.position === "absolute") {
        width = Math.max(width, Number.parseFloat(stretched.width));
        height = Math.max(height, Number.parseFloat(stretched.height));
      }
      if (width < 43.99 || height < 43.99) {
        small.push(`${named(control)} ${width.toFixed(1)}x${height.toFixed(1)}`);
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const paint = canvas.getContext("2d", { willReadFrequently: true })!;
    const luminanceOf = (layers: readonly string[]): number => {
      for (const layer of ["#ffffff", ...layers]) {
        paint.fillStyle = layer;
        paint.fillRect(0, 0, 1, 1);
      }
      const [red, green, blue] = [...paint.getImageData(0, 0, 1, 1).data]
        .slice(0, 3)
        .map((byte) => {
          const part = byte / 255;
          return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
        });
      return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
    };

    const faint: string[] = [];
    const written = [...document.body.querySelectorAll("*")].filter(
      (element) =>
        element.checkVisibility() &&
        (element.matches("textarea, input:not([type=hidden])") ||
          [...element.childNodes].some(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
          )),
    );
    for (const element of written) {
      const behind: string[] = [];
      for (let each: Element | null = element; each !== null; each = each.parentElement) {
        behind.unshift(getComputedStyle(each).backgroundColor);
      }
      const ground = luminanceOf(behind);
      const ink = luminanceOf([...behind, getComputedStyle(element).color]);
      const ratio = (Math.max(ground, ink) + 0.05) / (Math.min(ground, ink) + 0.05);
      if (ratio < 4.5) faint.push(`${named(element)} ${ratio.toFixed(2)}`);
    }
    return { small, faint };
  });
}

/** How a link among a ticket's facts is drawn. */
export interface LinkInFacts {
  readonly lines: number;
  /** How many times its next words stand above the line before them, as they do in a second column. */
  readonly backUp: number;
  readonly height: number;
  /** From the foot of its words to the top of the next fact's. */
  readonly gap: number;
}

/** Measures `link`, a link in a ticket's list of facts that is not the last. */
export function linkInFacts(link: Locator): Promise<LinkInFacts> {
  return link.evaluate((element) => {
    const wordsOf = (held: Element): readonly DOMRect[] => {
      const texts = document.createTreeWalker(held, NodeFilter.SHOW_TEXT);
      const drawn: DOMRect[] = [];
      while (texts.nextNode() !== null) {
        const range = document.createRange();
        range.selectNodeContents(texts.currentNode);
        drawn.push(...range.getClientRects());
      }
      return drawn;
    };
    const words = wordsOf(element);
    const next = element.closest("dd")!.nextElementSibling!;
    return {
      lines: new Set(words.map(({ top }) => Math.round(top))).size,
      backUp: words.filter(({ top }, place) => place > 0 && top < words[place - 1]!.top - 1).length,
      height: element.getBoundingClientRect().height,
      gap: wordsOf(next)[0]!.top - Math.max(...words.map(({ bottom }) => bottom)),
    };
  });
}

type Tokens = ReadonlyMap<string, string>;

const blocksOf = (css: string, selector: string): readonly Tokens[] =>
  [...css.replaceAll(/\/\*[\s\S]*?\*\//g, "").matchAll(/([:.][a-z]+) \{([^{}]*)\}/g)]
    .filter(([, found]) => found === selector)
    .map(
      ([, , body]) =>
        new Map(
          [...body!.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map(([, name, value]) => [
            name!,
            value!.trim(),
          ]),
        ),
    );

const merged = (blocks: readonly Tokens[]): Tokens =>
  new Map(blocks.flatMap((block) => [...block]));

const MOTION: ReadonlySet<string> = new Set(["--press", "--fade"]);
const APP_NAMES: Readonly<Record<string, string>> = { "--warn": "--toast-accent-warn" };

/**
 * Each colour token of the inbox's stylesheet that is not what Musubi's
 * `App.css` holds, in either theme. The inbox's first `:root` is dark and its
 * second light; the app's `:root` is light, with `.dark` over it.
 */
export function tokenDrift(inbox: string, app: string): readonly string[] {
  const [dark = new Map(), light = new Map()] = blocksOf(inbox, ":root");
  const appLight = merged(blocksOf(app, ":root"));
  const appDark = merged([appLight, ...blocksOf(app, ".dark")]);
  const themes = [
    ["light", light, appLight],
    ["dark", dark, appDark],
  ] as const;
  return themes.flatMap(([theme, ours, theirs]) => {
    const colours = [...ours].filter(([name]) => !MOTION.has(name));
    if (colours.length === 0) return [`${theme}: no token read`];
    return colours.flatMap(([name, value]) => {
      const held = theirs.get(APP_NAMES[name] ?? name);
      return held === value ? [] : [`${theme} ${name}: ${value}, App.css ${held ?? "none"}`];
    });
  });
}
