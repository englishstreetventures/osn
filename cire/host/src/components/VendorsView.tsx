import Button, { buttonClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Reveal from "@cire/ui/reveal";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice } from "@shared/ui/ui/notice";
import { Portal } from "@solidjs/web";
import { createEffect, createMemo, createSignal, flush, onSettled, Show, untrack } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { type BookingPage, bookVendor, isBooking, overtakeBooking } from "../lib/booking";
import { budgetAccessor, clearVendorLinks, ensureBudget } from "../lib/budget-store";
import { addVendorLine, budgetWriter, linkLine, patchLine } from "../lib/budget-writes";
import { createDayClock } from "../lib/day-clock";
import { createDeleteRefusal, isGone } from "../lib/delete-refusal";
import { hideVendor, showVendor } from "../lib/deleted-vendors";
import { markDirectoryListingLeft } from "../lib/directory-store";
import { enquiriesAccessor, landVendorOnEnquiry } from "../lib/enquiries-store";
import { createLinePanel, type LineAction } from "../lib/line-panel";
import { followInApp, type InAppLink } from "../lib/link-click";
import { formatMinor } from "../lib/money";
import { createQuoteEntry, type QuoteEntry } from "../lib/quote-entry";
import { createRowEdit, createRowEdits, editRefusal, type SaveResult } from "../lib/row-edits";
import { categoryLabel, SERVICE_CATEGORIES } from "../lib/service-categories";
import { haptic } from "../lib/touch-feedback";
import { arrive, deleteWithUndo } from "../lib/undo-delete";
import { linesByVendor, linkableLines, saidOfAdd } from "../lib/vendor-budget";
import {
  bookedServices,
  stillToBook,
  type VendorService,
  vendorServices,
} from "../lib/vendor-services";
import { inVendorTurn } from "../lib/vendor-turns";
import { type VendorChanges, type VendorStatus, wordsOf } from "../lib/vendor-words";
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
import AddVendor, { type Added, type NewVendor } from "./AddVendor";
import { Bench, createPick, PickedHere } from "./Bench";
import EnquireDialog from "./EnquireDialog";
import PanelLoading from "./PanelLoading";
import { VendorBudgetFigures, VendorBudgetPanel } from "./VendorBudget";
import VendorDetails from "./VendorDetails";
import VendorEditor, { type VendorEdit } from "./VendorEditor";
import VendorInvite, { createVendorInvites } from "./VendorInvite";
import VendorsDue from "./VendorsDue";
import { BookedServices, type ServiceDesk, StillToBook } from "./VendorServices";

const NEW_VENDOR = "new";

interface VendorsViewProps {
  weddingId: string;
  /** The wedding's currency, which every quote is in. `null` until the settings are read: no quote is shown or taken. */
  currency: string | null;
  /** Owner/editor may add, book, edit and delete vendors and list them in the directory. */
  canEdit?: boolean;
  /** Owner-only operations (reserved; pass through canManage for parity). */
  canManage?: boolean;
  /** The way to Browse, where vendors are found. */
  browse?: InAppLink;
}

function foldOf(vendorId: string, services: readonly VendorService[]): string | null {
  const folded = ({ booked, choosing, declined }: VendorService) =>
    booked.length > 0 ? [...choosing, ...declined] : declined;
  return services.find((service) => folded(service).some(({ id }) => id === vendorId))?.key ?? null;
}

/**
 * The wedding's vendors by service: those still to book first, with their
 * candidates side by side, then those booked. A vendor opens to their details,
 * beside the lists or in their place in them. Booking one writes their budget
 * item and their checklist task too (`lib/booking.ts`).
 */
export default function VendorsView(props: VendorsViewProps) {
  const { authFetch } = useAuth();
  const weddingId = untrack(() => props.weddingId);
  const vendors = createMemo(vendorsAccessor(weddingId));
  const budget = createMemo(budgetAccessor(weddingId));
  const [budgetUnread, setBudgetUnread] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const refuseDelete = createDeleteRefusal(setError);
  const today = createDayClock();
  let list!: HTMLDivElement;
  let heading!: HTMLHeadingElement;

  const rows = () => vendors() ?? [];
  const vendorById = createMemo(() => new Map(rows().map((v) => [v.id, v])));
  const waiting = createMemo<boolean>(
    (was = true) => was && (vendors() === null || (budget() === null && !budgetUnread())),
  );
  const money = createMemo(() => {
    const { currency } = props;
    return currency === null
      ? null
      : (minor: number) => formatMinor(minor, currency, { wholeUnits: "exact" });
  });

  const services = createMemo(() => vendorServices(rows(), budget()));
  const [unfolded, setUnfolded] = createSignal<ReadonlySet<string>>(new Set());
  const setFold = (service: string, open: boolean) =>
    setUnfolded((keys) => {
      const next = new Set(keys);
      if (open) next.add(service);
      else next.delete(service);
      return next;
    });
  const pick = createPick({
    leaving: (id) => {
      const fold = foldOf(id, untrack(services));
      if (fold !== null) setFold(fold, true);
    },
  });
  const pinned = createMemo<VendorRow | null>(() => {
    const id = pick.id();
    if (id === null || pick.pane()) return null;
    return untrack(() => vendorById().get(id)) ?? null;
  });
  const listed = createMemo(() => {
    const pin = pinned();
    const now = pin && vendorById().get(pin.id);
    if (!now) return services();
    const { status, category, quotedMinor } = pin;
    const placed = { ...now, status, category, quotedMinor };
    return vendorServices(
      rows().map((v) => (v === now ? placed : v)),
      budget(),
    );
  });
  const openFold = createMemo(() => {
    const id = pick.id();
    return id === null || pick.pane() ? null : foldOf(id, listed());
  });
  const isUnfolded = (service: string) => unfolded().has(service) || openFold() === service;
  const toggleFold = (service: string) => {
    const open = !isUnfolded(service);
    if (!open && openFold() === service) pick.drop();
    setFold(service, open);
  };

  const heldBy = (at: HTMLElement) =>
    at.closest<HTMLElement>("[data-vendor]")?.dataset.vendor ??
    at.dataset.pick ??
    (pick.details.contains(at) ? untrack(pick.id) : null);
  createEffect(
    () => {
      listed();
      const at = document.activeElement;
      return at instanceof HTMLElement && list?.contains(at) ? { at, id: heldBy(at) } : null;
    },
    (had) => {
      if (had === null) return;
      queueMicrotask(() => {
        if (document.activeElement !== document.body || !list.isConnected) return;
        const { at, id } = had;
        const name = id && list.querySelector<HTMLElement>(`[data-pick="${CSS.escape(id)}"]`);
        (at.isConnected ? at : name || heading).focus({ preventScroll: true });
      });
    },
  );

  const openGone = createMemo(() => {
    const id = pick.id();
    return id !== null && id !== NEW_VENDOR && !vendorById().has(id);
  });
  createEffect(openGone, (gone) => {
    if (gone)
      queueMicrotask(() => {
        if (untrack(openGone) && pick.drop()) heading.focus({ preventScroll: true });
      });
  });
  const openVendor = createMemo<VendorRow | undefined>((was) => {
    const id = pick.id();
    return id === null || id === NEW_VENDOR ? undefined : (vendorById().get(id) ?? was);
  });

  const quoteFor = (stored: number | null) =>
    createQuoteEntry({ weddingId, authFetch, currency: () => props.currency, stored });
  const edits = createRowEdits<VendorEdit>();
  const [enquireVendor, setEnquireVendor] = createSignal<VendorRow | null>(null);

  const linesOf = createMemo(() => linesByVendor(budget()));
  const writer = budgetWriter(weddingId, authFetch);
  const budgetToggle = (vendorId: string) =>
    document.querySelector<HTMLElement>(`[data-budget-key="${CSS.escape(vendorId)}"]`);
  const panel = createLinePanel(budgetToggle);

  onSettled(() => {
    ensureBudget(weddingId, authFetch).catch((err) => {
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

  const vendorUrl = (vendorId: string) =>
    apiUrl(weddingPath(weddingId, `/vendors/${encodeURIComponent(vendorId)}`));

  const [chosen, setChosen] = createSignal<ReadonlyMap<string, { status: VendorStatus }>>(
    new Map(),
  );
  const choose = (vendorId: string, to: { status: VendorStatus } | null) =>
    setChosen((all) => {
      const next = new Map(all);
      if (to) next.set(vendorId, to);
      else next.delete(vendorId);
      return next;
    });
  const chosenFor = (vendorId: string) => untrack(chosen).get(vendorId);
  const asChosen = (v: VendorRow): VendorRow => ({ ...v, ...chosenFor(v.id) });
  const statusOf = (v: VendorRow) =>
    chosen().get(v.id)?.status ?? (isBooking(v.id) ? "booked" : v.status);

  const load = async (): Promise<VendorRow[]> =>
    (await fetchVendors(weddingId, authFetch)).map(asChosen);

  onSettled(() => {
    ensureVendorsLoaded(weddingId, load).catch((err) => {
      if (needsSignIn(err)) return redirectToLogin();
      setError("Couldn't load your vendors. Refresh to try again.");
    });
  });

  const reload = async () => {
    invalidateVendors(weddingId);
    try {
      await ensureVendorsLoaded(weddingId, load);
    } catch (err) {
      if (needsSignIn(err)) return redirectToLogin();
      setError("Couldn't refresh your vendors.");
    }
  };

  const patchVendors = (fn: (vs: VendorRow[]) => VendorRow[]) => {
    const cur = peekCachedVendors(weddingId);
    if (cur) setCachedVendors(weddingId, fn(cur));
  };

  const landVendors = (fn: (vs: VendorRow[]) => VendorRow[], readAgain = false) => {
    patchVendors(fn);
    if (readAgain || isReadingVendors(weddingId)) void reload();
  };
  const landVendor = (vendor: VendorRow, readAgain = false) => {
    landVendors(
      (vs) => vs.map((x) => (x.id === vendor.id ? asChosen({ ...x, ...vendor }) : x)),
      readAgain,
    );
    landVendorOnEnquiry(weddingId, vendor);
  };

  const refuse = (message: string) => {
    haptic("reject");
    setError(message);
  };

  const invites = createVendorInvites({
    weddingId,
    authFetch,
    land: landVendors,
    reread: () => void reload(),
  });

  const [newService, setNewService] = createSignal<string>(SERVICE_CATEGORIES[0]!.key);
  const newQuote = createMemo<QuoteEntry | null>(() =>
    pick.id() === NEW_VENDOR ? quoteFor(null) : null,
  );
  const focusNewName = () => pick.details.querySelector<HTMLElement>("[data-new-vendor]")?.focus();
  const openNew = (click: MouseEvent & { pointerType?: string }) => {
    pick.toggle(NEW_VENDOR, click);
    if (click.detail === 0 || click.pointerType === "mouse") focusNewName();
  };
  const openNewFor = (service: string) => {
    setNewService(service);
    pick.show(NEW_VENDOR);
    focusNewName();
  };

  const addVendor = async (typed: NewVendor): Promise<Added> => {
    setError(null);
    try {
      const res = await authFetch(apiUrl(weddingPath(weddingId, "/vendors")), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...typed,
          status: typed.quotedMinor === null ? "researching" : "quoted",
        }),
      });
      if (res.status === 401) {
        redirectToLogin();
        return { refused: null };
      }
      if (!res.ok) throw new Error(`create ${res.status}`);
      const { vendor } = (await res.json()) as { vendor: VendorRow };
      arrive(vendorKey(vendor.id));
      landVendors((vs) => [...vs.filter((v) => v.id !== vendor.id), vendor]);
      haptic("commit");
      return { id: vendor.id };
    } catch {
      haptic("reject");
      void reload();
      return { refused: "Couldn't add that vendor." };
    }
  };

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
      const { vendor } = (await res.json()) as { vendor: VendorRow };
      const before = peekCachedVendors(weddingId)?.find((x) => x.id === vendorId);
      landVendor(
        vendor,
        before !== undefined && before.directoryVendorId !== vendor.directoryVendorId,
      );
      return "saved";
    } catch (err) {
      if (!isAuthExpired(err)) return { refused: editRefusal(0, "vendor") };
      redirectToLogin();
      return { refused: null };
    }
  };

  const queuePatch = (vendorId: string, patch: VendorChanges & { status?: VendorStatus }) => {
    overtakeBooking(vendorId);
    return inVendorTurn(vendorId, () => patchVendor(vendorId, patch));
  };

  const bookingPage: BookingPage = {
    weddingId,
    authFetch,
    currency: () => props.currency,
    landVendor,
    rereadVendors: reload,
  };
  const book = (v: VendorRow, click?: MouseEvent) => {
    choose(v.id, null);
    void bookVendor(bookingPage, v, click);
  };

  const patchStatus = async (v: VendorRow, status: VendorStatus) => {
    if (status === "booked") return book(v);
    const mine = { status };
    choose(v.id, mine);
    patchVendors((vs) => vs.map((x) => (x.id === v.id ? { ...x, status } : x)));
    haptic("commit");
    const result = await queuePatch(v.id, { status });
    if (chosenFor(v.id) !== mine) return;
    choose(v.id, null);
    if (result === "saved" || result.refused === null) return;
    refuse("Couldn't update that vendor.");
    void reload();
  };

  const openEdit = (v: VendorRow) =>
    edits.open(v.id, { ...createRowEdit(v, wordsOf(v)), quote: quoteFor(v.quotedMinor) });
  const toggleEdit = (v: VendorRow) => {
    const open = edits.of(v.id);
    if (!open) openEdit(v);
    else if (!open.saving()) edits.close(v.id);
  };
  const addQuote = (v: VendorRow) => {
    if (untrack(pick.id) !== v.id) pick.show(v.id);
    if (!edits.of(v.id)) openEdit(v);
    flush();
    pick.details.querySelector<HTMLElement>("[data-vendor-quote]")?.focus();
  };

  createEffect(pick.id, (_, left) => {
    if (left === undefined || left === null) return;
    panel.drop(left);
    invites.drop(left);
  });

  const deleteVendor = (v: VendorRow, click: MouseEvent) => {
    const url = vendorUrl(v.id);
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
          overtakeBooking(v.id);
          panel.drop(v.id);
          invites.drop(v.id);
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

  const details = (v: () => VendorRow) => (
    <VendorDetails
      vendor={v()}
      status={statusOf(v())}
      money={money()}
      canEdit={props.canEdit}
      onStatus={(status) => void patchStatus(v(), status)}
      figures={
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
      }
      edit={{
        open: edits.of(v().id) !== undefined,
        saving: edits.of(v().id)?.saving() ?? false,
        onToggle: () => toggleEdit(v()),
      }}
      budget={
        budget()?.vendorLinks
          ? {
              open: panel.isOpen(v().id),
              onToggle: () => (panel.isOpen(v().id) ? panel.close() : panel.show(v().id)),
            }
          : undefined
      }
      invite={
        !v().listingGone && (!v().directoryVendorId || v().inviteEmail)
          ? {
              open: invites.of(v().id) !== null,
              onToggle: () => (invites.of(v().id) ? invites.close() : invites.open(v())),
            }
          : undefined
      }
      leftCire={v().listingGone === true}
      onEnquire={
        v().directoryVendorId && !v().listingGone ? () => setEnquireVendor(v()) : undefined
      }
      onDelete={(click) => deleteVendor(v(), click)}
    >
      <Reveal when={panel.isOpen(v().id) && budget()?.vendorLinks === true}>
        <div class="pt-4" data-vendor-budget>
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
            <div class="pt-4">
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
      <Reveal when={invites.of(v().id) !== null}>
        <div class="pt-4">
          <VendorInvite vendor={v()} invites={invites} />
        </div>
      </Reveal>
    </VendorDetails>
  );

  const desk: ServiceDesk = {
    pick,
    now: (v) => vendorById().get(v.id) ?? v,
    get budget() {
      return budget();
    },
    linesOf: (vendorId) => linesOf()(vendorId),
    get money() {
      return money();
    },
    get nowMs() {
      return today();
    },
    get canEdit() {
      return props.canEdit;
    },
    isUnfolded,
    onFold: toggleFold,
    onBook: book,
    onQuote: addQuote,
  };
  const toBook = createMemo(() => stillToBook(listed()));
  const booked = createMemo(() => bookedServices(listed()));

  return (
    <div class="flex flex-col gap-6 @3xl/panel:gap-8">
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

      <Show when={!waiting()} fallback={error() === null ? <PanelLoading /> : undefined}>
        <Show when={pick.pane()}>
          <Portal mount={pick.resting}>
            <VendorsDue
              vendors={rows()}
              budget={budget()}
              money={money()}
              nowMs={today()}
              canEdit={props.canEdit}
              onQuote={addQuote}
            />
          </Portal>
        </Show>
        <Show when={pick.id()} keyed>
          {(id) => (
            <Portal mount={pick.details}>
              <Show
                when={id !== NEW_VENDOR}
                fallback={
                  <Show when={newQuote()} keyed>
                    {(quote) => (
                      <AddVendor
                        service={newService()}
                        onService={setNewService}
                        quote={quote}
                        currency={props.currency}
                        onAdd={addVendor}
                        onDone={(vendorId) => {
                          if (untrack(pick.id) === NEW_VENDOR) pick.show(vendorId);
                        }}
                      />
                    )}
                  </Show>
                }
              >
                <Show when={openVendor()}>{(vendor) => details(vendor)}</Show>
              </Show>
            </Portal>
          )}
        </Show>

        <Bench
          pick={pick}
          label="What is coming up, and vendor details"
          title={pick.id() === NEW_VENDOR ? "Add a vendor" : openVendor()?.name}
          sub={openVendor() ? categoryLabel(openVendor()!.category) : undefined}
        >
          <div ref={(el) => (list = el)} class="flex flex-col gap-6 @3xl/panel:gap-8">
            <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <h3
                ref={(el) => (heading = el)}
                tabindex="-1"
                class="text-text text-ui-md rounded-ui-sm font-medium"
              >
                <Show when={services().length > 0} fallback="Services">
                  {bookedServices(services()).length} of {services().length} services booked
                </Show>
              </h3>
              <Show when={props.canEdit}>
                <div class="flex flex-wrap items-center gap-2">
                  <Show when={props.browse}>
                    {(browse) => (
                      <a
                        href={browse().href}
                        class={buttonClass({ variant: "outline", size: "form" })}
                        onClick={(e) => followInApp(browse())(e)}
                      >
                        Find vendors
                      </a>
                    )}
                  </Show>
                  <Button
                    variant="primary"
                    size="form"
                    type="button"
                    data-pick={NEW_VENDOR}
                    aria-expanded={pick.id() === NEW_VENDOR ? "true" : "false"}
                    onClick={openNew}
                  >
                    Add vendor
                  </Button>
                </div>
              </Show>
            </div>
            <Show when={!pick.pane() && pick.id() === NEW_VENDOR}>
              <div class={cardClass({ padding: "md" })}>
                <PickedHere pick={pick} />
              </div>
            </Show>

            <Show
              when={services().length > 0}
              fallback={
                <EmptyState
                  title="No vendors yet"
                  description={
                    props.canEdit
                      ? "Add one above, or find one in Browse."
                      : "The wedding's owners and editors add its vendors here."
                  }
                />
              }
            >
              <div
                class={[
                  "grid items-start gap-6 @3xl/panel:gap-8",
                  {
                    "@min-[92rem]/panel:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]":
                      toBook().length > 0 && booked().length > 0,
                  },
                ]}
              >
                <Show when={toBook().length > 0}>
                  <StillToBook
                    services={toBook()}
                    serviceNow={(key) => services().find((service) => service.key === key)}
                    desk={desk}
                    browse={props.browse}
                    onAdd={openNewFor}
                  />
                </Show>
                <Show when={booked().length > 0}>
                  <BookedServices services={booked()} desk={desk} />
                </Show>
              </div>
            </Show>
          </div>
        </Bench>
      </Show>

      <Show when={enquireVendor()}>
        {(v) => (
          <EnquireDialog
            open={true}
            weddingId={weddingId}
            directoryVendorId={v().directoryVendorId!}
            category={v().category}
            vendorName={v().name}
            onClose={() => {
              const key = vendorKey(v().id);
              setEnquireVendor(null);
              flush();
              if (document.activeElement === document.body) {
                document
                  .querySelector<HTMLElement>(`[data-edit-key="${CSS.escape(key)}"]`)
                  ?.focus();
              }
            }}
          />
        )}
      </Show>
    </div>
  );
}
