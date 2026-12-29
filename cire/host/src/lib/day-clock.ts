import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { type Accessor, createSignal, onCleanup } from "solid-js";

import { addDays, localDay } from "./days";

/**
 * The time now, moved on just after each local midnight, so whatever counts
 * by day (a countdown, tasks due soon) turns over with the date. Call inside a
 * component: the timer stops with its owner. Outside a browser it holds the
 * time it was created.
 */
export function createDayClock(): Accessor<number> {
  const [nowMs, setNowMs] = createSignal(epochMilliseconds());
  if (typeof window !== "undefined") {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleMidnight = () => {
      const now = epochMilliseconds();
      const next = isoToEpochMilliseconds(`${addDays(localDay(now), 1)}T00:00:05`);
      timer = setTimeout(
        () => {
          setNowMs(epochMilliseconds());
          scheduleMidnight();
        },
        Math.max(1000, next - now),
      );
    };
    scheduleMidnight();
    onCleanup(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
  }
  return nowMs;
}
