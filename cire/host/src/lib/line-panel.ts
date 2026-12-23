import { toast } from "@shared/toast";
import { createSignal, flush, onCleanup } from "solid-js";

import type { LineResult } from "./budget-writes";
import { haptic } from "./touch-feedback";

/** Which control sent the write that is out, so that one alone says it is working. */
export type LineAction = "add" | "choose" | "unlink" | "quote";

/** One write, and the row it is for. */
export interface LineWrite<T> {
  row: string;
  as: LineAction;
  /** Close the row's panel once it is saved. */
  closes: boolean;
  send: () => Promise<LineResult<T>>;
}

/**
 * The one panel a list has open for a budget link, by the row it is under. Held
 * above the list, so a row that is drawn again keeps its panel. A panel closed
 * with focus in it hands focus to `toggleOf`; `drop` closes the panel of a row
 * that is going, and leaves focus to whatever took it.
 *
 * `busy` is whether any write is out, and `out` what is out for one row. `run`
 * sends one write at a time, and resolves to its answer, or to `null` when
 * it was refused or not sent. An answer touches only the panel it was sent
 * under: where that one has been closed, or its row or screen has gone, a
 * refusal is a toast. Call it as the screen is set up.
 */
export function createLinePanel(toggleOf: (rowId: string) => HTMLElement | null | undefined) {
  const [open, setOpen] = createSignal<{ rowId: string } | null>(null);
  const [out, setOut] = createSignal<{ row: string; as: LineAction } | null>(null);
  const [refusal, setRefusal] = createSignal<string | null>(null);
  let up = true;
  onCleanup(() => {
    up = false;
  });

  const close = () => {
    const was = open();
    if (!was) return;
    setOpen(null);
    setRefusal(null);
    flush();
    if (document.activeElement !== document.body) return;
    toggleOf(was.rowId)?.focus({ preventScroll: true });
  };

  return {
    isOpen: (rowId: string) => open()?.rowId === rowId,
    show: (rowId: string) => {
      setRefusal(null);
      setOpen({ rowId });
    },
    close,
    drop: (rowId: string) => {
      if (open()?.rowId !== rowId) return;
      setOpen(null);
      setRefusal(null);
    },
    busy: () => out() !== null,
    out: (rowId: string): LineAction | null => {
      const now = out();
      return now?.row === rowId ? now.as : null;
    },
    refusal,
    async run<T>({ row, as, closes, send }: LineWrite<T>): Promise<T | null> {
      if (out()) return null;
      const now = open();
      const under = now?.rowId === row ? now : null;
      if (under) setRefusal(null);
      setOut({ row, as });
      const result = await send();
      setOut(null);
      const here = up && under !== null && open() === under;
      if (result.ok) {
        haptic("commit");
        if (closes && here) close();
        return result.answer;
      }
      if (result.refused === null) return null;
      haptic("reject");
      if (here) setRefusal(result.refused);
      else toast.error(result.refused);
      return null;
    },
  };
}
