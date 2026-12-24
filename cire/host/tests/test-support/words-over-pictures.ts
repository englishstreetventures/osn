import { page } from "vitest/browser";

/** A run of text on the page, and how it reads over what is really behind it. */
export interface Word {
  text: string;
  /** WCAG contrast over all but the worst fiftieth of the pixels behind it. */
  ratio: number;
}

interface Placed {
  text: string;
  box: DOMRect;
  ink: Uint8ClampedArray;
}

const linear = (value: number) => {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (r: number, g: number, b: number) =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

const HIDDEN_INK = `
  [data-setup] *:not(svg, svg *) {
    -webkit-text-fill-color: transparent !important;
    text-shadow: none !important;
    caret-color: transparent !important;
  }
  [data-setup] header svg { visibility: hidden !important; }
`;

const frames = (n: number): Promise<void> =>
  new Promise((resolve) => {
    const next = (left: number) =>
      left === 0 ? resolve() : requestAnimationFrame(() => next(left - 1));
    next(n);
  });

async function atRest(): Promise<void> {
  await document.fonts.ready;
  for (let i = 0; i < 3; i += 1) {
    // oxlint-disable-next-line no-await-in-loop
    await frames(12);
    for (const run of document.getAnimations()) {
      if (run.effect?.getComputedTiming().iterations !== Infinity) run.finish();
    }
  }
}

function placed(root: HTMLElement, leaveOut: string): Placed[] {
  const probe = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
  const stage = root.querySelector(".sc-stage")!.getBoundingClientRect();
  const foot = root.querySelector("[data-setup-foot]")!;
  const footTop =
    getComputedStyle(foot).position === "sticky" ? foot.getBoundingClientRect().top : innerHeight;
  const phone = innerWidth < 896;
  const words: Placed[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const node = walk.currentNode;
    const holder = node.parentElement!;
    const text = node.textContent!.trim();
    const drawn = holder.closest(".sc-mo, .sc-card");
    if (text === "" || holder.closest(leaveOut) || holder.closest('[class*="sr-only"], option'))
      continue;
    if (holder.closest(":disabled, [data-gone]")) continue;
    if (getComputedStyle(holder).clipPath === "inset(50%)") continue;
    if (holder.closest('[aria-hidden="true"]') && !drawn) continue;
    if (!holder.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width < 3 || box.height < 3 || box.top < 0 || box.bottom > innerHeight) continue;
    if (phone && !holder.closest(".sc-stage, header") && box.top < stage.bottom) continue;
    if (!holder.closest("[data-setup-foot]") && box.bottom > footTop) continue;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = getComputedStyle(holder).color;
    probe.fillRect(0, 0, 1, 1);
    words.push({ text, box, ink: probe.getImageData(0, 0, 1, 1).data });
  }
  return words;
}

/** Every word setup shows, once nothing moves, against the pixels under it. Words
 *  inside `leaveOut`, words cut off by the window or kept for a screen reader, and
 *  controls that are off are not counted. */
export async function wordsOverPictures({ leaveOut }: { leaveOut: string }): Promise<Word[]> {
  await atRest();
  const root = document.querySelector<HTMLElement>("[data-setup]")!;
  const words = placed(root, leaveOut);
  const hide = document.createElement("style");
  hide.textContent = HIDDEN_INK;
  const screenful = document.createElement("div");
  screenful.style.cssText = "position:fixed;inset:0;pointer-events:none";
  document.body.append(hide, screenful);
  let shot: string;
  try {
    await frames(2);
    shot = (await page.screenshot({ element: screenful, save: false })) as unknown as string;
  } finally {
    hide.remove();
    screenful.remove();
  }
  const bytes = Uint8Array.from(atob(shot), (c) => c.charCodeAt(0));
  const picture = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const scale = picture.width / innerWidth;
  const canvas = new OffscreenCanvas(picture.width, picture.height);
  const seen = canvas.getContext("2d", { willReadFrequently: true })!;
  seen.drawImage(picture, 0, 0);
  return words.map(({ text, box, ink }) => {
    const [r, g, b, a] = [ink[0]!, ink[1]!, ink[2]!, ink[3]! / 255];
    const { data } = seen.getImageData(
      Math.floor(box.x * scale),
      Math.floor(box.y * scale),
      Math.ceil(box.width * scale),
      Math.ceil(box.height * scale),
    );
    const ratios: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      const under = [data[i]!, data[i + 1]!, data[i + 2]!] as const;
      const over = [r, g, b].map((v, k) => v * a + under[k]! * (1 - a)) as [number, number, number];
      const [one, two] = [luminance(...under), luminance(...over)];
      ratios.push((Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05));
    }
    ratios.sort((m, n) => m - n);
    return { text, ratio: ratios[Math.floor(ratios.length * 0.02)]! };
  });
}
