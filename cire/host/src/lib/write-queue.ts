/**
 * Sends the writes to one row one at a time, in the order they were asked for.
 * Each answer is the whole row, so one that crossed another would put old
 * values back, on the screen or in the database. A first write goes at once,
 * and a write that failed does not hold up the next.
 */
export function createWriteQueue(): <T>(rowId: string, send: () => Promise<T>) => Promise<T> {
  const last = new Map<string, Promise<unknown>>();
  return (rowId, send) => {
    const before = last.get(rowId);
    const turn = (before ? before.then(send, send) : send()).finally(() => {
      if (last.get(rowId) === turn) last.delete(rowId);
    });
    last.set(rowId, turn);
    return turn;
  };
}
