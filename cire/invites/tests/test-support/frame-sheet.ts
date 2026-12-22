import type { FrameId } from "@cire/invite-frames";

const SHEETS = import.meta.glob<string>("../../src/frames/*/page.css", {
  eager: true,
  query: "?inline",
  import: "default",
});

export function wearFrame(id: FrameId): void {
  const css = SHEETS[`../../src/frames/${id}/page.css`];
  if (!css) throw new Error(`no stylesheet for the ${id} frame`);
  const worn =
    document.head.querySelector<HTMLStyleElement>("style[data-frame-sheet]") ??
    document.head.appendChild(document.createElement("style"));
  if (worn.dataset.frameSheet === id) return;
  worn.dataset.frameSheet = id;
  worn.textContent = css;
}
