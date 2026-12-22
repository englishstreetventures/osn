import { type Accessor, createSignal, onCleanup } from "solid-js";

/**
 * The time now, moved on just after each local midnight, so whatever counts
 * by day (a countdown, tasks due soon) turns over with the date. Call inside a
 * component: the timer stops with its owner. Outside a browser it holds the
 * time it was created.
 */
export function createDayClock(): Accessor<number> {
  const [nowMs, setNowMs] = createSignal(Date.now());
  if (typeof window !== "undefined") {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleMidnight = () => {
      const now = new Date();
      const next = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        5,
      ).getTime();
      timer = setTimeout(
        () => {
          setNowMs(Date.now());
          scheduleMidnight();
        },
        Math.max(1000, next - now.getTime()),
      );
    };
    scheduleMidnight();
    onCleanup(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
  }
  return nowMs;
}
