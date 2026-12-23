const DESK_FROM = 896;
const SHORT = 560;
const TYPED_IN = "input:not([type=radio])";

/**
 * Keeps setup's frame on the part of the window a keyboard leaves in sight: iOS
 * keeps the window's height and moves the page instead. In a narrow window with
 * little height left, `data-tight` shrinks the picture to a strip, and the field
 * typed in is brought into view. The function it answers stops it.
 */
export function followKeyboard(frame: HTMLElement): () => void {
  const seen = window.visualViewport;
  const measure = () => {
    const part = seen?.scale === 1 ? seen : null;
    const height = part?.height ?? window.innerHeight;
    frame.style.setProperty("--frame-h", `${height}px`);
    frame.style.height = `${height}px`;
    frame.style.top = `${part?.offsetTop ?? 0}px`;
    const typing = document.activeElement?.matches(TYPED_IN) ?? false;
    const tight = window.innerWidth < DESK_FROM && height < SHORT && typing;
    frame.toggleAttribute("data-tight", tight);
    if (!tight) return;
    requestAnimationFrame(() => document.activeElement?.scrollIntoView({ block: "nearest" }));
  };
  measure();
  const heard: [EventTarget | null, string][] = [
    [seen, "resize"],
    [seen, "scroll"],
    [window, "resize"],
    [frame, "focusin"],
    [frame, "focusout"],
  ];
  for (const [target, name] of heard) target?.addEventListener(name, measure);
  return () => {
    for (const [target, name] of heard) target?.removeEventListener(name, measure);
  };
}
