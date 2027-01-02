import { createRenderEffect } from "solid-js";

/** Puts every input under `holder` into `checked` before `onSettled` runs, as a
 *  browser restoring a form does. */
export function Restore(props: { holder: () => HTMLElement | undefined; checked: boolean }) {
  createRenderEffect(
    () => props.holder(),
    (holder) => {
      for (const input of holder?.querySelectorAll("input") ?? []) input.checked = props.checked;
    },
  );
  return null;
}
