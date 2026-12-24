import { createSharedSignal } from "./shared-signal";

/**
 * The rows of one kind that are being deleted, by id. A cache keeps what it
 * holds and leaves these out as it is read, so a read that lands while the undo
 * toast is up, or crosses the DELETE, brings nothing back. `show` puts a row back
 * as the cache holds it by then: Undo, or a refused delete. `ids` is reactive.
 */
export function createHiddenRows() {
  const [ids, setIds] = createSharedSignal<ReadonlySet<string>>(new Set());
  return {
    ids,
    hide: (id: string) => {
      setIds((now) => new Set(now).add(id));
    },
    show: (id: string) => {
      setIds((now) => {
        const rest = new Set(now);
        rest.delete(id);
        return rest;
      });
    },
    reset: () => {
      setIds(new Set<string>());
    },
  };
}
