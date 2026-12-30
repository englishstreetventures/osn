import { priceWords } from "@cire/places";
import Button, { proseLinkClass } from "@cire/ui/button";
import Card from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import PhotoBox from "@cire/ui/photo-box";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Chip } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import {
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  type ParentProps,
  Show,
  untrack,
} from "solid-js";

import { friendlyError } from "../lib/api";
import { createFirstSave } from "../lib/first-save";
import { createListingPhotos, type ListingEnd, type ListingPhotos } from "../lib/listing-photos";
import { OSN_ACCOUNT_URL } from "../lib/osn";
import { categoryLabel, SERVICE_CATEGORIES } from "../lib/service-categories";
import { haptic } from "../lib/touch-feedback";
import {
  AnswerLostError,
  claimIsWaiting,
  fetchListing,
  type Listing,
  type ListingInput,
  mayBeStored,
  needsAdmin,
  type OrgListing,
  photoUrl,
  putListing,
  refusedAs,
  takeSeededListing,
} from "../lib/vendor-store";
import DeleteListing from "./DeleteListing";
import HollowWait from "./HollowWait";
import ListingPackages, { createPackageDrafts } from "./ListingPackages";
import ListingPhotosEditor from "./ListingPhotos";
import { PANE_HEADING, SAMPLE_ORG } from "./PaneParts";
import Required from "./Required";

const NOT_AN_ADMIN =
  "Your changes weren't saved. Only an admin of this organisation can edit the listing.";

const CLAIM_WAITS = "You can't change this listing until we confirm your claim on it.";
const CLAIM_WAITS_TO_DELETE = "You can't delete this listing until we confirm your claim on it.";
const LISTING_GONE =
  "Someone at your organisation deleted this listing, so nothing was saved. Save again to make a new one.";
const LISTING_EXISTS =
  "Someone at your organisation has already made this listing. Reload the page to see it before you save.";
const DELETED_FIRST =
  "Someone at your organisation had already deleted this listing. Reload the page to see whether there is a new one.";

const SAVE_UNSURE = "We can't tell whether your listing was saved. Reload the page to see.";
const DELETE_UNSURE = "We can't tell whether your listing was deleted. Reload the page to see.";

function saveProblem(err: unknown): string {
  if (err instanceof AnswerLostError) return SAVE_UNSURE;
  if (needsAdmin(err)) return NOT_AN_ADMIN;
  if (claimIsWaiting(err)) return CLAIM_WAITS;
  if (refusedAs(err, "listing_gone")) return LISTING_GONE;
  if (refusedAs(err, "listing_exists")) return LISTING_EXISTS;
  return friendlyError(err);
}

const PRICE_BANDS = [
  { value: "", label: "None" },
  { value: "$", label: "$" },
  { value: "$$", label: "$$" },
  { value: "$$$", label: "$$$" },
  { value: "$$$$", label: "$$$$" },
] as const;

function EditedByAdmin(props: { handle: string }) {
  return (
    <Notice tone="info">
      <a
        class={proseLinkClass()}
        href={`${OSN_ACCOUNT_URL}/organisations/${encodeURIComponent(props.handle)}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        An admin of this organisation
        <span aria-hidden="true">{" ↗"}</span>
        <span class="sr-only"> (opens in a new tab)</span>
      </a>{" "}
      edits the listing. You can still answer enquiries.
    </Notice>
  );
}

const inMajorUnits = (minor: number | null) => (minor === null ? null : (minor / 100).toFixed(2));

function detailsOf(listing: Listing): { label: string; value: string }[] {
  const details: [string, string | null][] = [
    ["Name", listing.name],
    ["Categories", listing.categories.map(categoryLabel).join(", ")],
    ["Description", listing.description],
    ["Email", listing.email],
    ["Phone", listing.phone],
    ["Website", listing.website],
    ["Instagram", listing.instagram],
    ["Location", listing.locationText],
    ["Price band", listing.priceBand],
    ["Price min ($)", inMajorUnits(listing.priceMinMinor)],
    ["Price max ($)", inMajorUnits(listing.priceMaxMinor)],
  ];
  return details.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}

function Detail(props: ParentProps<{ label: string }>) {
  return (
    <div class="flex flex-col gap-1">
      <Eyebrow as="dt" tone="muted">
        {props.label}
      </Eyebrow>
      <dd class="font-body text-text text-ui-base leading-ui-normal m-0 wrap-anywhere whitespace-pre-line">
        {props.children}
      </dd>
    </div>
  );
}

function ListingDetails(props: { listing: Listing }) {
  return (
    <dl class="m-0 flex flex-col gap-4">
      <For each={detailsOf(props.listing)}>
        {(detail) => <Detail label={detail.label}>{detail.value}</Detail>}
      </For>
      <Show when={props.listing.packages?.length}>
        <Detail label="Packages">
          <ul class="m-0 flex list-none flex-col gap-3 p-0">
            <For each={props.listing.packages}>
              {(one) => (
                <li class="flex flex-col">
                  <span>{one.name}</span>
                  <Show when={one.price}>{(price) => <span>{priceWords(price())}</span>}</Show>
                  <Show when={one.description}>
                    <span class="text-text-muted text-ui-sm">{one.description}</span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Detail>
      </Show>
      <Show when={props.listing.photos?.length}>
        <Detail label="Photos">
          <ul class="auto-grid m-0 list-none p-0 pt-1 [--auto-grid-gap:0.75rem] [--auto-grid-min:9rem]">
            <For each={props.listing.photos}>
              {(photo) => (
                <li>
                  <PhotoBox
                    src={photoUrl(photo.id)}
                    altText={photo.altText}
                    business={props.listing.name}
                  />
                </li>
              )}
            </For>
          </ul>
        </Detail>
      </Show>
    </dl>
  );
}

type ListingValues = Partial<Omit<Listing, "name" | "categories">> &
  Pick<Listing, "name" | "categories">;

type TypedListing = Omit<ListingInput, "listingId">;

interface Outgoing {
  answer: Promise<Listing>;
  landed: (saved: Listing) => boolean;
  refused: (err: unknown) => string | null;
}

function ListingForm(props: {
  listing: ListingValues | null;
  listingId: string | null;
  send: (typed: TypedListing) => Outgoing;
}) {
  const from = untrack(() => props.listing);
  const major = (minor: number | null | undefined) => (minor == null ? "" : String(minor / 100));

  const [name, setName] = createSignal(from?.name ?? "");
  const [description, setDescription] = createSignal(from?.description ?? "");
  const [email, setEmail] = createSignal(from?.email ?? "");
  const [phone, setPhone] = createSignal(from?.phone ?? "");
  const [website, setWebsite] = createSignal(from?.website ?? "");
  const [instagram, setInstagram] = createSignal(from?.instagram ?? "");
  const [locationText, setLocationText] = createSignal(from?.locationText ?? "");
  const [priceBand, setPriceBand] = createSignal(from?.priceBand ?? "");
  const [priceMin, setPriceMin] = createSignal(major(from?.priceMinMinor));
  const [priceMax, setPriceMax] = createSignal(major(from?.priceMaxMinor));
  const [checked, setChecked] = createSignal<Record<string, boolean>>(
    Object.fromEntries((from?.categories ?? []).map((key) => [key, true])),
  );

  const packages = createPackageDrafts(from?.packages);
  const offersPackages = from === null || from.packages !== undefined;
  let packagesOf = from?.id ?? null;

  let form: HTMLFormElement | undefined;
  const [saving, setSaving] = createSignal(false);
  const [saveError, setSaveError] = createSignal<string | null>(null);

  const toggleCategory = (key: string, isChecked: boolean) => {
    setChecked((prev) => ({ ...prev, [key]: isChecked }));
  };

  const checkedCategories = createMemo(() =>
    Object.entries(checked())
      .filter(([, v]) => v)
      .map(([k]) => k),
  );

  const saveDisabled = createMemo(
    () => saving() || name().trim() === "" || checkedCategories().length === 0,
  );

  const handleSave = async (e: Event) => {
    e.preventDefault();
    if (saveDisabled()) return;

    if (props.listingId !== packagesOf) {
      packagesOf = props.listingId;
      if (packagesOf === null) packages.startAnew();
      else packages.forget();
    }
    const held = offersPackages ? packages.read() : undefined;
    if (held === null) {
      haptic("reject");
      flush();
      form?.querySelector<HTMLElement>("[data-package] [aria-invalid]")?.focus();
      return;
    }

    const minStr = priceMin().trim();
    const maxStr = priceMax().trim();

    const input: TypedListing = {
      name: name().trim(),
      categories: checkedCategories(),
      description: description().trim() || null,
      email: email().trim() || null,
      phone: phone().trim() || null,
      website: website().trim() || null,
      instagram: instagram().trim() || null,
      locationText: locationText().trim() || null,
      priceBand: priceBand() || null,
      priceMinMinor: minStr !== "" ? Math.round(Number(minStr) * 100) : null,
      priceMaxMinor: maxStr !== "" ? Math.round(Number(maxStr) * 100) : null,
    };
    if (held !== undefined && packages.changed(held)) input.packages = held;

    setSaving(true);
    setSaveError(null);
    const outgoing = props.send(input);
    try {
      const saved = await outgoing.answer;
      if (!outgoing.landed(saved)) return;
      packagesOf = saved.id;
      packages.take(saved.packages, held);
      haptic("commit");
      toast.success("Listing saved");
    } catch (err) {
      if (mayBeStored(err)) packages.forget();
      const words = outgoing.refused(err);
      if (words !== null) haptic("reject");
      setSaveError(words);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form ref={form} class="flex flex-col gap-5" novalidate onSubmit={handleSave}>
      <Field
        label={
          <>
            Name
            <Required />
          </>
        }
      >
        {(field) => (
          <Input
            size="form"
            {...field}
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
            required
            aria-required="true"
            maxlength={200}
            autocomplete="off"
          />
        )}
      </Field>

      <Fieldset
        legend={
          <>
            Categories
            <Required />
            <span class="sr-only"> — select at least one</span>
          </>
        }
      >
        <div class="auto-grid [--auto-grid-gap:0.5rem] [--auto-grid-min:11rem]">
          <For each={SERVICE_CATEGORIES}>
            {(cat) => (
              <Checkbox
                box="native"
                checked={checked()[cat.key] ?? false}
                onChange={(next) => toggleCategory(cat.key, next)}
                label={categoryLabel(cat.key)}
              />
            )}
          </For>
        </div>
      </Fieldset>

      <Field label="Description" hint="Shown to couples browsing the directory.">
        {(field) => (
          <Textarea
            {...field}
            value={description()}
            onInput={(e) => setDescription(e.currentTarget.value)}
            rows={3}
            maxlength={2000}
            resize="none"
          />
        )}
      </Field>

      <div class="auto-grid [--auto-grid-min:16rem]">
        <Field label="Email">
          {(field) => (
            <Input
              size="form"
              {...field}
              type="email"
              value={email()}
              onInput={(e) => setEmail(e.currentTarget.value)}
              autocomplete="off"
            />
          )}
        </Field>

        <Field label="Phone">
          {(field) => (
            <Input
              size="form"
              {...field}
              type="tel"
              value={phone()}
              onInput={(e) => setPhone(e.currentTarget.value)}
              autocomplete="off"
            />
          )}
        </Field>

        <Field label="Website">
          {(field) => (
            <Input
              size="form"
              {...field}
              type="url"
              value={website()}
              onInput={(e) => setWebsite(e.currentTarget.value)}
              autocomplete="off"
            />
          )}
        </Field>

        <Field label="Instagram">
          {(field) => (
            <Input
              size="form"
              {...field}
              value={instagram()}
              onInput={(e) => setInstagram(e.currentTarget.value)}
              placeholder="@handle"
              autocomplete="off"
            />
          )}
        </Field>
      </div>

      <Field label="Location">
        {(field) => (
          <Input
            size="form"
            {...field}
            value={locationText()}
            onInput={(e) => setLocationText(e.currentTarget.value)}
            placeholder="e.g. Sydney, NSW"
            autocomplete="off"
          />
        )}
      </Field>

      <div class="auto-grid [--auto-grid-min:11rem]">
        <Field label="Price band">
          {(field) => (
            <Select
              size="form"
              {...field}
              value={priceBand()}
              onChange={(e) => setPriceBand(e.currentTarget.value)}
            >
              <For each={PRICE_BANDS}>
                {(band) => <option value={band.value}>{band.label}</option>}
              </For>
            </Select>
          )}
        </Field>

        <Field label="Price min ($)">
          {(field) => (
            <Input
              size="form"
              {...field}
              type="number"
              min="0"
              step="0.01"
              value={priceMin()}
              onInput={(e) => setPriceMin(e.currentTarget.value)}
              placeholder="0.00"
            />
          )}
        </Field>

        <Field label="Price max ($)">
          {(field) => (
            <Input
              size="form"
              {...field}
              type="number"
              min="0"
              step="0.01"
              value={priceMax()}
              onInput={(e) => setPriceMax(e.currentTarget.value)}
              placeholder="0.00"
            />
          )}
        </Field>
      </div>

      <Show when={offersPackages}>
        <ListingPackages drafts={packages} />
      </Show>

      <Show when={saveError()}>
        {(message) => (
          <Notice tone="danger" alert>
            {message()}
          </Notice>
        )}
      </Show>

      <Button type="submit" variant="primary" disabled={saveDisabled()} class="self-start">
        {saving() ? "Saving…" : "Save listing"}
      </Button>
    </form>
  );
}

const SAMPLE_LISTING: ListingValues = {
  name: SAMPLE_ORG.name,
  categories: ["sample"],
  packages: [],
};

const unsent = (): Outgoing => ({
  answer: new Promise(() => {}),
  landed: () => false,
  refused: () => null,
});

/**
 * The listing's form on its way, drawn hollow. Its one category is none of the
 * form's own, so Save is at full strength and no box is ticked.
 */
export function ListingFormOutline() {
  return <ListingForm listing={SAMPLE_LISTING} listingId={null} send={unsent} />;
}

interface ListingEditorProps {
  orgId: string;
  orgName: string;
  /** Its handle, for the link to the organisation in musubi. */
  orgHandle: string;
  /** A save went through: the listing exists now, whatever it was before. */
  onSaved?: () => void;
  /** The listing is gone, deleted here or by a colleague. */
  onGone?: () => void;
  /**
   * The photos of each organisation opened this visit, by its id. Kept above
   * the view, so files on their way still land, and what was refused is still
   * said, once the vendor comes back.
   */
  photosKept?: Map<string, ListingPhotos>;
}

type Loaded = { value: OrgListing } | { error: unknown };

export default function ListingEditor(props: ListingEditorProps) {
  const { authFetch } = useAuth();
  const orgId = untrack(() => props.orgId);
  const photosKept = untrack(() => props.photosKept) ?? new Map<string, ListingPhotos>();

  const [photosProblem, setPhotosProblem] = createSignal<string | null>(null);

  async function readListing(): Promise<OrgListing> {
    const kept = photosKept.get(orgId);
    const mark = kept?.mark();
    const value = await fetchListing(authFetch, orgId);
    if (kept === undefined || mark === undefined) return value;
    if (value.listing?.id !== kept.listingId) kept.foundGone();
    else if (!kept.hasEnded()) kept.take(value.listing.photos ?? [], mark);
    const unsaid = kept.takeUnsaid();
    if (unsaid !== null) setPhotosProblem(unsaid);
    const isOld = kept.hasEnded() && value.listing?.id === kept.listingId;
    return isOld ? { ...value, listing: null } : value;
  }

  const [loaded, setLoaded] = createSignal<Loaded | undefined>(
    async () => {
      const seeded = takeSeededListing(orgId);
      if (seeded !== undefined) return { value: seeded };
      try {
        return { value: await readListing() };
      } catch (error) {
        return { error };
      }
    },
    { loadingValue: undefined },
  );
  const read = () => {
    const now = loaded();
    return now && "value" in now ? now.value : undefined;
  };
  const listing = () => read()?.listing;
  const canEdit = () => read()?.canEdit === true;
  const listingLoading = () => loaded() === undefined;
  const listingError = () => {
    const now = loaded();
    return now !== undefined && "error" in now;
  };

  const awaitingConfirmation = () => listing()?.awaitingConfirmation === true;
  const chipTone = () => {
    if (awaitingConfirmation()) return "pending";
    return listing()?.listed === "live" ? "success" : "neutral";
  };
  const edits = () => canEdit() && !awaitingConfirmation();

  const [sheet, setSheet] = createSignal<object>({});
  let heading: HTMLHeadingElement | undefined;

  let here = true;
  onCleanup(() => {
    here = false;
    photosKept.get(orgId)?.tell(null);
  });

  const holdNone = () => {
    setLoaded({ value: { listing: null, canEdit: true } });
    props.onGone?.();
  };
  const refocus = (held: Element | null) => {
    if (held !== null && !held.isConnected) heading?.focus({ preventScroll: true });
  };
  const ended = (how: ListingEnd) => {
    const held = document.activeElement;
    const isOurs = how === "deleted";
    if (isOurs) setSheet({});
    setPhotosProblem({ deleted: null, deletedFirst: DELETED_FIRST, gone: LISTING_GONE }[how]);
    holdNone();
    flush();
    if (isOurs) heading?.focus();
    else refocus(held);
  };
  const claimWaits = async () => {
    const value = await readListing().catch(() => null);
    if (value === null || !here) return;
    const held = document.activeElement;
    setLoaded({ value });
    flush();
    refocus(held);
  };

  const savedId = createMemo(() =>
    edits() && listing()?.photos !== undefined ? listing()!.id : null,
  );
  const photos = createMemo(() => {
    const listingId = savedId();
    if (listingId === null) return null;
    const kept = photosKept.get(orgId);
    const store =
      kept?.listingId === listingId
        ? kept
        : createListingPhotos({
            authFetch,
            orgId,
            listingId,
            photos: untrack(() => listing()?.photos ?? []),
            news: untrack(photosProblem),
            before: kept,
          });
    photosKept.set(orgId, store);
    store.tell({ ended, claimWaits });
    return store;
  });

  const saveFirst = createFirstSave(authFetch, orgId);
  const send = (typed: TypedListing): Outgoing => {
    const listingId = listing()?.id ?? null;
    const store = photos();
    const mark = store?.mark();
    setPhotosProblem(null);
    return {
      answer:
        listingId === null
          ? saveFirst(typed)
          : putListing(authFetch, orgId, { ...typed, listingId }),
      landed: (saved) => {
        if ((listing()?.id ?? null) !== listingId) return false;
        setLoaded({ value: { listing: saved, canEdit: true } });
        if (saved.photos && mark !== undefined) store?.take(saved.photos, mark);
        if (here) props.onSaved?.();
        return true;
      },
      refused: (err) => {
        if (claimIsWaiting(err)) void claimWaits();
        if (listingId === null || !refusedAs(err, "listing_gone")) return saveProblem(err);
        store?.foundGone();
        if (store?.deletedHere()) return null;
        if (store === null && here) holdNone();
        setPhotosProblem(null);
        return saveProblem(err);
      },
    };
  };

  const remove = async (store: ListingPhotos): Promise<string | null> => {
    try {
      const isOurs = await store.deleteListing();
      haptic(isOurs ? "commit" : "reject");
      if (isOurs) toast.success("Listing deleted");
      return null;
    } catch (err) {
      haptic("reject");
      if (err instanceof AnswerLostError) return DELETE_UNSURE;
      if (needsAdmin(err)) return "Only an admin of this organisation can delete the listing.";
      if (claimIsWaiting(err)) {
        void claimWaits();
        return CLAIM_WAITS_TO_DELETE;
      }
      return "We couldn't delete your listing. Please try again.";
    }
  };

  return (
    <>
      <Card>
        <div class="flex items-start justify-between gap-4 max-[20rem]:flex-wrap">
          <h2
            ref={heading}
            tabindex="-1"
            class={`${PANE_HEADING} rounded-sm max-[20rem]:basis-full max-[20rem]:wrap-anywhere`}
          >
            {props.orgName}
          </h2>
          <Show when={listing()}>
            <Chip tone={chipTone()}>
              {awaitingConfirmation() ? "awaiting confirmation" : listing()?.listed}
            </Chip>
          </Show>
        </div>

        <Show when={listingLoading()}>
          <HollowWait says="Loading listing…">
            <ListingFormOutline />
          </HollowWait>
        </Show>

        <Show when={listingError()}>
          <Notice tone="danger" alert>
            Could not load your listing. Reload the page.
          </Notice>
        </Show>

        <Show when={awaitingConfirmation()}>
          <Notice tone="info">
            <span class="wrap-anywhere">
              Awaiting confirmation. We check every claim by hand before {props.orgName} takes over
              this listing. Until then it isn't live, and couples' enquiries wait here for you.
            </span>
          </Notice>
        </Show>

        <Show when={read() && !canEdit() && !awaitingConfirmation()}>
          <EditedByAdmin handle={props.orgHandle} />
          <Show when={listing()} fallback={<EmptyState title="There is no listing yet" />}>
            {(l) => <ListingDetails listing={l()} />}
          </Show>
        </Show>

        <Show when={edits() && sheet()} keyed>
          <ListingForm
            listing={untrack(listing) ?? null}
            listingId={listing()?.id ?? null}
            send={send}
          />
        </Show>
      </Card>

      <Show
        when={photos()}
        keyed
        fallback={
          <Show when={edits() && !listing()}>
            <Card>
              <Eyebrow as="h3" tone="muted">
                Photos
              </Eyebrow>
              <Show when={photosProblem()}>
                {(words) => (
                  <Notice tone="danger" size="sm" alert>
                    {words()}
                  </Notice>
                )}
              </Show>
              <p class="text-text-muted text-ui-base leading-ui-normal m-0">
                Save your listing first, then add photos.
              </p>
            </Card>
          </Show>
        }
      >
        {(store) => (
          <ListingPhotosEditor photos={store} business={listing()?.name ?? props.orgName} />
        )}
      </Show>

      <Show when={photos()} keyed>
        {(store) => <DeleteListing onDelete={() => remove(store)} />}
      </Show>
    </>
  );
}
