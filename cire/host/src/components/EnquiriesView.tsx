import Loading from "@cire/ui/loading";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createMemo, createSignal, onSettled, Show } from "solid-js";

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
  /** The wedding's currency; `null` until it is read. */
  currency: string | null;
  canEdit: boolean;
}

export default function EnquiriesView(props: EnquiriesViewProps) {
  const { authFetch, activeProfileId } = useAuth();
  const [selectedId, setSelectedId] = createSignal<string | null>(null);

  const [readFailed, setReadFailed] = createSignal(false);
  onSettled(() => {
    ensureEnquiriesLoaded(props.weddingId, () => fetchEnquiries(authFetch, props.weddingId)).catch(
      (err) => {
        if (isAuthExpired(err)) redirectToLogin();
        else setReadFailed(true);
      },
    );
  });

  const read = createMemo(enquiriesAccessor(props.weddingId));
  const enquiries = () => read() ?? [];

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
      if (isAuthExpired(err)) redirectToLogin();
      else toast.error(enquiryErrorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  };

  const selectedEnquiry = () => {
    const id = selectedId();
    if (!id) return null;
    return enquiries().find((e) => e.id === id) ?? null;
  };

  type Thread =
    | { enquiryId: string; items: EnquiryMessage[] }
    | { enquiryId: string; error: unknown };
  const [messages, setMessages] = createSignal<Thread | null>(null);
  const [messagesLoading, setMessagesLoading] = createSignal(false);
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

  const messagesFor = (enquiryId: string): EnquiryMessage[] => {
    const loaded = messages();
    return loaded && "items" in loaded && loaded.enquiryId === enquiryId ? loaded.items : [];
  };

  const messagesError = () => {
    const loaded = messages();
    return !messagesLoading() && loaded && "error" in loaded ? loaded.error : undefined;
  };

  const handleSend = async (message: string) => {
    const id = selectedId();
    if (!id) return;
    const sent = await replyEnquiry(authFetch, props.weddingId, id, message);
    const current = selectedEnquiry();
    if (current) {
      const now = Date.now();
      upsertCachedEnquiry(props.weddingId, { ...current, lastMessageAt: now, updatedAt: now });
    }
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
    <div class="@container/enquiries flex flex-col gap-4">
      <div class="flex flex-col gap-4 @3xl/enquiries:grid @3xl/enquiries:grid-cols-[minmax(20rem,28rem)_minmax(0,1fr)] @3xl/enquiries:items-start">
        <div class={{ "@max-3xl/enquiries:hidden": selectedId() !== null }}>
          <Show
            when={read() !== null}
            fallback={
              <Show when={readFailed()} fallback={<Loading label="Loading enquiries…" />}>
                <Notice tone="danger" alert>
                  Couldn't load your enquiries. Refresh to try again.
                </Notice>
              </Show>
            }
          >
            <EnquiryInbox
              items={enquiries()}
              currency={props.currency}
              canEdit={props.canEdit}
              selectedId={selectedId()}
              onOpen={setSelectedId}
              hasMore={hasMore()}
              loadingMore={loadingMore()}
              onLoadMore={handleLoadMore}
            />
          </Show>
        </div>

        <Show
          keyed
          when={selectedEnquiry()?.id ?? null}
          fallback={
            <p class="border-border bg-surface/10 text-text-muted text-ui-sm hidden rounded-sm border border-dashed px-4 py-6 italic @3xl/enquiries:block">
              Pick an enquiry to read the conversation and reply.
            </p>
          }
        >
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
