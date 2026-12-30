import AvailabilityMark from "@cire/ui/availability-mark";
import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { useAuth } from "@shared/rp-auth/solid";
import { Chip } from "@shared/ui/ui/chip";
import { Field } from "@shared/ui/ui/field";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  lazy,
  Loading as LoadingBoundary,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import {
  beginDirectoryRead,
  type BrowseListing,
  type EventAvailability,
  freshDirectoryPage,
  hasDeletedEnquiry,
  hasLeftWedding,
  markDirectoryListingAdded,
  refuseDirectoryPage,
  setFreshDirectoryPage,
} from "../lib/directory-store";
import { ensureOk, listingNotFound, VENDOR_GONE } from "../lib/enquiries-api";
import { formatDay } from "../lib/event-display";
import { FIELD_BAR_CLASS } from "../lib/form-field";
import type { InAppLink } from "../lib/link-click";
import { createListingRead } from "../lib/listing-read";
import { guideAmount } from "../lib/price-guide";
import { categoryLabel, SERVICE_CATEGORIES } from "../lib/service-categories";
import { haptic } from "../lib/touch-feedback";
import { noteVendorLeftCire, readVendors, settleVendorDelete } from "../lib/vendor-writes";
import { invalidateVendors, upsertCachedVendor, type VendorRow } from "../lib/vendors-store";
import EnquireDialog from "./EnquireDialog";
import { FilterSearch, FilterSelect } from "./FilterField";
import { Globe } from "./icons";
import { InstagramMark, LINK_PILL_ROW, LinkPill } from "./LinkPill";
import ListingContact from "./ListingContact";
import ListingEnquiry from "./ListingEnquiry";
import { ListingCover, ListingPackages, ListingPhotos } from "./ListingShowcase";
import PanelLoading from "./PanelLoading";

const loadListingAvailability = () => import("./ListingAvailability");
const ListingAvailability = lazy(loadListingAvailability);

const LISTING_CLASS = cardClass({ padding: "sm" });

const OPENED = {
  alone: {
    frame: "max-w-lg",
    photos: "(min-width: 32rem) calc(29rem - 2px), calc(100vw - 3rem - 2px)",
  },
  withDays: {
    frame: "max-w-4xl",
    photos:
      "(min-width: 56rem) calc(25rem - 2px), (min-width: 45.125rem) calc(100vw - 31rem - 2px), calc(100vw - 3rem - 2px)",
  },
} as const;

const EVENTS_ON_CARD = 3;

function CardEvents(props: { events: readonly EventAvailability[] }) {
  const more = () => props.events.length - EVENTS_ON_CARD;
  return (
    <ul aria-label="Your events" class="flex list-none flex-col gap-2 p-0">
      <For each={props.events.slice(0, EVENTS_ON_CARD)}>
        {(event) => (
          <li class="flex items-center justify-between gap-3 @max-[20rem]/frame:flex-col @max-[20rem]/frame:items-start @max-[20rem]/frame:gap-1">
            <span class="flex min-w-0 flex-col">
              <span class="text-text text-ui-sm truncate @max-[20rem]/frame:wrap-anywhere @max-[20rem]/frame:whitespace-normal">
                {event.eventName}
              </span>
              <span class="text-text-muted text-ui-xs">{formatDay(event.day)}</span>
            </span>
            <AvailabilityMark status={event.status} />
          </li>
        )}
      </For>
      <Show when={more() > 0}>
        <li class="text-text-muted text-ui-xs">and {more()} more</li>
      </Show>
    </ul>
  );
}

interface DirectoryBrowseViewProps {
  weddingId: string;
  canEdit?: boolean;
  /** Given while the plan has no vendor list: a listing then offers Enquire in
   *  place of "Add to wedding", and this opens what was sent. */
  enquiriesLink?: InAppLink;
}

const PAGE_SIZE = 24;

export default function DirectoryBrowseView(props: DirectoryBrowseViewProps) {
  const { authFetch } = useAuth();

  const [category, setCategory] = createSignal("");
  const [q, setQ] = createSignal("");
  const [location, setLocation] = createSignal("");

  const [listings, setListings] = createSignal<BrowseListing[]>([]);
  const [total, setTotal] = createSignal(0);
  const [offset, setOffset] = createSignal(0);

  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [addError, setAddError] = createSignal<string | null>(null);

  const [modalListing, setModalListing] = createSignal<BrowseListing | null>(null);
  const shownListing = heldWhileClosing(modalListing);

  const [addingId, setAddingId] = createSignal<string | null>(null);
  const [pickerListingId, setPickerListingId] = createSignal<string | null>(null);
  const [pickerCategory, setPickerCategory] = createSignal("");

  const [enquireListing, setEnquireListing] = createSignal<BrowseListing | null>(null);

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;

  const safeHref = (u: string | null | undefined): string | null => {
    if (!u) return null;
    try {
      const p = new URL(u);
      return p.protocol === "https:" || p.protocol === "http:" ? u : null;
    } catch {
      return null;
    }
  };

  const safeInstagramHref = (handle: string | null | undefined): string | null => {
    if (!handle) return null;
    const cleaned = handle.replace(/^[@\s]+/, "");
    return /^[A-Za-z0-9._]+$/.test(cleaned) ? `https://instagram.com/${cleaned}` : null;
  };

  const shownDays = () => {
    const listing = shownListing();
    return listing?.availability !== undefined && !isGone(listing.id);
  };
  const opened = () => (shownDays() ? OPENED.withDays : OPENED.alone);
  const shownWebsite = createMemo(() => safeHref(shownListing()?.website));
  const shownInstagram = createMemo(() => safeInstagramHref(shownListing()?.instagram));

  let modalOpener: HTMLElement | null = null;

  createEffect(
    () => listings().length > 0,
    (some) => {
      if (some) void loadListingAvailability();
    },
  );

  const buildUrl = (currentOffset: number) => {
    const params = new URLSearchParams();
    if (category()) params.set("category", category());
    if (q()) params.set("q", q());
    if (location()) params.set("location", location());
    params.set("limit", String(PAGE_SIZE));
    params.set("offset", String(currentOffset));
    return apiUrl(weddingPath(props.weddingId, `/directory?${params.toString()}`));
  };

  let pageSeq = 0;
  const addedHere = new Set<string>();
  const withAdded = (rows: BrowseListing[]) => {
    for (const { id } of rows) if (hasLeftWedding(props.weddingId, id)) addedHere.delete(id);
    return rows.map((l) => (addedHere.has(l.id) && !l.inWedding ? { ...l, inWedding: true } : l));
  };

  const fetchPage = async (currentOffset: number, append: boolean) => {
    const seq = ++pageSeq;
    const firstUnfiltered = currentOffset === 0 && !category() && !q() && !location();
    const url = buildUrl(currentOffset);
    const landed = beginDirectoryRead(props.weddingId);
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(url);
      if (res.status === 401) {
        redirectToLogin();
        return;
      }
      if (!res.ok) throw new Error(`browse ${res.status}`);
      const body = (await res.json()) as { listings: BrowseListing[]; total: number | null };
      if (seq !== pageSeq) return;
      const rows = landed(withAdded(body.listings));
      const matching = body.total ?? untrack(total);
      if (append) {
        setListings((prev) => [...prev, ...rows]);
      } else {
        setListings(rows);
        if (firstUnfiltered) {
          setFreshDirectoryPage(props.weddingId, { listings: rows, total: matching });
        }
      }
      setTotal(matching);
      setOffset(currentOffset);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      refuseDirectoryPage(props.weddingId);
      if (seq === pageSeq) setError("Couldn't load the vendor directory. Refresh to try again.");
    } finally {
      if (seq === pageSeq) setLoading(false);
    }
  };

  const resetAndFetch = () => {
    setOffset(0);
    flush();
    void fetchPage(0, false);
  };

  const scheduleSearch = () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(resetAndFetch, 300);
  };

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

  onCleanup(() => {
    clearTimeout(debounceTimer);
    pageSeq++;
  });

  const clearFilters = () => {
    setCategory("");
    setQ("");
    setLocation("");
    clearTimeout(debounceTimer);
    setOffset(0);
    flush();
    void fetchPage(0, false);
  };

  const inWedding = (listing: BrowseListing) =>
    listing.inWedding && !hasLeftWedding(props.weddingId, listing.id);

  const enquired = (listing: BrowseListing) =>
    listing.enquired === true &&
    !hasLeftWedding(props.weddingId, listing.id) &&
    !hasDeletedEnquiry(props.weddingId, listing.id);

  const redrawListing = (id: string, now: Partial<BrowseListing>) => {
    setListings((prev) => prev.map((l) => (l.id === id ? { ...l, ...now } : l)));
    setModalListing((ml) => (ml?.id === id ? { ...ml, ...now } : ml));
  };

  const markInWedding = (id: string) => {
    addedHere.add(id);
    markDirectoryListingAdded(props.weddingId, id);
    redrawListing(id, { inWedding: true });
  };

  const markEnquired = (id: string) => {
    addedHere.add(id);
    redrawListing(id, { inWedding: true, enquired: true });
  };

  let closeListing: HTMLButtonElement | undefined;
  const viewButton = (listingId: string) =>
    document.querySelector<HTMLElement>(`[data-browse-key="${CSS.escape(listingId)}"]`);
  const focusIfLost = (listingId: string) => {
    flush();
    if (document.activeElement !== document.body) return;
    if (modalListing() !== null) return closeListing?.focus();
    viewButton(listingId)?.focus({ preventScroll: true });
  };

  const [gone, setGone] = createSignal<ReadonlySet<string>>(new Set());
  const isGone = (listingId: string) => gone().has(listingId);
  const drawGone = (listingId: string) => setGone((ids) => new Set(ids).add(listingId));
  const foundGone = (listingId: string) => {
    noteVendorLeftCire(props.weddingId, listingId);
    drawGone(listingId);
  };
  const offersAdd = (listing: BrowseListing) =>
    props.canEdit && !props.enquiriesLink && (inWedding(listing) || !isGone(listing.id));

  const closeEnquiry = (listingId: string) => {
    setEnquireListing(null);
    focusIfLost(listingId);
  };

  const doAdd = async (listingId: string, chosenCategory: string) => {
    setAddingId(listingId);
    setAddError(null);
    try {
      await settleVendorDelete(props.weddingId, listingId);
      const res = await authFetch(
        apiUrl(weddingPath(props.weddingId, `/directory/${encodeURIComponent(listingId)}/add`)),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category: chosenCategory }),
        },
      );
      if (res.status === 201 || res.status === 409) {
        markInWedding(listingId);
        const created =
          res.status === 201
            ? await res
                .json()
                .then((body: { vendor?: VendorRow }) => body.vendor ?? null)
                .catch(() => null)
            : null;
        if (created) upsertCachedVendor(props.weddingId, created);
        else invalidateVendors(props.weddingId);
        readVendors(props.weddingId, authFetch);
        haptic("commit");
      } else {
        await ensureOk(res);
      }
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      if (listingNotFound(err)) foundGone(listingId);
      else setAddError("Couldn't add this vendor. Please try again.");
    } finally {
      setAddingId(null);
      setPickerListingId(null);
      setPickerCategory("");
      focusIfLost(listingId);
    }
  };

  const handleAddClick = (listing: BrowseListing) => {
    if (listing.categories.length === 1) {
      void doAdd(listing.id, listing.categories[0]!);
    } else {
      setPickerListingId(listing.id);
      setPickerCategory(listing.categories[0] ?? "");
    }
  };

  const handlePickerConfirm = (listingId: string) => {
    if (!pickerCategory()) return;
    void doAdd(listingId, pickerCategory());
  };

  const pictured = createMemo(() => {
    const first = listings().findIndex((item) => item.cover);
    return first === -1 ? Infinity : first - (first % PAGE_SIZE);
  });

  const openListing = (item: BrowseListing, opener: HTMLElement | null) => {
    modalOpener = opener;
    setModalListing(item);
  };

  const closeModal = () => {
    if (modalListing() === null) return;
    haptic("dismiss");
    setModalListing(null);
    setPickerListingId(null);
    setPickerCategory("");
    modalOpener?.focus();
    modalOpener = null;
  };

  return (
    <div class="flex flex-col gap-6">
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

        <Field label="Keyword" class="min-w-40 flex-1 max-[20rem]:min-w-[min(100%,10rem)]">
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

      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>

      <Show when={addError()}>
        <Notice tone="danger" alert>
          {addError()}
        </Notice>
      </Show>

      <Show when={loading() && listings().length === 0}>
        <PanelLoading says="Loading vendors…" />
      </Show>

      <Show when={!loading() && listings().length === 0 && !error()}>
        <p
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an `<output>` is inline and names a result of a form; this is a block line said once
          role="status"
          class="text-text-muted text-ui-sm italic"
        >
          No vendors match your filters.
        </p>
      </Show>

      <Show when={listings().length > 0}>
        <div class="@container/listings">
          <ul class="auto-grid-fill items-start [--auto-grid-min:19rem]">
            <For each={listings()}>
              {(item, index) => (
                <li class={LISTING_CLASS}>
                  <Show when={index() >= pictured()}>
                    <ListingCover
                      cover={item.cover ?? null}
                      name={item.name}
                      onOpen={() => openListing(item, viewButton(item.id))}
                    />
                  </Show>
                  <div class="flex min-w-0 flex-col gap-1 wrap-anywhere">
                    <span data-listing-name class="text-text text-ui-base font-medium">
                      {item.name}
                    </span>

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

                  <Show when={item.availability?.length ? item.availability : null}>
                    {(events) => <CardEvents events={events()} />}
                  </Show>

                  <Show when={isGone(item.id)}>
                    <Notice tone="info" size="inline" alert>
                      {VENDOR_GONE}
                    </Notice>
                  </Show>

                  <div class="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      variant="link"
                      type="button"
                      data-browse-key={item.id}
                      onClick={(e) => openListing(item, e.currentTarget)}
                    >
                      View
                    </Button>

                    <Show when={props.enquiriesLink}>
                      {(link) => (
                        <ListingEnquiry
                          name={item.name}
                          enquired={enquired(item)}
                          canEdit={props.canEdit === true && !isGone(item.id)}
                          size="sm"
                          enquiriesLink={link()}
                          onEnquire={() => setEnquireListing(item)}
                        />
                      )}
                    </Show>

                    <Show when={offersAdd(item)}>
                      <Show
                        when={!inWedding(item)}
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
                          when={pickerListingId() === item.id}
                          fallback={
                            <div class="flex items-center gap-2 max-[20rem]:flex-wrap">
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
                            <div class="flex gap-2 max-[20rem]:flex-wrap">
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
        </div>

        <Show when={listings().length < total()}>
          <div class="flex justify-center pt-2 max-[20rem]:flex-wrap">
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

      <Modal
        open={modalListing() !== null}
        onClose={closeModal}
        label={shownListing()?.name ?? "Vendor"}
        class={`mt-[5vh] max-h-[90vh] w-full gap-4 overflow-y-auto open:flex open:flex-col ${
          opened().frame
        }`}
      >
        <Show when={shownListing()}>
          {(ml) => (
            <>
              <div class="flex items-start justify-between gap-4 max-[20rem]:-mx-2 max-[20rem]:flex-wrap">
                <h2 class="text-text text-ui-md font-medium">{ml().name}</h2>
                <Button
                  variant="bare"
                  type="button"
                  aria-label="Close"
                  ref={(el: HTMLButtonElement) => {
                    closeListing = el;
                  }}
                  onClick={closeModal}
                  class="shrink-0"
                >
                  ✕
                </Button>
              </div>

              <div class="@container/listing max-[20rem]:-mx-2">
                <div class="flex flex-col gap-6 @2xl/listing:flex-row @2xl/listing:gap-8">
                  <Show when={ml().id} keyed>
                    {(id) => {
                      const read = createListingRead(
                        untrack(() => props.weddingId),
                        id,
                        authFetch,
                        () => {
                          foundGone(id);
                          if (modalListing()?.id === id) focusIfLost(id);
                        },
                      );
                      const photos = () =>
                        read.opened()?.photos ?? (ml().cover ? [ml().cover!] : []);
                      return (
                        <div class="flex min-w-0 flex-1 flex-col gap-4 wrap-anywhere">
                          <ListingPhotos
                            photos={photos()}
                            business={ml().name}
                            sizes={opened().photos}
                          />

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
                                    ? `from ${guideAmount(ml().priceMinMinor!)}`
                                    : ""}
                                  {ml().priceMinMinor != null && ml().priceMaxMinor != null
                                    ? " – "
                                    : ""}
                                  {ml().priceMaxMinor != null
                                    ? `to ${guideAmount(ml().priceMaxMinor!)}`
                                    : ""}
                                </span>
                              </Show>
                            </p>
                          </Show>

                          <Show when={ml().description}>
                            <p class="text-text text-ui-base">{ml().description}</p>
                          </Show>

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

                          <ListingContact read={read} gone={isGone(id)} />

                          <Show when={props.enquiriesLink}>
                            {(link) => (
                              <ListingEnquiry
                                name={ml().name}
                                enquired={enquired(ml())}
                                canEdit={props.canEdit === true && !isGone(ml().id)}
                                enquiriesLink={link()}
                                onEnquire={() => setEnquireListing(ml())}
                              />
                            )}
                          </Show>

                          <Show when={offersAdd(ml())}>
                            <Show
                              when={!inWedding(ml())}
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
                                      {(cat) => (
                                        <RadioGroupItem value={cat} label={categoryLabel(cat)} />
                                      )}
                                    </For>
                                  </RadioGroup>
                                  <div class="flex gap-2 max-[20rem]:flex-wrap">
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

                          <ListingPackages
                            packages={isGone(id) ? [] : (read.opened()?.packages ?? [])}
                          />
                        </div>
                      );
                    }}
                  </Show>

                  <Show when={shownDays() && shownListing()?.id} keyed>
                    {(id) => (
                      <div class="min-w-0 @2xl/listing:w-104 @2xl/listing:shrink-0">
                        <LoadingBoundary>
                          <ListingAvailability
                            weddingId={props.weddingId}
                            listingId={id}
                            name={ml().name}
                            events={ml().availability ?? []}
                          />
                        </LoadingBoundary>
                      </div>
                    )}
                  </Show>
                </div>
              </div>
            </>
          )}
        </Show>
      </Modal>

      <Show when={enquireListing()}>
        {(listing) => (
          <EnquireDialog
            open={true}
            weddingId={props.weddingId}
            directoryVendorId={listing().id}
            category={listing().categories[0] ?? "other"}
            vendorName={listing().name}
            listLocked={props.enquiriesLink !== undefined}
            onInWedding={markEnquired}
            onListingGone={drawGone}
            onClose={() => closeEnquiry(listing().id)}
          />
        )}
      </Show>
    </div>
  );
}
