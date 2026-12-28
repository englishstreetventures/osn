import { type Accessor, createSignal, onSettled } from "solid-js";

import { thisMonth } from "../../../lib/wedding-month";

const LOOK_AGAIN_MS = 30_000;

/** The month it is now (`YYYY-MM`), looked at again while the page is open, so
 *  one left open turns over with it. It stops with the component it is made in. */
export function createThisMonth(): Accessor<string> {
  const [month, setMonth] = createSignal(thisMonth());
  onSettled(() => {
    const look = () => void setMonth(thisMonth());
    const every = setInterval(look, LOOK_AGAIN_MS);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      clearInterval(every);
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  });
  return month;
}
