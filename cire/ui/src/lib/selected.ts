import { createProjection } from "solid-js";

/**
 * `isSelected(key)`: whether `key` is the one `source` names. A read subscribes
 * to its own key only, so when the choice moves, only the two keys whose answer
 * flips re-run: the one it left and the one it reached.
 */
export function createSelected<K extends string | number>(
  source: () => K | null | undefined,
): (key: K) => boolean {
  const chosen = createProjection<Record<string, true>>((draft) => {
    const next = source();
    for (const key of Object.keys(draft)) if (key !== String(next)) delete draft[key];
    if (next !== null && next !== undefined) draft[String(next)] = true;
  }, {});
  return (key) => chosen[String(key)] === true;
}
