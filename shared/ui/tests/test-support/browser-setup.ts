import { cleanup } from "@solidjs/testing-library";
import { afterEach } from "vitest";
import { commands } from "vitest/browser";

type Media = { reducedMotion: "no-preference"; forcedColors: "none" };

const emulateMedia = (options: Media) =>
  (commands as unknown as { emulateMedia: (o: Media) => Promise<void> }).emulateMedia(options);

const later = window.setTimeout.bind(window);
const frame = window.requestAnimationFrame.bind(window);

const taskThenFrame = async () => {
  await new Promise<void>((resolve) => later(resolve));
  await new Promise<void>((resolve) => frame(() => resolve()));
};

const drainOverlayWrites = async () => {
  await taskThenFrame();
  await taskThenFrame();
};

const roots = [document.documentElement, document.body];
const found = new Map(
  roots.map((el) => [el, new Map(el.getAttributeNames().map((n) => [n, el.getAttribute(n)!]))]),
);

function restoreAttributes(el: HTMLElement) {
  const attributes = found.get(el)!;
  for (const name of el.getAttributeNames()) if (!attributes.has(name)) el.removeAttribute(name);
  for (const [name, value] of attributes)
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

afterEach(async () => {
  cleanup();
  for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[open]")) dialog.close();
  for (const popover of document.querySelectorAll<HTMLElement>(":popover-open"))
    popover.hidePopover();
  for (const layer of document.querySelectorAll("[data-kb-top-layer]")) layer.remove();
  await Promise.all([
    drainOverlayWrites(),
    emulateMedia({ reducedMotion: "no-preference", forcedColors: "none" }),
  ]);
  for (const el of roots) restoreAttributes(el);
  window.scrollTo(0, 0);
});
