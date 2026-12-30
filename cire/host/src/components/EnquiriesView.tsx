import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createMemo, createSignal, flush, onSettled, Show, untrack } from "solid-js";

import { isAuthExpired, redirectToLogin } from "../lib/api";
import { budgetAccessor, type BudgetItemRow, ensureBudget } from "../lib/budget-store";
import { addLine, budgetWriter, linkLine } from "../lib/budget-writes";
import { createDeleteRefusal, isGone } from "../lib/delete-refusal";
import { hideEnquiry, isEnquiryDeleted, showEnquiry } from "../lib/deleted-enquiries";
import {
  invalidateDirectoryPage,
  markDirectoryEnquiryGone,
  markDirectoryEnquiryKept,
  markDirectoryEnquiryLeaving,
} from "../lib/directory-store";
import {
  endedConversation,
  enquiriesLostAccess,
  EnquiryApiError,
  enquiryErrorMessage,
  enquiryIsGone,
  enquirySignedOut,
  enquiryUrl,
  fetchEnquiries,
  fetchMessages,
  listingIsGone,
  movedWords,
  postEnquiryToBudget,
  replyEnquiry,
  type SentReply,
} from "../lib/enquiries-api";
import {
  enquiriesAccessor,
  enquiriesNextCursor,
  type EnquiryListItem,
  type EnquiryMessage,
  type InboxRefresh,
  invalidateEnquiries,
  loadMoreEnquiries,
  peekCachedEnquiries,
  refreshEnquiries,
  removeCachedEnquiry,
  upsertCachedEnquiry,
} from "../lib/enquiries-store";
import { createEnquiryMove } from "../lib/enquiry-move";
import { createLinePanel, type LineAction } from "../lib/line-panel";
import { haptic } from "../lib/touch-feedback";
import { deleteWithUndo } from "../lib/undo-delete";
import { inBudgetText, linesByVendor, linkableLines, saidOfAdd } from "../lib/vendor-budget";
import {
  enquiryKey,
  noteEnquiryDelete,
  noteVendorLeftCire,
  readVendors,
} from "../lib/vendor-writes";
import { invalidateVendors } from "../lib/vendors-store";
import { RETURN_FRESH_MS } from "../lib/wedding-cache";
import { needsSignIn } from "../lib/wedding-read";
import { isWeddingClosed } from "../lib/wedding-scope";
import EnquiryInbox from "./EnquiryInbox";
import EnquiryThread from "./EnquiryThread";
import PanelLoading from "./PanelLoading";

interface EnquiriesViewProps {
  weddingId: string;
  /** The wedding's currency; `null` until it is read. */
  currency: string | null;
  canEdit: boolean;
  /** The plan has no vendor list, so no budget to read a quote into. */
  listLocked?: boolean;
}

export default function EnquiriesView(props: EnquiriesViewProps) {
  const { authFetch, activeProfileId } = useAuth();
  const [selectedId, setSelectedId] = createSignal<string | null>(null);

  let inbox: HTMLDivElement | undefined;
  const inThread = (selector: string) =>
    document.querySelector<HTMLElement>(`[data-enquiry-thread] ${selector}`);
  const focusIfLost = (find: () => HTMLElement | null) => {
    flush();
    if (document.activeElement === document.body) find()?.focus();
  };
  const whereFocusIs = (): (() => HTMLElement | null) | null => {
    const focused = document.activeElement;
    const toInbox = () => inbox ?? null;
    if (inbox?.contains(focused)) return toInbox;
    return focused?.closest("[data-enquiry-thread]")
      ? () => inThread("textarea") ?? inThread("button") ?? toInbox()
      : null;
  };
  let focusAsReadEnds: ReturnType<typeof whereFocusIs> = null;
  const fetchPage = (cursor?: string) =>
    fetchEnquiries(authFetch, props.weddingId, cursor).finally(() => {
      focusAsReadEnds = whereFocusIs();
    });

  const [readFailed, setReadFailed] = createSignal(false);
  const readInbox = async (
    olderThanMs: number,
    clearsOnError: (err: unknown) => boolean,
  ): Promise<InboxRefresh> => {
    const { weddingId } = props;
    const before = new Map(peekCachedEnquiries(weddingId)?.map(({ id, status }) => [id, status]));
    const outcome = await refreshEnquiries(weddingId, () => fetchPage(), {
      olderThanMs,
      clearsOnError,
      keep: () => untrack(selectedId),
    });
    if (outcome === "dropped" && !isWeddingClosed(weddingId)) {
      return readInbox(olderThanMs, clearsOnError);
    }
    if (outcome === "read") {
      for (const { id, status, directoryVendorId } of peekCachedEnquiries(weddingId) ?? []) {
        const wasOpen = (before.get(id) ?? "closed") !== "closed";
        if (wasOpen && status === "closed") noteVendorLeftCire(weddingId, directoryVendorId);
      }
      if (focusAsReadEnds) focusIfLost(focusAsReadEnds);
    }
    return outcome;
  };
  const sayIfEmptied = () => {
    if (read() !== null) return;
    setReadFailed(true);
    if (focusAsReadEnds) focusIfLost(() => inbox ?? null);
  };
  const refreshInbox = () => readInbox(RETURN_FRESH_MS, enquiriesLostAccess);
  const loadInbox = () =>
    readInbox(Number.POSITIVE_INFINITY, () => true).catch((err: unknown) => {
      if (isAuthExpired(err)) redirectToLogin();
      else sayIfEmptied();
    });
  onSettled(() => void loadInbox());

  const read = createMemo(enquiriesAccessor(props.weddingId));
  const enquiries = () => read() ?? [];

  const hasMore = () => enquiriesNextCursor(props.weddingId)() !== null;
  const [loadingMore, setLoadingMore] = createSignal(false);
  const handleLoadMore = async () => {
    if (loadingMore()) return;
    setLoadingMore(true);
    const nextPage = () => loadMoreEnquiries(props.weddingId, fetchPage, enquiriesLostAccess);
    try {
      if (!(await nextPage()) && hasMore()) {
        await refreshInbox();
        await nextPage();
      }
    } catch (err) {
      if (isAuthExpired(err)) redirectToLogin();
      else toast.error(enquiryErrorMessage(err));
      sayIfEmptied();
    } finally {
      setLoadingMore(false);
    }
  };

  const selectedEnquiry = createMemo(() => {
    const id = selectedId();
    if (!id) return null;
    return enquiries().find((e) => e.id === id) ?? null;
  });

  type ThreadEnded = { justNow: boolean } | null;
  type Thread = { enquiryId: string; ended: ThreadEnded } & (
    | { items: EnquiryMessage[] }
    | { error: unknown }
  );
  const [messages, setMessages] = createSignal<Thread | null>(null);
  const [messagesLoading, setMessagesLoading] = createSignal(false);
  let readSeq = 0;
  const heldRow = (id: string) => peekCachedEnquiries(props.weddingId)?.find((e) => e.id === id);
  const heldItems = (id: string) => {
    const loaded = messages();
    return loaded && "items" in loaded && loaded.enquiryId === id ? loaded.items : null;
  };
  const [arrived, setArrived] = createSignal("");
  const sayArrived = (id: string, held: EnquiryMessage[], now: EnquiryMessage[]) => {
    const vendorName = heldRow(id)?.vendorName;
    const heldIds = new Set(held.map((m) => m.id));
    const count = now.filter((m) => m.side === "vendor" && !heldIds.has(m.id)).length;
    if (count === 0 || vendorName === undefined || selectedId() !== id) return;
    setArrived(
      count === 1 ? `New message from ${vendorName}` : `${count} new messages from ${vendorName}`,
    );
  };
  const readThread = async (id: string, why: "opened" | "again" = "opened") => {
    const mine = ++readSeq;
    setMessagesLoading(true);
    setArrived("");
    let next: Thread;
    try {
      const thread = await fetchMessages(authFetch, props.weddingId, id);
      next = {
        enquiryId: id,
        items: thread.messages,
        ended: thread.ended ? { justNow: false } : null,
      };
    } catch (error) {
      if (isAuthExpired(error)) redirectToLogin();
      const row = heldRow(id);
      if (enquiryIsGone(error) && row) return enquiryGone(row, { readsInbox: why === "opened" });
      if (why === "again" && heldItems(id) && !enquiriesLostAccess(error)) {
        if (mine === readSeq) setMessagesLoading(false);
        return;
      }
      next = { enquiryId: id, error, ended: null };
    }
    if (mine !== readSeq) return;
    const held = why === "again" ? heldItems(id) : null;
    if (held && "items" in next) sayArrived(id, held, next.items);
    const focused = whereFocusIs();
    setMessages(next);
    setMessagesLoading(false);
    if (why === "again" && focused) focusIfLost(focused);
  };
  createEffect(selectedId, (id) => {
    if (id) void readThread(id);
  });

  const messagesFor = (enquiryId: string): EnquiryMessage[] => heldItems(enquiryId) ?? [];

  const endedFor = (enquiryId: string) => {
    const loaded = messages();
    return loaded?.enquiryId === enquiryId ? loaded.ended : null;
  };

  const messagesError = () => {
    const loaded = messages();
    return !messagesLoading() && loaded && "error" in loaded ? loaded.error : undefined;
  };

  const landAnswer = (
    id: string,
    answer: (held: EnquiryListItem) => Partial<EnquiryListItem>,
  ): boolean => {
    const held = heldRow(id);
    if (held) upsertCachedEnquiry(props.weddingId, { ...held, ...answer(held) });
    return held !== undefined;
  };

  const vendorLeft = (enquiry: EnquiryListItem, answer: Partial<EnquiryListItem>) => {
    const { id } = enquiry;
    landAnswer(id, () => answer);
    noteVendorLeftCire(props.weddingId, enquiry.directoryVendorId);
    if (selectedId() !== id) return;
    const error = messagesError();
    const ended = { justNow: true };
    setMessages(
      error ? { enquiryId: id, error, ended } : { enquiryId: id, items: messagesFor(id), ended },
    );
  };

  const handleSend = async (message: string, key: string) => {
    const row = selectedEnquiry();
    if (!row) return;
    const { id } = row;
    let reply: SentReply;
    try {
      reply = await replyEnquiry(authFetch, props.weddingId, id, message, key);
    } catch (err) {
      if (endedConversation(err) && selectedId() === id) {
        readSeq += 1;
        setMessages({
          enquiryId: id,
          items: [],
          ended: { justNow: true },
        });
        setMessagesLoading(false);
      }
      if (listingIsGone(err)) {
        vendorLeft(row, { status: "closed", closedAfter: "conversation" });
      }
      if (enquiryIsGone(err)) enquiryGone(row);
      if (isAuthExpired(err) || enquirySignedOut(err)) redirectToLogin();
      throw err;
    }
    const sent = reply.message;
    const closed = reply.enquiry?.status === "closed";
    if (closed && reply.enquiry) vendorLeft(row, reply.enquiry);
    else {
      landAnswer(
        id,
        (held) => reply.enquiry ?? { lastMessageAt: Math.max(held.lastMessageAt, sent.createdAt) },
      );
    }
    const items = heldItems(id);
    if (items) {
      const withSent = [sent, ...items.filter((m) => m.id !== sent.id)];
      setMessages({
        enquiryId: id,
        items: withSent,
        ended: closed ? { justNow: true } : endedFor(id),
      });
    }
    if ((!items || messagesLoading()) && selectedId() === id) await readThread(id, "again");
  };

  const readBudget = budgetAccessor(props.weddingId);
  const budget = createMemo(readBudget);
  const linesOf = createMemo(() => linesByVendor(budget()));
  const inBudget = (enquiry: EnquiryListItem) =>
    props.listLocked || props.currency === null
      ? null
      : inBudgetText(linesOf()(enquiry.vendorId), props.currency);
  const writer = untrack(() => budgetWriter(props.weddingId, authFetch));
  createEffect(
    () => !props.listLocked,
    (listOpen) => {
      if (!listOpen) return;
      ensureBudget(props.weddingId, authFetch).catch((err) => {
        if (needsSignIn(err)) redirectToLogin();
      });
    },
  );
  const addButton = () => document.querySelector<HTMLElement>("[data-add-to-budget]");
  const choice = createLinePanel(addButton);

  const open = (id: string | null) => {
    choice.drop(selectedId() ?? "");
    setMessages((held) => (held?.ended ? { ...held, ended: { justNow: false } } : held));
    setArrived("");
    setSelectedId(id);
  };

  const nowInBudget = (enquiryId: string) => {
    if (selectedId() !== enquiryId) return;
    choice.drop(enquiryId);
    flush();
    if (document.activeElement === document.body)
      document.querySelector<HTMLElement>("[data-in-budget]")?.focus();
  };
  const answered = () => {
    const enquiry = selectedEnquiry();
    return enquiry && choice.isOpen(enquiry.id) && inBudget(enquiry) !== null ? enquiry.id : null;
  };
  createEffect(answered, (enquiryId) => {
    if (enquiryId !== null) nowInBudget(enquiryId);
  });

  const addNewLine = async (enquiry: EnquiryListItem, as: LineAction) => {
    const answer = await choice.run({
      row: enquiry.id,
      as,
      closes: false,
      send: () =>
        addLine(writer, () => postEnquiryToBudget(authFetch, props.weddingId, enquiry.id)),
    });
    if (!answer) return;
    toast.success(saidOfAdd(answer, props.currency));
    nowInBudget(enquiry.id);
  };

  const linkToLine = async (enquiry: EnquiryListItem, line: BudgetItemRow) => {
    const linked = await choice.run({
      row: enquiry.id,
      as: "choose",
      closes: false,
      send: () => linkLine(writer, line.id, enquiry.vendorId),
    });
    if (linked) nowInBudget(enquiry.id);
  };

  const budgetNow = async () => {
    await ensureBudget(props.weddingId, authFetch);
    if (readBudget() === null) await ensureBudget(props.weddingId, authFetch);
    return readBudget();
  };

  const handleAddToBudget = async (enquiry: EnquiryListItem) => {
    const unread = "Couldn't check your budget, so nothing was added. Please try again.";
    let held;
    try {
      held = await budgetNow();
    } catch (err) {
      if (needsSignIn(err)) return redirectToLogin();
      toast.error(unread);
      return;
    }
    if (held === null) {
      toast.error(unread);
      return;
    }
    if (held.vendorLinks && linkableLines(held, enquiry.category).alike.length > 0) {
      if (selectedId() !== enquiry.id) {
        toast.error(
          `Nothing was added for ${enquiry.vendorName}: your budget has a line this could be. Open the enquiry to choose.`,
        );
        return;
      }
      choice.show(enquiry.id);
      flush();
      document.querySelector<HTMLElement>("[data-line-choice] select")?.focus();
      return;
    }
    await addNewLine(enquiry, "add");
  };

  const backToInbox = () => {
    open(null);
    focusIfLost(() => inbox ?? null);
  };
  const toldGone = new Set<string>();
  const enquiryGone = (enquiry: EnquiryListItem, { readsInbox = true } = {}) => {
    const told = toldGone.has(enquiry.id) && !heldRow(enquiry.id);
    if (isEnquiryDeleted(enquiry.id) || told) return;
    toldGone.add(enquiry.id);
    removeCachedEnquiry(props.weddingId, enquiry.id);
    if (readsInbox) {
      invalidateEnquiries(props.weddingId);
      void loadInbox();
    }
    haptic("reject");
    toast.error(`Your enquiry with ${enquiry.vendorName} is no longer in this wedding.`);
    markDirectoryEnquiryGone(props.weddingId, enquiry.directoryVendorId);
    invalidateVendors(props.weddingId);
    if (!props.listLocked) readVendors(props.weddingId, authFetch);
    if (selectedId() === enquiry.id) backToInbox();
  };

  const openWithoutRow = createMemo(() => selectedId() !== null && selectedEnquiry() === null);
  createEffect(openWithoutRow, (rowIsGone) => {
    if (rowIsGone) open(null);
  });

  const backInFront = async () => {
    const readsBefore = readSeq;
    let outcome: InboxRefresh;
    try {
      outcome = await refreshInbox();
    } catch (err) {
      if (isAuthExpired(err) || enquirySignedOut(err)) redirectToLogin();
      else sayIfEmptied();
      return;
    }
    flush();
    const id = selectedId();
    if (outcome !== "read" || id === null || messagesLoading() || readSeq !== readsBefore) return;
    void readThread(id, "again");
  };
  onSettled(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void backInFront();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  });

  const [deleteRefused, setDeleteRefused] = createSignal<string | null>(null);
  const refuseDelete = createDeleteRefusal(setDeleteRefused);
  const deleteEnquiry = (enquiry: EnquiryListItem, click: MouseEvent) => {
    const { weddingId } = props;
    const { id, directoryVendorId, vendorName } = enquiry;
    const keep = () => {
      showEnquiry(id);
      markDirectoryEnquiryKept(weddingId, directoryVendorId);
    };
    setDeleteRefused(null);
    noteEnquiryDelete(weddingId, enquiry);
    deleteWithUndo(
      {
        key: enquiryKey(id),
        message: `Deleted your enquiry with “${vendorName}” and what you shared with it. The vendor keeps any email they already got.`,
        undoName: `Undo deleting your enquiry with “${vendorName}”`,
        restored: `Restored your enquiry with “${vendorName}”`,
        hide: () => {
          hideEnquiry(id);
          markDirectoryEnquiryLeaving(weddingId, directoryVendorId);
          backToInbox();
        },
        restore: () => {
          keep();
          if (untrack(read) === null) void loadInbox();
        },
        commit: async ({ keepalive }) => {
          try {
            const res = await authFetch(enquiryUrl(weddingId, id), {
              method: "DELETE",
              keepalive,
            });
            if (res.status === 401) return redirectToLogin();
            if (!isGone(res)) throw new Error(`delete ${res.status}`);
            markDirectoryEnquiryGone(weddingId, directoryVendorId);
          } catch (err) {
            if (isAuthExpired(err)) return redirectToLogin();
            keep();
            const refused = `Couldn't delete your enquiry with “${vendorName}”.`;
            refuseDelete(refused, `${refused} It is back in Enquiries.`);
            invalidateDirectoryPage(weddingId);
            invalidateEnquiries(weddingId);
            void loadInbox();
          }
        },
      },
      click,
    );
  };

  const enquiryMove = untrack(() =>
    createEnquiryMove({
      weddingId: props.weddingId,
      authFetch,
      enquiry: () => (props.canEdit ? selectedEnquiry() : null),
      onMoved: (from, now) => {
        if (!landAnswer(from.id, () => now) || isEnquiryDeleted(from.id)) return;
        haptic("commit");
        toast.success(movedWords(now));
        if (selectedId() !== from.id) return;
        void readThread(from.id);
        focusIfLost(() => inThread("textarea") ?? inThread("button"));
      },
      onClosed: (from, now) => {
        if (!isEnquiryDeleted(from.id)) haptic("reject");
        vendorLeft(from, now);
      },
      onUnchanged: (enquiry) => {
        if (isEnquiryDeleted(enquiry.id)) return;
        haptic("reject");
        if (selectedId() === enquiry.id) focusIfLost(() => inThread("[data-enquiry-move]"));
      },
      onGone: (enquiry) => enquiryGone(enquiry),
      onFailed: (error, enquiry) => {
        const signedOut = error instanceof EnquiryApiError && error.status === 401;
        if (signedOut || isAuthExpired(error)) return redirectToLogin();
        if (isEnquiryDeleted(enquiry.id)) return;
        haptic("reject");
        toast.error(enquiryErrorMessage(error));
      },
    }),
  );

  return (
    <div class="@container/enquiries flex flex-col gap-4">
      <Show when={deleteRefused()}>
        <Notice tone="danger" alert>
          {deleteRefused()}
        </Notice>
      </Show>
      <Show when={read() !== null}>
        <output class="sr-only">{arrived()}</output>
      </Show>
      <div class="flex flex-col gap-4 @3xl/enquiries:grid @3xl/enquiries:grid-cols-[minmax(20rem,28rem)_minmax(0,1fr)] @3xl/enquiries:items-start">
        <div
          ref={inbox}
          tabindex="-1"
          class={["rounded-ui-sm", { "@max-3xl/enquiries:hidden": selectedId() !== null }]}
        >
          <Show
            when={read() !== null}
            fallback={
              <Show when={readFailed()} fallback={<PanelLoading says="Loading enquiries…" />}>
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
              listLocked={props.listLocked}
              selectedId={selectedId()}
              onOpen={open}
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
            <div class="hidden @3xl/enquiries:block">
              <EmptyState
                title="Pick an enquiry"
                description="The conversation opens here, with the box to reply in."
              />
            </div>
          }
        >
          {(enquiryId) => (
            <EnquiryThread
              enquiry={selectedEnquiry()!}
              messages={messagesFor(enquiryId)}
              loading={messagesLoading() || messages()?.enquiryId !== enquiryId}
              error={messagesError() ? enquiryErrorMessage(messagesError()) : null}
              ownProfileId={activeProfileId() ?? ""}
              currency={props.currency}
              canEdit={props.canEdit}
              onBack={() => open(null)}
              onDelete={(click) => deleteEnquiry(selectedEnquiry()!, click)}
              onSend={handleSend}
              ended={endedFor(enquiryId)}
              inBudget={inBudget(selectedEnquiry()!)}
              choice={
                !props.listLocked &&
                choice.isOpen(enquiryId) &&
                inBudget(selectedEnquiry()!) === null
                  ? linkableLines(budget(), selectedEnquiry()!.category)
                  : null
              }
              busy={choice.busy()}
              out={choice.out(enquiryId)}
              refusal={choice.refusal()}
              onAddToBudget={() => void handleAddToBudget(selectedEnquiry()!)}
              onLinkLine={(line) => void linkToLine(selectedEnquiry()!, line)}
              onNewLine={() => void addNewLine(selectedEnquiry()!, "choose")}
              onCancelChoice={choice.close}
              listLocked={props.listLocked}
              move={enquiryMove.state(enquiryId)}
              onMove={() => void enquiryMove.move(selectedEnquiry()!)}
            />
          )}
        </Show>
      </div>
    </div>
  );
}
