import type { JSX } from "@solidjs/web";

/**
 * Gives a caller's `ref` the element, for a component that needs the element
 * too. Call it inside the component's own ref callback: a `ref` read in the
 * component's body is read once, and Solid's dev build reports it.
 */
export function passRef<T extends Element>(ref: JSX.Ref<T>, el: T): void {
  if (typeof ref === "function") ref(el);
  else if (Array.isArray(ref)) for (const each of ref) passRef(each, el);
}
