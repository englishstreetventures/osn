import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { createEffect, createSignal } from "solid-js";

import { rsvpDeadlineState, RSVP_SOON_WINDOW_DAYS, type RsvpDeadlineState } from "./rsvp-deadline";
import type { RsvpDeadline } from "./types";

const MAX_TIMEOUT_MS = 2_147_483_647;

const SOON_WINDOW_MS = RSVP_SOON_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/**
 * Where the wedding's RSVP deadline stands, as a reactive accessor.
 *
 * The claim payload's `closed` flag is a snapshot — a guest can leave the
 * invite open across the deadline, and a stale "Respond" button that leads to a
 * server 403 is a worse experience than one that simply locks. So this waits
 * for the moment the state changes and re-derives it. Nothing polls; nothing
 * wakes a sleeping phone.
 *
 * The API remains the authority: every write is re-checked server-side.
 */
export function createRsvpDeadlineState(
  deadline: () => RsvpDeadline | null | undefined,
): () => RsvpDeadlineState | null {
  const [now, setNow] = createSignal(epochMilliseconds(), { equals: false });

  createEffect(
    (): { delay: number } | null => {
      const current = deadline();
      const nowMs = now();
      if (!current) return null;
      const closesAt = isoToEpochMilliseconds(current.closesAt);
      if (Number.isNaN(closesAt)) return null;

      const soonAt = closesAt - SOON_WINDOW_MS;
      const next = nowMs < soonAt ? soonAt : closesAt;

      const delay = next - nowMs;
      if (delay <= 0 || delay > MAX_TIMEOUT_MS) return null;
      return { delay };
    },
    (wait) => {
      if (!wait) return;
      const timer = setTimeout(() => setNow(epochMilliseconds()), wait.delay + 1000);
      return () => clearTimeout(timer);
    },
  );

  return () => rsvpDeadlineState(deadline(), now());
}
