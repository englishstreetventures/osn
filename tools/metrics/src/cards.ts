import type { Card } from "../../pr-metrics/index.ts";

const modules = import.meta.glob<Card>("../../../.claude/metrics/*.json", {
  eager: true,
  import: "default",
});

export const cards: Card[] = Object.entries(modules)
  .toSorted(([a], [b]) => a.localeCompare(b))
  .map(([, card]) => card);
