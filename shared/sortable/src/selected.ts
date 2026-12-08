import { createProjection } from "solid-js";

import type { Id } from "./types";

/**
 * `isSelected(id)`: whether `id` is the one `source` names. A read subscribes
 * to its own id only, so when the choice moves, only the two rows whose answer
 * flips re-run: the one it left and the one it reached.
 */
export function createSelected(source: () => Id | null): (id: Id) => boolean {
  const chosen = createProjection<Record<string, true>>((draft) => {
    const next = source();
    for (const key of Object.keys(draft)) if (key !== String(next)) delete draft[key];
    if (next !== null) draft[String(next)] = true;
  }, {});
  return (id) => chosen[String(id)] === true;
}
