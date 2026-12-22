import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import Reveal from "@cire/ui/reveal";
import { useAuth } from "@shared/rp-auth/solid";
import { Chip } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { createMemo, createSignal, flush, For, onSettled, Show, untrack } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { createDeleteRefusal, isGone } from "../lib/delete-refusal";
import { hideVendor, showVendor } from "../lib/deleted-vendors";
import { markDirectoryListingLeft } from "../lib/directory-store";
import { peekCachedEnquiries } from "../lib/enquiries-store";
import { FIELD_BAR_CLASS } from "../lib/form-field";
import { formatMinor } from "../lib/money";
import { createQuoteEntry } from "../lib/quote-entry";
import { createRowEdit, createRowEdits, editRefusal, type SaveResult } from "../lib/row-edits";
import { categoryLabel, SERVICE_CATEGORIES } from "../lib/service-categories";
import { haptic } from "../lib/touch-feedback";
import { deleteWithUndo, isReturning, returned } from "../lib/undo-delete";
import {
  detailsOf,
  type VendorChanges,
  type VendorWords,
  wordsOf,
  wordsRefusal,
} from "../lib/vendor-words";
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
import EnquireDialog from "./EnquireDialog";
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

const vendorKey = (vendorId: string) => `vendor:${vendorId}`;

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

  const [listingId, setListingId] = createSignal<string | null>(null);
  const [listEmail, setListEmail] = createSignal("");
  const [listCategories, setListCategories] = createSignal<string[]>([]);
  const [invite, setInvite] = createSignal<{ email: string; sent: boolean } | null>(null);
  const [listingLoading, setListingLoading] = createSignal(false);

  const vendorsUrl = () => apiUrl(weddingPath(props.weddingId, "/vendors"));

  const load = (): Promise<VendorRow[]> => fetchVendors(props.weddingId, authFetch);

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

  const landVendors = (fn: (vs: VendorRow[]) => VendorRow[]) => {
    patchVendors(fn);
    if (isReadingVendors(props.weddingId)) void reload();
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
    } catch {
      haptic("reject");
      setError("Couldn't add that vendor.");
      void reload();
    }
  };

  const vendorUrl = (vendorId: string) => `${vendorsUrl()}/${encodeURIComponent(vendorId)}`;

  const chosenStatus = new Map<string, { status: VendorStatus }>();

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
      const status = chosenStatus.get(vendorId)?.status ?? updated.status;
      landVendors((vs) => vs.map((x) => (x.id === updated.id ? { ...updated, status } : x)));
      return "saved";
    } catch (err) {
      if (!isAuthExpired(err)) return { refused: editRefusal(0, "vendor") };
      redirectToLogin();
      return { refused: null };
    }
  };

  const rowWrites = new Map<string, Promise<SaveResult>>();

  const queuePatch = (
    vendorId: string,
    patch: VendorChanges & { status?: VendorStatus },
  ): Promise<SaveResult> => {
    const before = rowWrites.get(vendorId);
    const send = () => patchVendor(vendorId, patch);
    const turn = (before ? before.then(send) : send()).finally(() => {
      if (rowWrites.get(vendorId) === turn) rowWrites.delete(vendorId);
    });
    rowWrites.set(vendorId, turn);
    return turn;
  };

  const patchStatus = async (v: VendorRow, status: VendorStatus) => {
    patchVendors((vs) => vs.map((x) => (x.id === v.id ? { ...x, status } : x)));
    haptic("commit");
    const mine = { status };
    chosenStatus.set(v.id, mine);
    const result = await queuePatch(v.id, { status });
    if (chosenStatus.get(v.id) !== mine) return;
    chosenStatus.delete(v.id);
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
    const enquired = peekCachedEnquiries(weddingId)?.some((enquiry) => enquiry.vendorId === v.id);
    deleteWithUndo(
      {
        key: vendorKey(v.id),
        message: enquired
          ? `Deleted “${v.name}” and its enquiry`
          : `Deleted “${v.name}”. Any enquiry with them goes too.`,
        undoName: `Undo deleting “${v.name}”`,
        restored: `Restored “${v.name}”`,
        hide: () => hideVendor(v.id),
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
            markDirectoryListingLeft(weddingId, v.directoryVendorId);
          } catch (err) {
            if (isAuthExpired(err)) return redirectToLogin();
            showVendor(v.id);
            refuseDelete(
              "Couldn't delete that vendor.",
              `Couldn't delete “${v.name}”. It is back in My vendors.`,
            );
            void reload();
          }
        },
      },
      click,
    );
  };

  const openListing = (v: VendorRow) => {
    setListingId(v.id);
    setListEmail(v.email ?? "");
    setListCategories([v.category]);
    setInvite(null);
  };

  const listingLink = (vendorId: string) =>
    document.querySelector<HTMLElement>(`[data-listing-key="${CSS.escape(vendorId)}"]`);

  const closeListing = () => {
    const link = listingLink(listingId() ?? "");
    setListingId(null);
    setListEmail("");
    setListCategories([]);
    setInvite(null);
    setListingLoading(false);
    flush();
    link?.focus({ preventScroll: true });
  };

  const submitListing = async (e: Event, v: VendorRow) => {
    e.preventDefault();
    setListingLoading(true);
    setError(null);
    try {
      const res = await authFetch(
        apiUrl(
          weddingPath(props.weddingId, `/vendors/${encodeURIComponent(v.id)}/list-in-directory`),
        ),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: v.name,
            email: listEmail().trim() || null,
            categories: listCategories(),
          }),
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`list ${res.status}`);
      const data = (await res.json()) as { directoryVendorId?: string; invited: boolean };
      const { directoryVendorId } = data;
      if (directoryVendorId)
        patchVendors((vs) => vs.map((x) => (x.id === v.id ? { ...x, directoryVendorId } : x)));
      setInvite({ email: listEmail().trim(), sent: data.invited === true });
      haptic("commit");
    } catch {
      haptic("reject");
      setError("Couldn't list that vendor in the directory.");
    } finally {
      setListingLoading(false);
    }
  };

  return (
    <div class="flex flex-col gap-6">
      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>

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
                        <span class="text-text text-ui-base min-w-40 flex-1 font-medium wrap-anywhere">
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
                            <Button
                              variant="link"
                              type="button"
                              aria-label={`List ${v().name} in directory`}
                              aria-expanded={listingId() === v().id ? "true" : "false"}
                              data-listing-key={v().id}
                              onClick={() =>
                                listingId() === v().id ? closeListing() : openListing(v())
                              }
                            >
                              List in directory
                            </Button>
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

                      <Show when={props.canEdit}>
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

                      <Reveal when={listingId() === v().id}>
                        <div class="pt-2">
                          <div class="border-border/60 ml-2 flex flex-col gap-3 border-l pl-3">
                            <Show
                              when={invite()}
                              fallback={
                                <form
                                  onSubmit={(e) => submitListing(e, v())}
                                  class="flex flex-wrap items-end gap-3"
                                >
                                  <Field label="Vendor email (for claim invite)" class="w-56">
                                    {(field) => (
                                      <Input
                                        {...field}
                                        size="form-compact"
                                        type="email"
                                        value={listEmail()}
                                        onInput={(e) => setListEmail(e.currentTarget.value)}
                                        placeholder="vendor@example.com"
                                      />
                                    )}
                                  </Field>
                                  <div class="flex items-end gap-2">
                                    <Button
                                      type="submit"
                                      variant="primary"
                                      size="form"
                                      disabled={listingLoading()}
                                    >
                                      {listingLoading() ? "Listing…" : "List + invite"}
                                    </Button>
                                    <Button variant="quiet" size="form" onClick={closeListing}>
                                      Cancel
                                    </Button>
                                  </div>
                                </form>
                              }
                            >
                              <div class="flex flex-col gap-2">
                                <Show
                                  when={invite()?.sent}
                                  fallback={
                                    <Notice tone="warn" alert>
                                      Listed, but the claim invite to {invite()?.email} did not
                                      send.
                                    </Notice>
                                  }
                                >
                                  <output class="text-text text-ui-sm block">
                                    Listed! We emailed {v().name} a link to claim it at{" "}
                                    {invite()?.email}.
                                  </output>
                                </Show>
                                <Button
                                  variant="quiet"
                                  size="sm"
                                  class="self-start"
                                  onClick={closeListing}
                                >
                                  Done
                                </Button>
                              </div>
                            </Show>
                          </div>
                        </div>
                      </Reveal>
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
