import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { createEffect, createSignal, onSettled, Show } from "solid-js";

import { isAuthExpired, redirectToLogin } from "../lib/api";
import {
  addEnquiryToBudget,
  enquiryErrorMessage,
  fetchEnquiries,
  fetchMessages,
  replyEnquiry,
} from "../lib/enquiries-api";
import {
  enquiriesAccessor,
  enquiriesNextCursor,
  ensureEnquiriesLoaded,
  type EnquiryMessage,
  loadMoreEnquiries,
  upsertCachedEnquiry,
} from "../lib/enquiries-store";
import EnquiryInbox from "./EnquiryInbox";
import EnquiryThread from "./EnquiryThread";

interface EnquiriesViewProps {
  weddingId: string;
  currency: string;
  canEdit: boolean;
}

export default function EnquiriesView(props: EnquiriesViewProps) {
  const { authFetch, activeProfileId } = useAuth();
  const [selectedId, setSelectedId] = createSignal<string | null>(null);

  onSettled(() => {
    ensureEnquiriesLoaded(props.weddingId, () => fetchEnquiries(authFetch, props.weddingId)).catch(
      // Was a hand-inlined copy of this predicate, and a strictly narrower one:
      // it read `_tag` first and returned false for ANY other tag, never falling
      // through to the printout check that catches an Effect-wrapped failure. An
      // expiry here left the organiser on an empty inbox instead of sign-in.
      // Every other view already used the shared helper.
      (err) => {
        if (isAuthExpired(err)) redirectToLogin();
      },
    );
  });

  // Reactive accessor for the enquiry list.
  const enquiries = () => enquiriesAccessor(props.weddingId)() ?? [];

  // The inbox arrives a page at a time; the cursor says whether another follows.
  const hasMore = () => enquiriesNextCursor(props.weddingId)() !== null;
  const [loadingMore, setLoadingMore] = createSignal(false);
  const handleLoadMore = async () => {
    if (loadingMore()) return;
    setLoadingMore(true);
    try {
      await loadMoreEnquiries(props.weddingId, (cursor) =>
        fetchEnquiries(authFetch, props.weddingId, cursor),
      );
    } catch (err) {
      // The store has already cleared the inbox: a refused page is the same
      // re-check as a refused reload.
      if (isAuthExpired(err)) redirectToLogin();
      else toast.error(enquiryErrorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  };

  // Find the selected enquiry by id from the cached list.
  const selectedEnquiry = () => {
    const id = selectedId();
    if (!id) return null;
    return enquiries().find((e) => e.id === id) ?? null;
  };

  // Fetch messages whenever the selected enquiry id changes. Each read is
  // started from an effect and written when it lands, so choosing a thread
  // shows it at once, loading, rather than holding the choice until its
  // messages arrive. The value carries the id it belongs to, because the last
  // read stays on screen while the next one is out — and since switching
  // threads no longer unmounts anything (see the keyed `Show` below), it would
  // render enquiry A's messages under enquiry B's name and quote for the length
  // of a round-trip. An expired session goes to sign-in, as the inbox's own
  // reads do; any other failure is kept, as a value, and shows in the thread.
  type Thread =
    | { enquiryId: string; items: EnquiryMessage[] }
    | { enquiryId: string; error: unknown };
  const [messages, setMessages] = createSignal<Thread | null>(null);
  const [messagesLoading, setMessagesLoading] = createSignal(false);
  // Only the newest read writes: one for a thread since left lands as nothing.
  let readSeq = 0;
  const readThread = async (id: string) => {
    const mine = ++readSeq;
    setMessagesLoading(true);
    let next: Thread;
    try {
      next = { enquiryId: id, items: await fetchMessages(authFetch, props.weddingId, id) };
    } catch (error) {
      if (isAuthExpired(error)) redirectToLogin();
      next = { enquiryId: id, error };
    }
    if (mine !== readSeq) return;
    setMessages(next);
    setMessagesLoading(false);
  };
  createEffect(selectedId, (id) => {
    if (id) void readThread(id);
  });

  /** Messages, but only ever the named enquiry's. A load in flight for a newly
   *  selected enquiry shows an empty thread with its loading line, never the
   *  previous vendor's correspondence. A re-fetch of the SAME enquiry (after
   *  sending a reply) still matches, so the thread doesn't blank out. Takes the
   *  id explicitly so the mounted thread is pinned to the enquiry it was created
   *  for rather than to whatever is selected now. */
  const messagesFor = (enquiryId: string): EnquiryMessage[] => {
    const loaded = messages();
    return loaded && "items" in loaded && loaded.enquiryId === enquiryId ? loaded.items : [];
  };

  /** The last read's failure, once no read is on its way: a failure kept from
   *  the previous enquiry is not shown under the next one while it loads. */
  const messagesError = () => {
    const loaded = messages();
    return !messagesLoading() && loaded && "error" in loaded ? loaded.error : undefined;
  };

  const handleSend = async (message: string) => {
    const id = selectedId();
    if (!id) return;
    const sent = await replyEnquiry(authFetch, props.weddingId, id, message);
    // Refresh the inbox row by writing through the LIVE signal, not by
    // invalidate-then-reload. A reload would reach the mounted inbox too, but
    // it would cost a page-sized round trip to learn one row's new timestamp,
    // and would put the inbox back to page one. The server's reply path sets
    // only `lastMessageAt` + `updatedAt` on this one row — never `status`,
    // which moves on quote, not on message — so the post-reply row is
    // derivable locally, and `upsertCachedEnquiry` re-sorts the list the way
    // the server orders it.
    //
    // No `else`: `selectedEnquiry()` is derived from this same cached list, so
    // a miss means the thread was never on screen and this handler could not
    // have run. There is no inbox row to refresh in that state.
    const current = selectedEnquiry();
    if (current) {
      const now = Date.now();
      upsertCachedEnquiry(props.weddingId, { ...current, lastMessageAt: now, updatedAt: now });
    }
    // Put the sent message into the thread rather than re-reading the whole
    // thread to learn one row the server has just handed back. First, because
    // the API lists a thread newest first. A thread still loading has no list
    // to add it to, and its load may have been sent before the reply, so it
    // is read again. A thread the organiser has left is not: opening it again
    // reads it fresh.
    const loaded = messages();
    if (loaded && "items" in loaded && loaded.enquiryId === id && !messagesLoading()) {
      setMessages({ enquiryId: id, items: [sent, ...loaded.items] });
    } else if (selectedId() === id) {
      await readThread(id);
    }
  };

  const handleAddToBudget = async () => {
    const id = selectedId();
    if (!id) return;
    try {
      await addEnquiryToBudget(authFetch, props.weddingId, id);
      toast.success("Added to budget");
    } catch (err) {
      toast.error(enquiryErrorMessage(err));
    }
  };

  return (
    // Master-detail, switched on the width this view actually gets rather than
    // the viewport's: narrow shows the inbox OR the thread (the classic
    // drill-in), wide shows both, so replying to a vendor no longer hides the
    // rest of the enquiries. Its own container (`@container/enquiries`) so the
    // switch survives the view being dropped into a narrower slot.
    <div class="@container/enquiries flex flex-col gap-4">
      <div class="flex flex-col gap-4 @3xl/enquiries:grid @3xl/enquiries:grid-cols-[minmax(20rem,28rem)_minmax(0,1fr)] @3xl/enquiries:items-start">
        {/* The inbox stays mounted while a thread is open and is hidden by CSS
            only on narrow layouts — so widening the panel mid-conversation
            reveals the list without a refetch, and `display: none` keeps its
            buttons out of the tab order when it isn't visible. */}
        <div class={{ "@max-3xl/enquiries:hidden": selectedId() !== null }}>
          <EnquiryInbox
            items={enquiries()}
            currency={props.currency}
            selectedId={selectedId()}
            onOpen={setSelectedId}
            hasMore={hasMore()}
            loadingMore={loadingMore()}
            onLoadMore={handleLoadMore}
          />
        </div>

        {/* `keyed` on the open enquiry's id, which is what makes the thread a
            NEW component per enquiry. Side by side, clicking another row while a
            reply is half-typed keeps this `Show` truthy — an unkeyed one would
            reuse the same `EnquiryThread` instance, leaving vendor A's draft in
            vendor B's send box (and its `sending` flag mid-flight). The old
            inbox-or-thread pair got that unmount boundary for free; now it has
            to be asked for. Keyed on the id rather than the row object so a list
            re-fetch after sending updates the header in place instead of
            remounting mid-conversation.

            `?? null` also covers a selection that no longer resolves — a
            re-fetch that dropped the enquiry falls back to the placeholder
            rather than rendering a thread with no subject. */}
        <Show
          keyed
          when={selectedEnquiry()?.id ?? null}
          fallback={
            // Wide-only: the detail column needs to say what it's for when
            // nothing is picked. Narrow has no second column to fill.
            <p class="border-border bg-surface/10 text-text-muted text-ui-sm hidden rounded-sm border border-dashed px-4 py-6 italic @3xl/enquiries:block">
              Pick an enquiry to read the conversation and reply.
            </p>
          }
        >
          {/* The keyed id is consumed deliberately: Solid's `Show` only *calls* a
              children function whose arity is ≥ 1 (it checks `children.length`),
              so a zero-argument `() => …` would be returned as a plain child and
              `keyed` would silently do nothing. Passing the id on to
              `messagesFor` also pins this instance's messages to the enquiry it
              was created for. */}
          {(enquiryId) => (
            <EnquiryThread
              enquiry={selectedEnquiry()!}
              messages={messagesFor(enquiryId)}
              loading={messagesLoading()}
              error={messagesError() ? enquiryErrorMessage(messagesError()) : null}
              ownProfileId={activeProfileId() ?? ""}
              currency={props.currency}
              canEdit={props.canEdit}
              onBack={() => setSelectedId(null)}
              onSend={handleSend}
              onAddToBudget={handleAddToBudget}
            />
          )}
        </Show>
      </div>
    </div>
  );
}
