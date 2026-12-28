import Button, { proseLinkClass } from "@cire/ui/button";
import Card from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import Loading from "@cire/ui/loading";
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
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";

import { friendlyError } from "../lib/api";
import { OSN_ACCOUNT_URL } from "../lib/osn";
import { categoryLabel, SERVICE_CATEGORIES } from "../lib/service-categories";
import { haptic } from "../lib/touch-feedback";
import {
  fetchListing,
  type Listing,
  needsAdmin,
  putListing,
  takeSeededListing,
} from "../lib/vendor-store";

const NOT_AN_ADMIN =
  "Your changes weren't saved. Only an admin of this organisation can edit the listing.";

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

function ListingDetails(props: { listing: Listing }) {
  return (
    <dl class="m-0 flex flex-col gap-4">
      <For each={detailsOf(props.listing)}>
        {(detail) => (
          <div class="flex flex-col gap-1">
            <Eyebrow as="dt" tone="muted">
              {detail.label}
            </Eyebrow>
            <dd class="font-body text-text text-ui-base leading-ui-normal m-0 wrap-anywhere whitespace-pre-line">
              {detail.value}
            </dd>
          </div>
        )}
      </For>
    </dl>
  );
}

function Required() {
  return (
    <>
      <span aria-hidden="true" class="text-gold-ink">
        {" *"}
      </span>
      <span class="sr-only"> (required)</span>
    </>
  );
}

interface ListingEditorProps {
  orgId: string;
  orgName: string;
  /** Its handle, for the link to the organisation in musubi. */
  orgHandle: string;
  /** A save went through: the listing exists now, whatever it was before. */
  onSaved?: () => void;
}

export default function ListingEditor(props: ListingEditorProps) {
  const { authFetch } = useAuth();

  const loaded = createMemo(
    async (): Promise<{ value: Awaited<ReturnType<typeof fetchListing>> } | { error: unknown }> => {
      const orgId = untrack(() => props.orgId);
      const seeded = takeSeededListing(orgId);
      if (seeded !== undefined) return { value: seeded };
      try {
        return { value: await fetchListing(authFetch, orgId) };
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

  const [name, setName] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [email, setEmail] = createSignal("");
  const [phone, setPhone] = createSignal("");
  const [website, setWebsite] = createSignal("");
  const [instagram, setInstagram] = createSignal("");
  const [locationText, setLocationText] = createSignal("");
  const [priceBand, setPriceBand] = createSignal("");
  const [priceMin, setPriceMin] = createSignal("");
  const [priceMax, setPriceMax] = createSignal("");
  const [checked, setChecked] = createSignal<Record<string, boolean>>({});

  const [seeded, setSeeded] = createSignal(false);
  const awaitingConfirmation = () => listing()?.awaitingConfirmation === true;
  const [saving, setSaving] = createSignal(false);
  const [saveError, setSaveError] = createSignal<string | null>(null);

  createEffect(
    () => (seeded() ? undefined : loaded()),
    (now) => {
      if (now === undefined) return;
      const data = "value" in now ? now.value.listing : null;
      if (data) {
        setName(data.name ?? "");
        setDescription(data.description ?? "");
        setEmail(data.email ?? "");
        setPhone(data.phone ?? "");
        setWebsite(data.website ?? "");
        setInstagram(data.instagram ?? "");
        setLocationText(data.locationText ?? "");
        setPriceBand(data.priceBand ?? "");
        setPriceMin(data.priceMinMinor != null ? String(data.priceMinMinor / 100) : "");
        setPriceMax(data.priceMaxMinor != null ? String(data.priceMaxMinor / 100) : "");
        const rec: Record<string, boolean> = {};
        for (const key of data.categories ?? []) rec[key] = true;
        setChecked(rec);
      }
      setSeeded(true);
    },
  );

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

    const minStr = priceMin().trim();
    const maxStr = priceMax().trim();

    const input = {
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

    setSaving(true);
    setSaveError(null);
    try {
      await putListing(authFetch, props.orgId, input);
      haptic("commit");
      toast.success("Listing saved");
      props.onSaved?.();
    } catch (err) {
      haptic("reject");
      setSaveError(needsAdmin(err) ? NOT_AN_ADMIN : friendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <div class="flex items-start justify-between gap-4 max-[20rem]:flex-wrap">
        <h2 class="font-display text-text text-ui-lg leading-ui-tight min-w-0 font-light max-[20rem]:basis-full max-[20rem]:wrap-anywhere">
          {props.orgName}
        </h2>
        <Show when={listing()}>
          {(l) =>
            l().awaitingConfirmation ? (
              <Chip tone="pending">awaiting confirmation</Chip>
            ) : (
              <Chip tone={l().listed === "live" ? "success" : "neutral"}>{l().listed}</Chip>
            )
          }
        </Show>
      </div>

      <Show when={listingLoading()}>
        <Loading label="Loading listing…" />
      </Show>

      <Show when={listingError()}>
        <Notice tone="danger" alert>
          Could not load your listing. Please refresh.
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

      <Show when={canEdit() && seeded() && !awaitingConfirmation()}>
        <form class="flex flex-col gap-5" novalidate onSubmit={handleSave}>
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
      </Show>
    </Card>
  );
}
