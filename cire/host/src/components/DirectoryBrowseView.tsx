import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Loading from "@cire/ui/loading";
import { useAuth } from "@shared/rp-auth/solid";
import { Chip } from "@shared/ui/ui/chip";
import { Field } from "@shared/ui/ui/field";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import { createMemo, createSignal, flush, For, onCleanup, onSettled, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import {
  type BrowseListing,
  freshDirectoryPage,
  markDirectoryListingAdded,
  refuseDirectoryPage,
  setFreshDirectoryPage,
} from "../lib/directory-store";
import { FIELD_BAR_CLASS } from "../lib/form-field";
import { categoryLabel, SERVICE_CATEGORIES } from "../lib/service-categories";
import { haptic } from "../lib/touch-feedback";
import { invalidateVendors, upsertCachedVendor, type VendorRow } from "../lib/vendors-store";
import EnquireDialog from "./EnquireDialog";
import { FilterSearch, FilterSelect } from "./FilterField";
import { Globe } from "./icons";
import { InstagramMark, LINK_PILL_ROW, LinkPill } from "./LinkPill";

const LISTING_CLASS = cardClass({ padding: "sm" });

interface DirectoryBrowseViewProps {
  weddingId: string;
  canEdit?: boolean;
}

const PAGE_SIZE = 24;

export default function DirectoryBrowseView(props: DirectoryBrowseViewProps) {
  const { authFetch } = useAuth();

  // Filter state
  const [category, setCategory] = createSignal("");
  const [q, setQ] = createSignal("");
  const [location, setLocation] = createSignal("");

  // Results state
  const [listings, setListings] = createSignal<BrowseListing[]>([]);
  const [total, setTotal] = createSignal(0);
  const [offset, setOffset] = createSignal(0);

  // UI state
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [addError, setAddError] = createSignal<string | null>(null);

  // Detail modal state
  const [modalListing, setModalListing] = createSignal<BrowseListing | null>(null);
  const shownListing = heldWhileClosing(modalListing);

  // Add flow state
  const [addingId, setAddingId] = createSignal<string | null>(null);
  // category picker for multi-category listings
  const [pickerListingId, setPickerListingId] = createSignal<string | null>(null);
  const [pickerCategory, setPickerCategory] = createSignal("");

  // Enquire flow state
  const [enquireListing, setEnquireListing] = createSignal<BrowseListing | null>(null);

  // Debounce timer
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;

  // Safe href: only allow http/https URLs (prevents javascript: XSS)
  const safeHref = (u: string | null | undefined): string | null => {
    if (!u) return null;
    try {
      const p = new URL(u);
      return p.protocol === "https:" || p.protocol === "http:" ? u : null;
    } catch {
      return null;
    }
  };

  // Safe Instagram handle: strip leading @/whitespace, accept only [A-Za-z0-9._]+
  const safeInstagramHref = (handle: string | null | undefined): string | null => {
    if (!handle) return null;
    const cleaned = handle.replace(/^[@\s]+/, "");
    return /^[A-Za-z0-9._]+$/.test(cleaned) ? `https://instagram.com/${cleaned}` : null;
  };

  // The shown listing's own places, each checked once per listing.
  const shownWebsite = createMemo(() => safeHref(shownListing()?.website));
  const shownInstagram = createMemo(() => safeInstagramHref(shownListing()?.instagram));

  // Focus-return: track the element that triggered the modal open
  let modalOpener: HTMLElement | null = null;

  const buildUrl = (currentOffset: number) => {
    const params = new URLSearchParams();
    if (category()) params.set("category", category());
    if (q()) params.set("q", q());
    if (location()) params.set("location", location());
    params.set("limit", String(PAGE_SIZE));
    params.set("offset", String(currentOffset));
    return apiUrl(weddingPath(props.weddingId, `/directory?${params.toString()}`));
  };

  /** Numbers each page read: only the newest one's answer is drawn. */
  let pageSeq = 0;
  /** Listings added from this view. A page read sent before an add can come
   *  back without it, so every answer is marked with these first. */
  const addedHere = new Set<string>();
  const withAdded = (rows: BrowseListing[]) =>
    rows.map((l) => (addedHere.has(l.id) && !l.inWedding ? { ...l, inWedding: true } : l));

  const fetchPage = async (currentOffset: number, append: boolean) => {
    // Decided from the request, not from the filters when it answers: the
    // organiser can change them while it is out.
    const seq = ++pageSeq;
    const firstUnfiltered = currentOffset === 0 && !category() && !q() && !location();
    const url = buildUrl(currentOffset);
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(url);
      if (res.status === 401) {
        redirectToLogin();
        return;
      }
      if (!res.ok) throw new Error(`browse ${res.status}`);
      const body = (await res.json()) as { listings: BrowseListing[]; total: number };
      if (seq !== pageSeq) return;
      const data = { listings: withAdded(body.listings), total: body.total };
      if (append) {
        setListings((prev) => [...prev, ...data.listings]);
      } else {
        setListings(data.listings);
        // The unfiltered first page is what the tab opens on next time.
        if (firstUnfiltered) setFreshDirectoryPage(props.weddingId, data);
      }
      setTotal(data.total);
      setOffset(currentOffset);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      // A refused read stops the cached page being drawn, whichever read it
      // was; only the newest one's failure is shown.
      refuseDirectoryPage(props.weddingId);
      if (seq === pageSeq) setError("Couldn't load the vendor directory. Refresh to try again.");
    } finally {
      if (seq === pageSeq) setLoading(false);
    }
  };

  // The read is built from the filters: one just written is drawn first, so
  // the read carries it. Called from an event or the search timer, never inside
  // a computation.
  const resetAndFetch = () => {
    setOffset(0);
    flush();
    void fetchPage(0, false);
  };

  const scheduleSearch = () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(resetAndFetch, 300);
  };

  // The tab opens unfiltered, so a fresh cached first page draws at once.
  onSettled(() => {
    const page = freshDirectoryPage(props.weddingId);
    if (page) {
      setListings(page.listings);
      setTotal(page.total);
      setOffset(0);
      return;
    }
    void fetchPage(0, false);
  });

  onCleanup(() => clearTimeout(debounceTimer));

  const clearFilters = () => {
    setCategory("");
    setQ("");
    setLocation("");
    // will trigger via reactive signals — but we call resetAndFetch directly
    // since we're clearing all at once
    clearTimeout(debounceTimer);
    setOffset(0);
    flush();
    void fetchPage(0, false);
  };

  // Patch a listing's inWedding flag locally
  const markInWedding = (id: string) => {
    addedHere.add(id);
    markDirectoryListingAdded(props.weddingId, id);
    setListings((prev) => prev.map((l) => (l.id === id ? { ...l, inWedding: true } : l)));
    // also update modal if open
    setModalListing((ml) => (ml?.id === id ? { ...ml, inWedding: true } : ml));
  };

  const doAdd = async (listingId: string, chosenCategory: string) => {
    setAddingId(listingId);
    setAddError(null);
    try {
      const res = await authFetch(
        apiUrl(weddingPath(props.weddingId, `/directory/${encodeURIComponent(listingId)}/add`)),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category: chosenCategory }),
        },
      );
      if (res.status === 201 || res.status === 409) {
        // 409 is "already on the list" — from where the host stands the vendor
        // is now in the wedding either way, so both confirm.
        markInWedding(listingId);
        // A 201 carries the row it created, so it goes straight into the
        // vendors list. A 409 carries none, and neither does a body that
        // won't parse: the list is marked stale for the next load to fill.
        const created =
          res.status === 201
            ? await res
                .json()
                .then((body: { vendor?: VendorRow }) => body.vendor ?? null)
                .catch(() => null)
            : null;
        if (created) upsertCachedVendor(props.weddingId, created);
        else invalidateVendors(props.weddingId);
        haptic("commit");
      } else if (!res.ok) {
        haptic("reject");
        setAddError("Couldn't add this vendor. Please try again.");
      }
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      setAddError("Couldn't add this vendor. Please try again.");
    } finally {
      setAddingId(null);
      setPickerListingId(null);
      setPickerCategory("");
    }
  };

  const handleAddClick = (listing: BrowseListing) => {
    if (listing.categories.length === 1) {
      void doAdd(listing.id, listing.categories[0]!);
    } else {
      // multi-category: show picker
      setPickerListingId(listing.id);
      setPickerCategory(listing.categories[0] ?? "");
    }
  };

  const handlePickerConfirm = (listingId: string) => {
    if (!pickerCategory()) return;
    void doAdd(listingId, pickerCategory());
  };

  /** Escape, the scrim and the close button all land here, and nothing else
   *  does — `doAdd` deliberately leaves the modal open so the host can see the
   *  listing flip to "in your wedding" — so the dismiss buzz belongs here. */
  const closeModal = () => {
    haptic("dismiss");
    setModalListing(null);
    setPickerListingId(null);
    setPickerCategory("");
    // Return focus to the element that opened the modal
    modalOpener?.focus();
    modalOpener = null;
  };

  return (
    <div class="flex flex-col gap-6">
      {/* Filter bar. Filters are 28px pills (`FilterSelect`, `FilterSearch`),
          and the bar's one action is their height, `Button`'s `sm` (DESIGN.md
          §4, One pill language). */}
      <div class={FIELD_BAR_CLASS}>
        <Field label="Category">
          {(field) => (
            <FilterSelect
              {...field}
              value={category()}
              onChange={(e) => {
                setCategory(e.currentTarget.value);
                resetAndFetch();
              }}
            >
              <option value="">All categories</option>
              <For each={SERVICE_CATEGORIES}>{(c) => <option value={c.key}>{c.label}</option>}</For>
            </FilterSelect>
          )}
        </Field>

        <Field label="Keyword" class="min-w-40 flex-1">
          {(field) => (
            <FilterSearch
              {...field}
              value={q()}
              onInput={(e) => {
                setQ(e.currentTarget.value);
                scheduleSearch();
              }}
              placeholder="Search vendors…"
            />
          )}
        </Field>

        <Field label="Location">
          {(field) => (
            <FilterSearch
              {...field}
              value={location()}
              onInput={(e) => {
                setLocation(e.currentTarget.value);
                scheduleSearch();
              }}
              placeholder="City or region…"
            />
          )}
        </Field>

        <Button variant="quiet" size="sm" onClick={clearFilters}>
          Clear filters
        </Button>
      </div>

      {/* Global error */}
      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>

      {/* Add error */}
      <Show when={addError()}>
        <Notice tone="danger" alert>
          {addError()}
        </Notice>
      </Show>

      {/* Loading */}
      <Show when={loading() && listings().length === 0}>
        <Loading label="Loading vendors…" />
      </Show>

      {/* Empty state */}
      <Show when={!loading() && listings().length === 0 && !error()}>
        <p
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an `<output>` is inline and names a result of a form; this is a block line said once
          role="status"
          class="text-text-muted text-ui-sm italic"
        >
          No vendors match your filters.
        </p>
      </Show>

      {/* Results grid */}
      <Show when={listings().length > 0}>
        <ul class="auto-grid items-start [--auto-grid-min:19rem]">
          <For each={listings()}>
            {(item) => (
              <li class={LISTING_CLASS}>
                <div class="flex flex-col gap-1">
                  <span class="text-text text-ui-base font-medium">{item.name}</span>

                  {/* Category chips */}
                  <div class="flex flex-wrap gap-1">
                    <For each={item.categories}>
                      {(cat) => <Chip treatment="tag">{categoryLabel(cat)}</Chip>}
                    </For>
                  </div>

                  <Show when={item.locationText}>
                    <span class="text-text-muted text-ui-sm">{item.locationText}</span>
                  </Show>

                  <Show when={item.priceBand}>
                    <span class="text-text-muted text-ui-sm">{item.priceBand}</span>
                  </Show>

                  <Show when={item.description}>
                    <p class="text-text-muted text-ui-sm line-clamp-2">{item.description}</p>
                  </Show>
                </div>

                <div class="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    variant="link"
                    type="button"
                    onClick={(e) => {
                      modalOpener = e.currentTarget;
                      setModalListing(item);
                    }}
                  >
                    View
                  </Button>

                  <Show when={props.canEdit}>
                    <Show
                      when={!item.inWedding}
                      fallback={
                        <Button
                          variant="bare"
                          type="button"
                          disabled
                          aria-label="Already added to this wedding"
                        >
                          Added ✓
                        </Button>
                      }
                    >
                      {/* Category picker (shown inline when multi-category) */}
                      <Show
                        when={pickerListingId() === item.id}
                        fallback={
                          <div class="flex items-center gap-2">
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={addingId() === item.id}
                              onClick={() => handleAddClick(item)}
                            >
                              {addingId() === item.id ? "Adding…" : "Add to wedding"}
                            </Button>
                            <Button
                              variant="link"
                              type="button"
                              aria-label={`Enquire with ${item.name}`}
                              onClick={() => setEnquireListing(item)}
                            >
                              Enquire
                            </Button>
                          </div>
                        }
                      >
                        <div class="flex flex-col gap-2">
                          <RadioGroup
                            box="native"
                            size="sm"
                            name={`add-cat-${item.id}`}
                            value={pickerCategory()}
                            onChange={setPickerCategory}
                            aria-label="Pick a category"
                          >
                            <For each={item.categories}>
                              {(cat) => <RadioGroupItem value={cat} label={categoryLabel(cat)} />}
                            </For>
                          </RadioGroup>
                          <div class="flex gap-2">
                            <Button
                              variant="primary"
                              size="sm"
                              aria-label="Confirm add"
                              onClick={() => handlePickerConfirm(item.id)}
                            >
                              Confirm
                            </Button>
                            <Button
                              variant="quiet"
                              size="sm"
                              aria-label="Cancel category selection"
                              onClick={() => {
                                setPickerListingId(null);
                                setPickerCategory("");
                              }}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      </Show>
                    </Show>
                  </Show>
                </div>
              </li>
            )}
          </For>
        </ul>

        {/* Load more */}
        <Show when={listings().length < total()}>
          <div class="flex justify-center pt-2">
            <Button
              variant="quiet"
              aria-label={`Load more vendors, showing ${listings().length} of ${total()}`}
              onClick={() => void fetchPage(offset() + PAGE_SIZE, true)}
              disabled={loading()}
            >
              {loading() ? "Loading…" : "Load more"}
            </Button>
          </div>
        </Show>
      </Show>

      {/* Detail modal */}
      {/* Was a `fixed inset-0 z-50` scrim in a `<Portal>`, portalled because the
          dashboard shell sets `container-type` on its layout boxes, which brings
          `contain: layout` and makes them the containing block for
          `position: fixed` descendants. A top-layer dialog needs neither.

          It also deletes the hand-rolled half of a focus trap: a `tabIndex={-1}`
          with a `ref` that focused the panel, and a keydown handler whose only
          job was Escape. Both come from `showModal()` now.

          `heldWhileClosing` because the body is built from the listing, and
          closing sets it null — without it the dialog would fade out empty. */}
      <Modal
        open={modalListing() !== null}
        onClose={closeModal}
        label={shownListing()?.name ?? "Vendor"}
        // `open:` because a display class on a `<dialog>` beats the browser's
        // own `display: none` for a closed one, and this one stays mounted.
        class="max-h-[90vh] w-full max-w-lg gap-4 overflow-y-auto open:flex open:flex-col"
      >
        <Show when={shownListing()}>
          {(ml) => (
            <>
              <div class="flex items-start justify-between gap-4">
                <h2 class="text-text text-ui-md font-medium">{ml().name}</h2>
                <Button
                  variant="bare"
                  type="button"
                  aria-label="Close"
                  onClick={closeModal}
                  class="shrink-0"
                >
                  ✕
                </Button>
              </div>

              {/* Category chips */}
              <div class="flex flex-wrap gap-1">
                <For each={ml().categories}>
                  {(cat) => <Chip treatment="tag">{categoryLabel(cat)}</Chip>}
                </For>
              </div>

              <Show when={ml().locationText}>
                <p class="text-text-muted text-ui-sm">{ml().locationText}</p>
              </Show>

              <Show when={ml().priceBand}>
                <p class="text-text-muted text-ui-sm">
                  {ml().priceBand}
                  <Show when={ml().priceMinMinor != null || ml().priceMaxMinor != null}>
                    {" "}
                    <span class="text-text-muted text-ui-sm">
                      {ml().priceMinMinor != null
                        ? `from $${(ml().priceMinMinor! / 100).toFixed(0)}`
                        : ""}
                      {ml().priceMinMinor != null && ml().priceMaxMinor != null ? " – " : ""}
                      {ml().priceMaxMinor != null
                        ? `to $${(ml().priceMaxMinor! / 100).toFixed(0)}`
                        : ""}
                    </span>
                  </Show>
                </p>
              </Show>

              <Show when={ml().description}>
                <p class="text-text text-ui-base">{ml().description}</p>
              </Show>

              {/* Contact details: the listing's own places as pills, then how
                  to reach the vendor as text. */}
              <Show when={shownWebsite() || shownInstagram()}>
                <div class={LINK_PILL_ROW}>
                  <Show when={shownWebsite()}>
                    {(href) => (
                      <LinkPill
                        href={href()}
                        mark={Globe}
                        hint={`for ${ml().name}`}
                        label="Website"
                      />
                    )}
                  </Show>
                  <Show when={shownInstagram()}>
                    {(href) => (
                      <LinkPill
                        href={href()}
                        mark={InstagramMark}
                        hint={`for ${ml().name}`}
                        label="Instagram"
                      />
                    )}
                  </Show>
                </div>
              </Show>
              <div class="flex flex-col gap-1">
                <Show when={ml().email}>
                  <span class="text-text-muted text-ui-sm">{ml().email}</span>
                </Show>
                <Show when={ml().phone}>
                  <span class="text-text-muted text-ui-sm">{ml().phone}</span>
                </Show>
              </div>

              {/* Add CTA in modal */}
              <Show when={props.canEdit}>
                <Show
                  when={!ml().inWedding}
                  fallback={
                    <Button
                      variant="bare"
                      type="button"
                      disabled
                      aria-label="Already added to this wedding"
                    >
                      Added ✓
                    </Button>
                  }
                >
                  <Show
                    when={pickerListingId() === ml().id}
                    fallback={
                      <Button
                        variant="primary"
                        class="self-start"
                        disabled={addingId() === ml().id}
                        onClick={() => handleAddClick(ml())}
                      >
                        {addingId() === ml().id ? "Adding…" : "Add to wedding"}
                      </Button>
                    }
                  >
                    <div class="flex flex-col gap-2">
                      <RadioGroup
                        box="native"
                        size="sm"
                        name={`modal-add-cat-${ml().id}`}
                        value={pickerCategory()}
                        onChange={setPickerCategory}
                        aria-label="Pick a category"
                      >
                        <For each={ml().categories}>
                          {(cat) => <RadioGroupItem value={cat} label={categoryLabel(cat)} />}
                        </For>
                      </RadioGroup>
                      <div class="flex gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          aria-label="Confirm add"
                          onClick={() => handlePickerConfirm(ml().id)}
                        >
                          Confirm
                        </Button>
                        <Button
                          variant="quiet"
                          size="sm"
                          aria-label="Cancel category selection"
                          onClick={() => {
                            setPickerListingId(null);
                            setPickerCategory("");
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  </Show>
                </Show>
              </Show>
            </>
          )}
        </Show>
      </Modal>

      {/* Enquire dialog — one instance at root, keyed by the active listing */}
      <Show when={enquireListing()}>
        {(listing) => (
          <EnquireDialog
            open={true}
            weddingId={props.weddingId}
            directoryVendorId={listing().id}
            category={listing().categories[0] ?? "other"}
            vendorName={listing().name}
            onClose={() => setEnquireListing(null)}
          />
        )}
      </Show>
    </div>
  );
}
