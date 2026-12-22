import { toast } from "@shared/toast";
import { createSignal, flush } from "solid-js";

import type { LineResult } from "./budget-writes";
import { haptic } from "./touch-feedback";

/**
 * The one panel a list has open for a budget link, by the row it is under. Held
 * above the list, so a row that is drawn again keeps its panel. A panel closed
 * with focus in it hands focus to `toggleOf`; a write refused after its panel
 * was closed says so in a toast. `run` sends one write at a time, and resolves
 * to its answer, or to `null` when it was refused or not sent.
 */
export function createLinePanel(toggleOf: (rowId: string) => HTMLElement | null | undefined) {
  const [open, setOpen] = createSignal<{ rowId: string } | null>(null);
  const [saving, setSaving] = createSignal(false);
  const [refusal, setRefusal] = createSignal<string | null>(null);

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
    saving,
    refusal,
    async run<T>(write: () => Promise<LineResult<T>>): Promise<T | null> {
      if (saving()) return null;
      const under = open();
      setRefusal(null);
      setSaving(true);
      const result = await write();
      setSaving(false);
      if (result.ok) {
        haptic("commit");
        return result.answer;
      }
      if (result.refused === null) return null;
      haptic("reject");
      if (under && open() === under) setRefusal(result.refused);
      else toast.error(result.refused);
      return null;
    },
  };
}
