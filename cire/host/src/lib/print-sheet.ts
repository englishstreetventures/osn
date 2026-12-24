import { type Accessor, createSignal, flush, onSettled } from "solid-js";

/**
 * Whether the view should have its paper form in the document now, for a view
 * that has one: true from `beforeprint` to `afterprint`, while `ready` says
 * there is something to put on paper. Then the view draws the sheet into a
 * `[data-print-sheet]` child of `<body>`, and `<html>` carries the same
 * attribute, so printing shows the sheet alone (`global.css` §Print sheet).
 * When `ready` says no, the page prints as it looks.
 *
 * The browser takes the page as `beforeprint` returns, so both are in place
 * before it does. A view that goes while the page prints takes them with it.
 */
export function createPrintSheet(ready: () => boolean): Accessor<boolean> {
  const [printing, setPrinting] = createSignal(false);
  onSettled(() => {
    const before = () => {
      if (!ready()) return;
      document.documentElement.setAttribute("data-print-sheet", "");
      setPrinting(true);
      flush();
    };
    const after = () => {
      setPrinting(false);
      flush();
      document.documentElement.removeAttribute("data-print-sheet");
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
      after();
    };
  });
  return printing;
}
