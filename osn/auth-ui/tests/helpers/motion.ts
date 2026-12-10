/**
 * Names an exit animation on every dialog that never ends, as in a tab the
 * browser has hidden, where Chromium runs no animation and so fires no
 * `animationend`.
 *
 * happy-dom runs no animation, so `@shared/ui`'s exit hold (`exit-hold.ts`)
 * lets a closed dialog go at once. Here every dialog also reports one running
 * animation whose `finished` never settles, as that hold reads it, and the
 * hold keeps the dialog drawn. Returns the cleanup.
 */
export function exitThatNeverEnds(): () => void {
  const style = document.createElement("style");
  style.textContent = '[role="dialog"] { animation-name: exit-that-never-ends; }';
  document.head.append(style);

  const scope = globalThis as { CSSAnimation?: unknown };
  const hadCssAnimation = "CSSAnimation" in scope;
  const ownCssAnimation = scope.CSSAnimation;
  if (!hadCssAnimation) scope.CSSAnimation = function CSSAnimation() {};
  const ownGetAnimations = Object.getOwnPropertyDescriptor(Element.prototype, "getAnimations");
  const never = {
    playState: "running",
    timeline: document.timeline,
    effect: { getComputedTiming: () => ({ endTime: 1_000 }) },
    finished: new Promise<never>(() => {}),
  } as unknown as Animation;
  Object.defineProperty(Element.prototype, "getAnimations", {
    configurable: true,
    writable: true,
    value(this: Element): Animation[] {
      return this.matches('[role="dialog"]') ? [never] : [];
    },
  });

  return () => {
    style.remove();
    if (hadCssAnimation) scope.CSSAnimation = ownCssAnimation;
    else delete scope.CSSAnimation;
    if (ownGetAnimations)
      Object.defineProperty(Element.prototype, "getAnimations", ownGetAnimations);
    else delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
  };
}
