import { toast } from "@shared/toast";
import { createSignal, onCleanup } from "solid-js";

/**
 * What a form's writes were refused for, by the field each was for. A refusal
 * that arrives once the form has gone is a toast, since nothing is left to say
 * it under. Call it as the form is set up.
 *
 * `at` is what to say under a field, as `Field` takes it. `say` says it, or
 * with `null` takes back what was said there. `inToast` is for the toast, where
 * the message speaks of the form.
 */
export function createRefusals<Where extends string>() {
  const [said, setSaid] = createSignal<ReadonlyMap<Where, string>>(new Map());
  let up = true;
  onCleanup(() => {
    up = false;
  });
  return {
    at: (where: Where): string[] => {
      const message = said().get(where);
      return message ? [message] : [];
    },
    say: (where: Where, message: string | null, inToast = message) => {
      if (!up) {
        if (inToast !== null) toast.error(inToast);
        return;
      }
      setSaid((all) => {
        const next = new Map(all);
        if (message === null) next.delete(where);
        else next.set(where, message);
        return next;
      });
    },
  };
}
