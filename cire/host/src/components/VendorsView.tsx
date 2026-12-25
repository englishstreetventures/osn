import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import Reveal from "@cire/ui/reveal";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Chip } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import {
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { tasksToOffer } from "../lib/booking-tasks";
import { budgetAccessor, clearVendorLinks, ensureBudget } from "../lib/budget-store";
import { addVendorLine, budgetWriter, linkLine, patchLine } from "../lib/budget-writes";
import { createDeleteRefusal, isGone } from "../lib/delete-refusal";
import { hideVendor, isVendorDeleted, showVendor } from "../lib/deleted-vendors";
import { markDirectoryListingLeft } from "../lib/directory-store";
import { enquiriesAccessor, landVendorOnEnquiry } from "../lib/enquiries-store";
import { FIELD_BAR_CLASS, ROW_FORM_CLASS } from "../lib/form-field";
import { createLinePanel, type LineAction } from "../lib/line-panel";
import { formatMinor } from "../lib/money";
import { createQuoteEntry } from "../lib/quote-entry";
import { createRowEdit, createRowEdits, editRefusal, type SaveResult } from "../lib/row-edits";
import { categoryLabel, SERVICE_CATEGORIES } from "../lib/service-categories";
import { patchTask } from "../lib/task-patch";
import {
  ensureTasks,
  peekCachedTasks,
  setCachedTasks,
  type TaskRow,
  tasksAccessor,
} from "../lib/tasks-store";
import { haptic } from "../lib/touch-feedback";
import { deleteWithUndo, isReturning, returned } from "../lib/undo-delete";
import { linesByVendor, linkableLines, saidOfAdd } from "../lib/vendor-budget";
import {
  INVITE_TIMEOUT_MS,
  type InvitePanel,
  inviteKind,
  type InviteRefusal,
  inviteRefusal,
  inviteSent,
  noAnswer,
  notSent,
  type RefusalAnswer,
  sendLabel,
} from "../lib/vendor-invite";
import { holdInvite, inVendorTurn, isInviteOut } from "../lib/vendor-turns";
import {
  detailsOf,
  type VendorChanges,
  type VendorWords,
  wordsOf,
  wordsRefusal,
} from "../lib/vendor-words";
import { noteVendorDelete, vendorKey } from "../lib/vendor-writes";
import {
  ensureVendorsLoaded,
  fetchVendors,
  invalidateVendors,
  isReadingVendors,
  peekCachedVendors,
  setCachedVendors,
  type VendorRow,
  vendorsAccessor,
} from "../lib/vendors-store";
import { needsSignIn } from "../lib/wedding-read";
import BookedTasks from "./BookedTasks";
import EnquireDialog from "./EnquireDialog";
import { VendorBudgetFigures, VendorBudgetPanel } from "./VendorBudget";
import VendorEditor, { type VendorEdit } from "./VendorEditor";
import VendorFields from "./VendorFields";

const VENDOR_STATUSES = [
  { key: "researching", label: "Researching" },
  { key: "contacted", label: "Contacted" },
  { key: "quoted", label: "Quoted" },
  { key: "booked", label: "Booked" },
  { key: "declined", label: "Declined" },
] as const;

type VendorStatus = (typeof VENDOR_STATUSES)[number]["key"];

const NO_WORDS: VendorWords = {
  name: "",
  category: SERVICE_CATEGORIES[0]!.key,
  contactName: "",
  email: "",
  phone: "",
  notes: "",
};

interface VendorsViewProps {
  weddingId: string;
  /** The wedding's currency, which every quote is in. `null` until the settings are read: no quote is shown or taken. */
  currency: string | null;
  /** Owner/editor may add/edit/delete vendors and list in directory. */
  canEdit?: boolean;
  /** Owner-only operations (reserved; pass through canManage for parity). */
  canManage?: boolean;
}

export default function VendorsView(props: VendorsViewProps) {
  const { authFetch } = useAuth();
  const vendors = createMemo(vendorsAccessor(props.weddingId));
  const [error, setError] = createSignal<string | null>(null);
  const refuseDelete = createDeleteRefusal(setError);

  const quoteFor = (stored: number | null) =>
    createQuoteEntry({
      weddingId: props.weddingId,
      authFetch,
      currency: () => props.currency,
      stored,
    });

  const [newWords, setNewWords] = createSignal<VendorWords>(NO_WORDS);
  const newQuote = untrack(() => quoteFor(null));
  const [newStatus, setNewStatus] = createSignal<VendorStatus>("researching");
  const [adding, setAdding] = createSignal(false);

  const edits = createRowEdits<VendorEdit>();

  const [enquireVendor, setEnquireVendor] = createSignal<VendorRow | null>(null);

  const [inviting, setInviting] = createSignal<InvitePanel | null>(null);
  const [inviteAddress, setInviteAddress] = createSignal("");
  let up = true;
  onCleanup(() => {
    up = false;
  });

  const budget = createMemo(budgetAccessor(props.weddingId));
  const linesOf = createMemo(() => linesByVendor(budget()));
  const [budgetUnread, setBudgetUnread] = createSignal(false);
  const writer = untrack(() => budgetWriter(props.weddingId, authFetch));
  const budgetToggle = (vendorId: string) =>
    document.querySelector<HTMLElement>(`[data-budget-key="${CSS.escape(vendorId)}"]`);
  const panel = createLinePanel(budgetToggle);

  onSettled(() => {
    ensureBudget(props.weddingId, authFetch).catch((err) => {
      if (needsSignIn(err)) return redirectToLogin();
      setBudgetUnread(true);
    });
  });

  const addLine = async (v: VendorRow, as: LineAction, name?: string) => {
    const answer = await panel.run({
      row: v.id,
      as,
      closes: true,
      send: () => addVendorLine(writer, v.id, name),
    });
    if (answer) toast.success(saidOfAdd(answer, props.currency));
  };

  const linkTo = (v: VendorRow, itemId: string) =>
    panel.run({
      row: v.id,
      as: "choose",
      closes: true,
      send: () => linkLine(writer, itemId, v.id),
    });

  const unlink = async (v: VendorRow, itemId: string) => {
    const unlinked = await panel.run({
      row: v.id,
      as: "unlink",
      closes: false,
      send: () => linkLine(writer, itemId, null),
    });
    if (!unlinked || !panel.isOpen(v.id)) return;
    flush();
    if (document.activeElement === document.body)
      document.querySelector<HTMLElement>("[data-vendor-budget] select")?.focus();
  };

  const takeQuote = async (v: VendorRow, itemId: string, quotedMinor: number) => {
    const saved = await panel.run({
      row: v.id,
      as: "quote",
      closes: false,
      send: () =>
        patchLine(writer, itemId, { quotedMinor }, "Couldn't change that line's quote. Try again."),
    });
    if (!saved) return;
    flush();
    if (document.activeElement === document.body) budgetToggle(v.id)?.focus();
  };

  const tasks = createMemo(tasksAccessor(props.weddingId));
  const [booked, setBooked] = createSignal<{ vendorId: string; tasks: TaskRow[] } | null>(null);

  const offerTasks = async (vendorId: string) => {
    try {
      await ensureTasks(props.weddingId, authFetch);
    } catch (err) {
      if (needsSignIn(err)) redirectToLogin();
      return;
    }
    const vendor = peekCachedVendors(props.weddingId)?.find((v) => v.id === vendorId);
    if (vendor?.status !== "booked") return;
    const matching = tasksToOffer(peekCachedTasks(props.weddingId) ?? [], vendor.category);
    if (matching.length > 0) setBooked({ vendorId, tasks: matching });
  };

  const bookedWords = () => {
    const offer = booked();
    return offer && !isVendorDeleted(offer.vendorId)
      ? "Booked. Some checklist tasks may be finished: see under the vendor."
      : "";
  };

  const closeBooked = () => {
    const vendorId = booked()?.vendorId ?? "";
    setBooked(null);
    flush();
    if (document.activeElement !== document.body) return;
    document
      .querySelector<HTMLElement>(`[data-status-key="${CSS.escape(vendorId)}"]`)
      ?.focus({ preventScroll: true });
  };

  const isTaskDone = (taskId: string): boolean =>
    tasks()?.find((t) => t.id === taskId)?.status === "done";

  const tickTask = async (task: TaskRow, done: boolean): Promise<boolean> => {
    const show = (status: TaskRow["status"]) => {
      const rows = peekCachedTasks(props.weddingId);
      if (rows)
        setCachedTasks(
          props.weddingId,
          rows.map((t) => (t.id === task.id ? Object.assign({}, t, { status }) : t)),
        );
    };
    show(done ? "done" : "open");
    haptic("commit");
    const result = await patchTask(authFetch, props.weddingId, task.id, {
      status: done ? "done" : "open",
    });
    if (result.ok) return true;
    if (result.reason === "signed_out") {
      redirectToLogin();
      return true;
    }
    haptic("reject");
    show(done ? "open" : "done");
    return false;
  };

  const vendorsUrl = () => apiUrl(weddingPath(props.weddingId, "/vendors"));

  const chosenStatus = new Map<string, { status: VendorStatus }>();
  const asChosen = (v: VendorRow): VendorRow => ({ ...v, ...chosenStatus.get(v.id) });

  const load = async (): Promise<VendorRow[]> =>
    (await fetchVendors(props.weddingId, authFetch)).map(asChosen);

  onSettled(() => {
    ensureVendorsLoaded(props.weddingId, load).catch((err) => {
      if (needsSignIn(err)) return redirectToLogin();
      setError("Couldn't load your vendors. Refresh to try again.");
    });
  });

  const reload = async () => {
    invalidateVendors(props.weddingId);
    try {
      await ensureVendorsLoaded(props.weddingId, load);
    } catch (err) {
      if (needsSignIn(err)) return redirectToLogin();
      setError("Couldn't refresh your vendors.");
    }
  };

  const patchVendors = (fn: (vs: VendorRow[]) => VendorRow[]) => {
    const cur = peekCachedVendors(props.weddingId);
    if (cur) setCachedVendors(props.weddingId, fn(cur));
  };

  const landVendors = (fn: (vs: VendorRow[]) => VendorRow[], readAgain = false) => {
    patchVendors(fn);
    if (readAgain || isReadingVendors(props.weddingId)) void reload();
  };

  const grouped = createMemo(() => {
    const rows = vendors() ?? [];
    return VENDOR_STATUSES.map((s) => ({
      status: s,
      vendors: rows.filter((v) => v.status === s.key).toSorted((a, b) => a.sortOrder - b.sortOrder),
    })).filter((g) => g.vendors.length > 0);
  });

  const refuse = (message: string) => {
    haptic("reject");
    setError(message);
  };

  const addVendor = async (e: Event) => {
    e.preventDefault();
    const typed = newWords();
    if (!typed.name.trim() || adding()) return;
    const quoted = newQuote.text();
    const status = newStatus();
    setError(null);
    const unsendable = wordsRefusal(typed);
    if (unsendable) return refuse(unsendable);
    setAdding(true);
    const read = await newQuote.read("add the vendor");
    setAdding(false);
    if ("refused" in read) {
      if (read.refused) refuse(read.refused);
      return;
    }
    const body = { ...detailsOf(typed), status, quotedMinor: read.minor };
    const unlessRetyped = (now: string, was: string) => (now === was ? "" : now);
    setNewWords((now) => ({
      name: unlessRetyped(now.name, typed.name),
      category: now.category,
      contactName: unlessRetyped(now.contactName, typed.contactName),
      email: unlessRetyped(now.email, typed.email),
      phone: unlessRetyped(now.phone, typed.phone),
      notes: unlessRetyped(now.notes, typed.notes),
    }));
    newQuote.type(unlessRetyped(newQuote.text(), quoted));
    try {
      const res = await authFetch(vendorsUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`create ${res.status}`);
      const { vendor } = (await res.json()) as { vendor: VendorRow };
      landVendors((vs) => [...vs.filter((v) => v.id !== vendor.id), vendor]);
      haptic("commit");
      if (vendor.status === "booked") void offerTasks(vendor.id);
    } catch {
      haptic("reject");
      setError("Couldn't add that vendor.");
      void reload();
    }
  };

  const vendorUrl = (vendorId: string) => `${vendorsUrl()}/${encodeURIComponent(vendorId)}`;

  const patchVendor = async (
    vendorId: string,
    patch: VendorChanges & { status?: VendorStatus },
  ): Promise<SaveResult> => {
    try {
      const res = await authFetch(vendorUrl(vendorId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.status === 401) {
        redirectToLogin();
        return { refused: null };
      }
      if (!res.ok) return { refused: editRefusal(res.status, "vendor") };
      const { vendor: updated } = (await res.json()) as { vendor: VendorRow };
      const before = peekCachedVendors(props.weddingId)?.find((x) => x.id === vendorId);
      landVendors(
        (vs) => vs.map((x) => (x.id === updated.id ? asChosen({ ...x, ...updated }) : x)),
        before !== undefined && before.directoryVendorId !== updated.directoryVendorId,
      );
      landVendorOnEnquiry(props.weddingId, updated);
      if (patch.category !== undefined && booked()?.vendorId === vendorId) {
        setBooked(null);
        void offerTasks(vendorId);
      }
      return "saved";
    } catch (err) {
      if (!isAuthExpired(err)) return { refused: editRefusal(0, "vendor") };
      redirectToLogin();
      return { refused: null };
    }
  };

  const queuePatch = (vendorId: string, patch: VendorChanges & { status?: VendorStatus }) =>
    inVendorTurn(vendorId, () => patchVendor(vendorId, patch));

  const patchStatus = async (v: VendorRow, status: VendorStatus) => {
    patchVendors((vs) => vs.map((x) => (x.id === v.id ? { ...x, status } : x)));
    if (booked()?.vendorId === v.id) setBooked(null);
    haptic("commit");
    const mine = { status };
    chosenStatus.set(v.id, mine);
    const result = await queuePatch(v.id, { status });
    if (chosenStatus.get(v.id) !== mine) return;
    chosenStatus.delete(v.id);
    if (result === "saved" && status === "booked") void offerTasks(v.id);
    if (result === "saved" || result.refused === null) return;
    refuse("Couldn't update that vendor.");
    void reload();
  };

  const toggleEdit = (v: VendorRow) => {
    const open = edits.of(v.id);
    if (!open)
      return edits.open(v.id, {
        ...createRowEdit(v, wordsOf(v)),
        quote: quoteFor(v.quotedMinor),
      });
    if (!open.saving()) edits.close(v.id);
  };

  const deleteVendor = (v: VendorRow, click: MouseEvent) => {
    const url = vendorUrl(v.id);
    const { weddingId } = props;
    const enquired = untrack(enquiriesAccessor(weddingId))?.some(
      (enquiry) => enquiry.vendorId === v.id,
    );
    const held = linesOf()(v.id).length;
    const stays =
      held === 0 ? "" : held === 1 ? " Its budget line stays." : ` Its ${held} budget lines stay.`;
    noteVendorDelete(weddingId, v);
    deleteWithUndo(
      {
        key: vendorKey(v.id),
        message: enquired
          ? `Deleted “${v.name}” and its enquiry${stays && "."}${stays}`
          : `Deleted “${v.name}”. Any enquiry with them goes too.${stays}`,
        undoName: `Undo deleting “${v.name}”`,
        restored: `Restored “${v.name}”`,
        hide: () => {
          panel.drop(v.id);
          setInviting((open) => (open?.vendorId === v.id ? null : open));
          hideVendor(v.id);
        },
        restore: () => {
          showVendor(v.id);
          if (peekCachedVendors(weddingId) === null) void reload();
        },
        commit: async ({ keepalive }) => {
          try {
            const res = await authFetch(url, { method: "DELETE", keepalive });
            if (res.status === 401) return redirectToLogin();
            if (!isGone(res)) throw new Error(`delete ${res.status}`);
            edits.close(v.id);
            clearVendorLinks(weddingId, v.id, writer.reread);
            markDirectoryListingLeft(weddingId, v.directoryVendorId);
          } catch (err) {
            if (isAuthExpired(err)) return redirectToLogin();
            showVendor(v.id);
            refuseDelete(
              "Couldn't delete that vendor.",
              `Couldn't delete “${v.name}”. It is back in My vendors.`,
            );
            void reload();
            writer.reread();
          }
        },
      },
      click,
    );
  };

  const inviteOf = (vendorId: string) => {
    const open = inviting();
    return open?.vendorId === vendorId ? open : null;
  };

  const kindOf = (v: VendorRow) => inviteKind(inviteOf(v.id)?.opened ?? "list", v.inviteEmail);

  const openInvite = (v: VendorRow) => {
    const listed = v.directoryVendorId !== null;
    setInviteAddress((listed ? v.inviteEmail : v.email) ?? "");
    setInviting({
      vendorId: v.id,
      opened: listed ? "again" : "list",
      refusal: null,
      sent: null,
    });
  };

  const closeInvite = () => {
    const vendorId = inviting()?.vendorId ?? "";
    setInviting(null);
    flush();
    const opener =
      document.querySelector<HTMLElement>(`[data-invite-key="${CSS.escape(vendorId)}"]`) ??
      document.querySelector<HTMLElement>(`[data-edit-key="${CSS.escape(vendorKey(vendorId))}"]`);
    opener?.focus({ preventScroll: true });
  };

  const sendInvite = async (e: Event, v: VendorRow) => {
    e.preventDefault();
    if (!inviteOf(v.id) || isInviteOut(v.id)) return;
    const { weddingId } = props;
    const kind = kindOf(v);
    const email = inviteAddress().trim();
    const row = () => peekCachedVendors(weddingId)?.find((x) => x.id === v.id) ?? v;
    const isOpen = () => up && inviteOf(v.id) !== null;
    const tell = (change: Partial<InvitePanel>) =>
      setInviting((open) => (open?.vendorId === v.id ? { ...open, ...change } : open));
    const refuseInvite = (refusal: InviteRefusal) => {
      haptic("reject");
      if (isOpen()) tell({ refusal });
      else toast.error(`${row().name}: ${refusal.words}`);
    };
    const send = async () => {
      const { name, category } = row();
      const res = await authFetch(
        `${vendorUrl(v.id)}/${kind === "list" ? "list-in-directory" : "invite"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            kind === "list" ? { name, email, categories: [category] } : { email },
          ),
          signal: AbortSignal.timeout(INVITE_TIMEOUT_MS),
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        const answer = (await res.json().catch(() => ({}))) as RefusalAnswer;
        if (answer.addressChanged)
          landVendors((vs) => vs.map((x) => (x.id === v.id ? { ...x, inviteEmail: email } : x)));
        refuseInvite(inviteRefusal(kind, res.status, answer));
        if (res.status === 409) void reload();
        return;
      }
      const { invited, ...listed } = (await res.json()) as {
        directoryVendorId?: string;
        invited: boolean;
      };
      landVendors((vs) =>
        vs.map((x) => (x.id === v.id ? { ...x, ...listed, inviteEmail: email } : x)),
      );
      if (!invited) return refuseInvite(notSent(kind, email));
      haptic("commit");
      if (!isOpen()) return;
      tell({ sent: inviteSent(kind, name, email) });
      flush();
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>("[data-invite-done]")?.focus({ preventScroll: true });
    };

    tell({ refusal: null });
    const release = holdInvite(v.id);
    try {
      await inVendorTurn(v.id, send);
    } catch (err) {
      if (isAuthExpired(err)) redirectToLogin();
      else if (err instanceof DOMException && err.name === "TimeoutError") {
        refuseInvite(noAnswer(kind));
        void reload();
      } else refuseInvite(inviteRefusal(kind, 0));
    } finally {
      release();
    }
  };

  return (
    <div class="flex flex-col gap-6">
      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>

      <Show when={budgetUnread() && budget() === null}>
        <Notice tone="warn" size="sm">
          Couldn't load your budget, so what it holds for each vendor isn't shown. Refresh to try
          again.
        </Notice>
      </Show>
      <output class="sr-only">{bookedWords()}</output>

      <Show when={props.canEdit}>
        <form onSubmit={addVendor} class={`${FIELD_BAR_CLASS} items-start`}>
          <VendorFields
            words={newWords()}
            onType={(change) => setNewWords((now) => ({ ...now, ...change }))}
            quote={newQuote}
            currency={props.currency}
            afterCategory={
              <Field label="Status" class="grow @lg/panel:grow-0">
                {(field) => (
                  <Select
                    size="form"
                    {...field}
                    value={newStatus()}
                    onChange={(e) => setNewStatus(e.currentTarget.value as VendorStatus)}
                  >
                    <For each={VENDOR_STATUSES}>
                      {(s) => <option value={s.key}>{s.label}</option>}
                    </For>
                  </Select>
                )}
              </Field>
            }
          />
          <Button
            type="submit"
            variant="primary"
            size="form"
            class="self-end"
            aria-disabled={adding() ? "true" : undefined}
          >
            {adding() ? "Adding…" : "Add vendor"}
          </Button>
        </form>
      </Show>

      <Show when={vendors()?.length === 0}>
        <EmptyState
          title="No vendors yet"
          description={
            props.canEdit
              ? "Add one above, or find one in Browse."
              : "The wedding's owners and editors add its vendors here."
          }
        />
      </Show>

      <Show when={(vendors() ?? []).length > 0}>
        <For each={grouped()} keyed={(group) => group.status.key}>
          {(group) => (
            <section class="flex flex-col gap-2">
              <Eyebrow as="h3" tone="muted">
                {group().status.label}
              </Eyebrow>
              <ul class="flex flex-col gap-1">
                <For each={group().vendors} keyed={(vendor) => vendor.id}>
                  {(v) => (
                    <li
                      class={[
                        "border-border bg-surface/10 rounded-sm border px-3 py-2",
                        { "row-return": isReturning(vendorKey(v().id)) },
                      ]}
                      onAnimationEnd={(e) => {
                        if (e.target === e.currentTarget) returned(vendorKey(v().id));
                      }}
                    >
                      <div class="flex flex-wrap items-center gap-3">
                        <span class="text-text text-ui-base min-w-40 flex-1 font-medium wrap-anywhere max-[20rem]:min-w-[min(100%,10rem)]">
                          {v().name}
                        </span>
                        <Chip treatment="tag">{categoryLabel(v().category)}</Chip>
                        <Show when={v().contactName ?? v().email ?? v().phone}>
                          <span class="text-text-muted text-ui-sm wrap-anywhere">
                            {v().contactName}
                            {v().contactName && (v().email || v().phone) ? " · " : ""}
                            {v().email}
                            {v().email && v().phone ? " · " : ""}
                            {v().phone}
                          </span>
                        </Show>
                        <Show when={v().quotedMinor != null && props.currency !== null}>
                          <span class="text-text text-ui-sm">
                            {formatMinor(v().quotedMinor!, props.currency!)}
                          </span>
                        </Show>

                        <Show when={props.canEdit}>
                          <div class="flex flex-wrap items-center gap-2">
                            <Select
                              size="form-compact"
                              class="w-auto"
                              aria-label={`Status for ${v().name}`}
                              data-status-key={v().id}
                              value={v().status}
                              disabled={edits.of(v().id)?.saving()}
                              onChange={(e) =>
                                patchStatus(v(), e.currentTarget.value as VendorStatus)
                              }
                            >
                              <For each={VENDOR_STATUSES}>
                                {(s) => <option value={s.key}>{s.label}</option>}
                              </For>
                            </Select>
                            <Button
                              variant="link"
                              type="button"
                              aria-label={`Edit ${v().name}`}
                              aria-expanded={edits.of(v().id) ? "true" : "false"}
                              aria-disabled={edits.of(v().id)?.saving() ? "true" : undefined}
                              data-edit-key={vendorKey(v().id)}
                              onClick={() => toggleEdit(v())}
                            >
                              Edit
                            </Button>
                            <Show when={budget()?.vendorLinks}>
                              <Button
                                variant="link"
                                type="button"
                                aria-label={`Budget for ${v().name}`}
                                aria-expanded={panel.isOpen(v().id) ? "true" : "false"}
                                data-budget-key={v().id}
                                onClick={() =>
                                  panel.isOpen(v().id) ? panel.close() : panel.show(v().id)
                                }
                              >
                                Budget
                              </Button>
                            </Show>
                            <Show when={!v().directoryVendorId || v().inviteEmail}>
                              <Button
                                variant="link"
                                type="button"
                                aria-label={
                                  v().directoryVendorId
                                    ? `Send invite again to ${v().name}`
                                    : `List in directory: ${v().name}`
                                }
                                aria-expanded={inviteOf(v().id) ? "true" : "false"}
                                data-invite-key={v().id}
                                onClick={() => (inviteOf(v().id) ? closeInvite() : openInvite(v()))}
                              >
                                {v().directoryVendorId ? "Send invite again" : "List in directory"}
                              </Button>
                            </Show>
                            <Show when={v().directoryVendorId}>
                              <Button
                                variant="link"
                                type="button"
                                aria-label={`Enquire with ${v().name}`}
                                onClick={() => setEnquireVendor(v())}
                              >
                                Enquire
                              </Button>
                            </Show>
                            <Button
                              variant="bareDanger"
                              type="button"
                              aria-label={`Delete ${v().name}`}
                              data-undo-key={vendorKey(v().id)}
                              onClick={(e) => deleteVendor(v(), e)}
                            >
                              ✕
                            </Button>
                          </div>
                        </Show>
                      </div>

                      <Show when={v().notes}>
                        <p class="text-text-muted text-ui-sm mt-2 max-w-prose wrap-anywhere whitespace-pre-line">
                          {v().notes}
                        </p>
                      </Show>

                      <Show when={props.currency !== null && budget()}>
                        {(snapshot) => (
                          <VendorBudgetFigures
                            quotedMinor={v().quotedMinor}
                            lines={linesOf()(v().id)}
                            snapshot={snapshot()}
                            currency={props.currency!}
                            busy={panel.busy()}
                            onUse={
                              props.canEdit
                                ? (line, quotedMinor) => void takeQuote(v(), line.id, quotedMinor)
                                : undefined
                            }
                          />
                        )}
                      </Show>

                      <div class="flex flex-col">
                        <Show when={props.canEdit}>
                          <Reveal when={booked()?.vendorId === v().id}>
                            <div class="pt-2">
                              <BookedTasks
                                tasks={booked()?.tasks ?? []}
                                isDone={isTaskDone}
                                onTick={tickTask}
                                onClose={closeBooked}
                              />
                            </div>
                          </Reveal>
                          <Reveal when={panel.isOpen(v().id) && budget()?.vendorLinks === true}>
                            <div class="pt-2" data-vendor-budget>
                              <VendorBudgetPanel
                                vendorName={v().name}
                                lines={linesOf()(v().id)}
                                linkable={linkableLines(budget(), v().category)}
                                busy={panel.busy()}
                                out={panel.out(v().id)}
                                refusal={panel.refusal()}
                                onAdd={() => void addLine(v(), "add")}
                                onNew={(name) => void addLine(v(), "choose", name)}
                                onLink={(line) => void linkTo(v(), line.id)}
                                onUnlink={(line) => void unlink(v(), line.id)}
                                onCancel={panel.close}
                              />
                            </div>
                          </Reveal>
                          <Reveal when={edits.of(v().id) !== undefined}>
                            <Show when={edits.of(v().id)} keyed>
                              {(edit) => (
                                <div class="pt-2">
                                  <VendorEditor
                                    edit={edit}
                                    editKey={vendorKey(v().id)}
                                    currency={props.currency}
                                    onSave={(changes) => queuePatch(edit.opened.id, changes)}
                                    onClose={() => edits.close(edit.opened.id, edit)}
                                  />
                                </div>
                              )}
                            </Show>
                          </Reveal>
                        </Show>

                        <Reveal when={inviteOf(v().id) !== null}>
                          <div class="pt-2">
                            <div class={`${ROW_FORM_CLASS} flex-col`}>
                              <output
                                class={
                                  inviteOf(v().id)?.sent
                                    ? "text-text text-ui-sm block wrap-anywhere"
                                    : "sr-only"
                                }
                              >
                                {inviteOf(v().id)?.sent}
                              </output>
                              <Show
                                when={inviteOf(v().id)?.sent}
                                fallback={
                                  <form
                                    aria-label={`Invite ${v().name}`}
                                    onSubmit={(e) => sendInvite(e, v())}
                                    class="flex w-full flex-wrap items-end gap-3"
                                  >
                                    <Show when={inviteOf(v().id)?.refusal}>
                                      {(refusal) => (
                                        <Notice
                                          tone={refusal().tone}
                                          size="sm"
                                          alert
                                          class="w-full wrap-anywhere"
                                        >
                                          {refusal().words}
                                        </Notice>
                                      )}
                                    </Show>
                                    <Field label="Vendor email (for claim invite)" class="w-56">
                                      {(field) => (
                                        <Input
                                          {...field}
                                          size="form-compact"
                                          type="email"
                                          required
                                          aria-describedby={
                                            [
                                              field["aria-describedby"],
                                              kindOf(v()) === "again" && `invite-note-${v().id}`,
                                            ]
                                              .filter(Boolean)
                                              .join(" ") || undefined
                                          }
                                          value={inviteAddress()}
                                          onInput={(e) => setInviteAddress(e.currentTarget.value)}
                                          placeholder="vendor@example.com"
                                        />
                                      )}
                                    </Field>
                                    <div class="flex items-end gap-2 max-[20rem]:flex-wrap">
                                      <Button
                                        type="submit"
                                        variant="primary"
                                        size="form"
                                        aria-disabled={isInviteOut(v().id) ? "true" : undefined}
                                      >
                                        {sendLabel(kindOf(v()), isInviteOut(v().id))}
                                      </Button>
                                      <Button variant="quiet" size="form" onClick={closeInvite}>
                                        Cancel
                                      </Button>
                                    </div>
                                    <Show when={kindOf(v()) === "again"}>
                                      <p
                                        id={`invite-note-${v().id}`}
                                        class="text-text-muted text-ui-sm w-full"
                                      >
                                        If you change the address, the link sent to the old one
                                        stops working.
                                      </p>
                                    </Show>
                                  </form>
                                }
                              >
                                <Button
                                  variant="quiet"
                                  size="sm"
                                  data-invite-done
                                  onClick={closeInvite}
                                >
                                  Done
                                </Button>
                              </Show>
                            </div>
                          </div>
                        </Reveal>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
            </section>
          )}
        </For>
      </Show>

      <Show when={enquireVendor()}>
        {(v) => (
          <EnquireDialog
            open={true}
            weddingId={props.weddingId}
            directoryVendorId={v().directoryVendorId!}
            category={v().category}
            vendorName={v().name}
            onClose={() => setEnquireVendor(null)}
          />
        )}
      </Show>
    </div>
  );
}
