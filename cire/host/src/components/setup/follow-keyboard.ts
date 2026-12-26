import { isWide } from "./layout";

const SHORT = 500;
const LOW = 320;
const TYPED_IN = "input:not([type=radio])";

/**
 * Keeps setup's frame on the part of the window a keyboard leaves in sight: iOS
 * keeps the window's height and moves the page instead. The narrow layout with
 * little height left, for a keyboard or for any other reason, takes `data-tight`
 * and a smaller picture. That goes by the height alone: were it to change with
 * what has focus, a button would move from under the press that took it. With
 * 320px or less it takes `data-low` in either layout, and its foot scrolls with
 * the page. As the height changes the field typed in is brought into view. The
 * function it answers stops it.
 */
export function followKeyboard(frame: HTMLElement): () => void {
  const seen = window.visualViewport;
  const stage = frame.querySelector(".sc-stage")!;
  let held = 0;
  const measure = () => {
    const part = seen?.scale === 1 ? seen : null;
    const height = part?.height ?? window.innerHeight;
    const isCovered = part !== null && (window.innerHeight - height > 1 || part.offsetTop > 0);
    const isNarrow = !isWide(stage);
    if (isCovered) frame.style.setProperty("--frame-h", `${height}px`);
    else frame.style.removeProperty("--frame-h");
    frame.style.height = isCovered ? `${height}px` : "";
    frame.style.top = isCovered ? `${part.offsetTop}px` : "";
    frame.toggleAttribute("data-tight", isNarrow && height < SHORT);
    frame.toggleAttribute("data-low", height <= LOW);
    if (height === held) return;
    held = height;
    const typed = document.activeElement;
    if (!(isNarrow || isCovered) || !typed?.matches(TYPED_IN)) return;
    requestAnimationFrame(() => typed.scrollIntoView({ block: "nearest" }));
  };
  measure();
  const heard: [EventTarget | null, string][] = [
    [seen, "resize"],
    [seen, "scroll"],
    [window, "resize"],
  ];
  for (const [target, name] of heard) target?.addEventListener(name, measure);
  return () => {
    for (const [target, name] of heard) target?.removeEventListener(name, measure);
  };
}
