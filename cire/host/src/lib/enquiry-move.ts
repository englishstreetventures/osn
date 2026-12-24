import { createEffect, createSignal, untrack } from "solid-js";

import { enquiryIsGone, fetchEnquiryReach, type MovedEnquiry, moveEnquiry } from "./enquiries-api";
import type { EnquiryListItem } from "./enquiries-store";

type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Where an email enquiry stands with its move to a conversation: it can move,
 * the move is out, or the move found that the vendor still replies by email.
 * That answer is `just_unchanged` while the thread it landed on stays open.
 */
export type EnquiryMoveState = "offered" | "moving" | "just_unchanged" | "unchanged";

interface EnquiryMoveOptions {
  weddingId: string;
  authFetch: AuthFetch;
  /** The open thread's enquiry, when the reader can write; `null` otherwise. */
  enquiry: () => EnquiryListItem | null;
  /** The enquiry is a conversation now. */
  onMoved: (from: EnquiryListItem, now: MovedEnquiry) => void;
  /** The move changed nothing. */
  onUnchanged: (enquiry: EnquiryListItem) => void;
  /** The wedding has no such enquiry any more. */
  onGone: (enquiry: EnquiryListItem) => void;
  onFailed: (error: unknown) => void;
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
    const { sharing } = await fetchEnquiryReach(authFetch, weddingId, directoryVendorId);
    if (sharing?.enquired === "can_move") set(id, "offered");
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
      if (left !== null && left !== id && untrack(states).get(left) === "just_unchanged") {
        set(left, "unchanged");
      }
    },
  );

  return {
    state: (id: string): EnquiryMoveState | null => states().get(id) ?? null,
    async move(enquiry: EnquiryListItem): Promise<void> {
      if (states().get(enquiry.id) !== "offered") return;
      set(enquiry.id, "moving");
      try {
        const now = await moveEnquiry(options.authFetch, options.weddingId, enquiry.id);
        const moved = now.routing === "thread";
        set(enquiry.id, moved ? null : openId === enquiry.id ? "just_unchanged" : "unchanged");
        if (moved) options.onMoved(enquiry, now);
        else options.onUnchanged(enquiry);
      } catch (error) {
        const gone = enquiryIsGone(error);
        set(enquiry.id, gone ? null : "offered");
        if (gone) options.onGone(enquiry);
        else options.onFailed(error);
      }
    },
  };
}
