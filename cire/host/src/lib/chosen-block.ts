/** An unchosen block at rest: the hairline and the resting clock, no hover. */
export const BLOCK_REST = "border-border duration-(--dur-fast) ease-(--ease-out)";

/** An unchosen block that is itself the control, a whole `<label>`: halfway anywhere over it. */
export const BLOCK_IDLE = `${BLOCK_REST} hover:border-gold-mark/50 hover:ring-1 hover:ring-gold-mark/30`;

export const BLOCK_CHOSEN =
  "border-gold-mark ring-2 ring-gold-mark/60 duration-(--dur-base) ease-(--ease-in-out)";
