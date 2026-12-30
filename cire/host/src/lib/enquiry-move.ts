import { createEffect, createSignal, untrack } from "solid-js";

import {
  enquiryIsGone,
  fetchEnquiryReach,
  moveEnquiry,
  type MoveOutcome,
  type WrittenEnquiry,
} from "./enquiries-api";
import type { EnquiryListItem } from "./enquiries-store";

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** An enquiry that stays an email: why, and whether a press here just found that out. */
export interface MoveKept {
  kept: Exclude<MoveOutcome, "moved">;
  justNow: boolean;
}

/**
 * Where an email enquiry stands with its move to a conversation: it can move,
 * the move is out, or it stays an email.
 */
export type EnquiryMoveState = "offered" | "moving" | MoveKept;

interface EnquiryMoveOptions {
  weddingId: string;
  authFetch: AuthFetch;
  /** The open thread's enquiry, when the reader can write; `null` otherwise. */
  enquiry: () => EnquiryListItem | null;
  /** The enquiry is a conversation now. */
  onMoved: (from: EnquiryListItem, now: WrittenEnquiry) => void;
  /** The vendor has left Cire, so the enquiry is closed, whatever became of the move. */
  onClosed: (from: EnquiryListItem, now: WrittenEnquiry) => void;
  /** The move changed nothing. */
  onUnchanged: (enquiry: EnquiryListItem) => void;
  /** The wedding has no such enquiry any more. */
  onGone: (enquiry: EnquiryListItem) => void;
  onFailed: (error: unknown, enquiry: EnquiryListItem) => void;
}

/**
 * The move of an open email enquiry to a conversation in Cire. Whether it can
 * move is asked once for each enquiry while the view is open, because that read
 * shares a limit with the enquiry dialog. `state` is `null` for an enquiry
 * there is nothing to say of.
 */
export function createEnquiryMove(options: EnquiryMoveOptions) {
  const [states, setStates] = createSignal<ReadonlyMap<string, EnquiryMoveState>>(new Map());
  const asked = new Set<string>();
  const set = (id: string, state: EnquiryMoveState | null) =>
    setStates((now) => {
      const next = new Map(now);
      if (state === null) next.delete(id);
      else next.set(id, state);
      return next;
    });

  const ask = async ({ id, directoryVendorId }: EnquiryListItem) => {
    const { authFetch, weddingId } = options;
    const { sharing } = await fetchEnquiryReach(authFetch, weddingId, directoryVendorId, {
      forThread: true,
    });
    if (sharing?.enquired === "can_move") set(id, "offered");
    if (sharing?.enquired === "sender_left") set(id, { kept: "sender_left", justNow: false });
  };

  createEffect(
    () => {
      const enquiry = options.enquiry();
      return enquiry?.routing === "email" && enquiry.status === "open" ? enquiry : null;
    },
    (enquiry) => {
      if (!enquiry || asked.has(enquiry.id)) return;
      asked.add(enquiry.id);
      void ask(enquiry);
    },
  );

  let openId: string | null = null;
  createEffect(
    () => options.enquiry()?.id ?? null,
    (id) => {
      const left = openId;
      openId = id;
      if (left === null || left === id) return;
      const state = untrack(states).get(left);
      if (typeof state === "object") set(left, { ...state, justNow: false });
    },
  );

  return {
    state: (id: string): EnquiryMoveState | null => states().get(id) ?? null,
    async move(enquiry: EnquiryListItem): Promise<void> {
      if (states().get(enquiry.id) !== "offered") return;
      set(enquiry.id, "moving");
      try {
        const { enquiry: now, outcome } = await moveEnquiry(
          options.authFetch,
          options.weddingId,
          enquiry.id,
        );
        if (now.status === "closed") {
          set(enquiry.id, null);
          options.onClosed(enquiry, now);
        } else if (outcome === "moved") {
          set(enquiry.id, null);
          options.onMoved(enquiry, now);
        } else {
          set(enquiry.id, { kept: outcome, justNow: openId === enquiry.id });
          options.onUnchanged(enquiry);
        }
      } catch (error) {
        const gone = enquiryIsGone(error);
        set(enquiry.id, gone ? null : "offered");
        if (gone) options.onGone(enquiry);
        else options.onFailed(error, enquiry);
      }
    },
  };
}
