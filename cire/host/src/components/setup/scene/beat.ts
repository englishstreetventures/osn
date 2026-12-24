import { type Accessor, onCleanup } from "solid-js";

import { createSharedSignal } from "../../../lib/shared-signal";
import { haptic } from "../../../lib/touch-feedback";
import { still, wait } from "./motion";

/** What the envelope is doing: closing while the last save is out, and pressed once the seal is down. */
export type Beat = "idle" | "closing" | "pressed";

const CLOSE_MS = 540;
const IMPACT_MS = 105;
const PRESS_MS = 300;
const REOPENED_MS = 1_200;

/** The envelope at setup's last press. */
export interface Envelope {
  beat: Accessor<Beat>;
  /** For a moment after a refusal, so the flap is up before the card rises. */
  reopened: Accessor<boolean>;
  /** Puts the card in and shuts the flap, with the seal held above it. Answers
   *  once it is shut; one already shut, or on its way, is not shut again. */
  close: () => Promise<void>;
  /** Presses the seal down, and answers once it has settled. */
  press: () => Promise<void>;
  /** Opens it again, for a save that was refused. */
  open: () => void;
}

/** The envelope, open. It stops with the component it is made in. */
export function createEnvelope(): Envelope {
  const [beat, setBeat] = createSharedSignal<Beat>("idle");
  const [reopened, setReopened] = createSharedSignal(false);
  let shut: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gone = false;
  onCleanup(() => {
    gone = true;
    clearTimeout(timer);
  });
  return {
    beat,
    reopened,
    close: () => {
      if (!shut) {
        clearTimeout(timer);
        setReopened(false);
        setBeat("closing");
        shut = wait(still() ? 0 : CLOSE_MS);
      }
      return shut;
    },
    press: () => {
      setBeat("pressed");
      void wait(still() ? 0 : IMPACT_MS).then(() => (gone ? undefined : haptic("commit")));
      return wait(PRESS_MS);
    },
    open: () => {
      shut = null;
      setReopened(true);
      timer = setTimeout(() => setReopened(false), REOPENED_MS);
      setBeat("idle");
    },
  };
}
