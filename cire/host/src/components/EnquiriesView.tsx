import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { createResource, createSignal, onMount, Show } from "solid-js";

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

  onMount(() => {
    ensureEnquiriesLoaded(props.weddingId, () => fetchEnquiries(authFetch, props.weddingId)).catch(
      (err) => {
        if (isAuthExpired(err)) redirectToLogin();
      },
    );
  });

  const enquiries = () => enquiriesAccessor(props.weddingId)() ?? [];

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

  const [messages, { mutate, refetch }] = createResource(selectedId, async (id) => {
    try {
      return { enquiryId: id, items: await fetchMessages(authFetch, props.weddingId, id) };
    } catch (err) {
      if (isAuthExpired(err)) redirectToLogin();
      throw err;
    }
  });

  const messagesFor = (enquiryId: string): EnquiryMessage[] => {
    if (messagesError()) return [];
    const loaded = messages();
    return loaded && loaded.enquiryId === enquiryId ? loaded.items : [];
  };

  const messagesError = () => (messages.loading ? undefined : messages.error);

  const handleSend = async (message: string) => {
    const id = selectedId();
    if (!id) return;
    const sent = await replyEnquiry(authFetch, props.weddingId, id, message);
    const current = selectedEnquiry();
    if (current) {
      const now = Date.now();
      upsertCachedEnquiry(props.weddingId, { ...current, lastMessageAt: now, updatedAt: now });
    }
    const loaded = messagesError() ? undefined : messages();
    if (loaded && loaded.enquiryId === id && !messages.loading) {
      mutate({ enquiryId: id, items: [sent, ...loaded.items] });
    } else if (selectedId() === id) {
      await refetch();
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
        <div classList={{ "@max-3xl/enquiries:hidden": selectedId() !== null }}>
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
              loading={messages.loading}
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
