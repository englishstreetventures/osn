import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import { Chip } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { apiUrl, redirectToLogin, weddingPath } from "../lib/api";
import { invalidateDirectoryPage } from "../lib/directory-store";
import { FIELD_BAR_CLASS } from "../lib/form-field";
import { belowSmallestUnitError, formatMinor, parseMinor } from "../lib/money";
import { optionalLabel } from "../lib/optional-label";
import { categoryLabel, SERVICE_CATEGORIES, type ServiceCategory } from "../lib/service-categories";
import { refreshSettings, settingsAccessor } from "../lib/settings-store";
import { haptic } from "../lib/touch-feedback";
import {
  ensureVendorsLoaded,
  fetchVendors,
  invalidateVendors,
  peekCachedVendors,
  setCachedVendors,
  type VendorRow,
  vendorsAccessor,
} from "../lib/vendors-store";
import { needsSignIn } from "../lib/wedding-read";
import EnquireDialog from "./EnquireDialog";
const VENDOR_STATUSES = [
  { key: "researching", label: "Researching" },
  { key: "contacted", label: "Contacted" },
  { key: "quoted", label: "Quoted" },
  { key: "booked", label: "Booked" },
  { key: "declined", label: "Declined" },
] as const;

type VendorStatus = (typeof VENDOR_STATUSES)[number]["key"];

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
  const vendors = vendorsAccessor(props.weddingId);
  const settings = settingsAccessor(props.weddingId);
  const [error, setError] = createSignal<string | null>(null);

  const [newName, setNewName] = createSignal("");
  const [newCategory, setNewCategory] = createSignal<ServiceCategory>(SERVICE_CATEGORIES[0]!.key);
  const [newStatus, setNewStatus] = createSignal<VendorStatus>("researching");
  const [newContact, setNewContact] = createSignal("");
  const [newEmail, setNewEmail] = createSignal("");
  const [newPhone, setNewPhone] = createSignal("");
  const [newQuoted, setNewQuoted] = createSignal("");
  const [quotedIn, setQuotedIn] = createSignal<string | null>(null);
  const [adding, setAdding] = createSignal(false);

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

  const grouped = createMemo(() => {
    const rows = vendors() ?? [];
    return VENDOR_STATUSES.map((s) => ({
      status: s,
      vendors: rows.filter((v) => v.status === s.key).toSorted((a, b) => a.sortOrder - b.sortOrder),
    })).filter((g) => g.vendors.length > 0);
  });

  const typeQuote = (text: string) => {
    if (newQuoted() === "") setQuotedIn(props.currency);
    setNewQuoted(text);
  };

  const refuse = (message: string) => {
    haptic("reject");
    setError(message);
  };

  const quoteToSend = async (typed: string): Promise<number | null | "refused"> => {
    if (typed === "") return null;
    const typedIn = quotedIn();
    let checked: boolean;
    try {
      checked = await refreshSettings(props.weddingId, authFetch);
    } catch (err) {
      if (needsSignIn(err)) {
        redirectToLogin();
        return "refused";
      }
      checked = false;
    }
    const currency = checked ? settings()?.currency : undefined;
    if (!currency) {
      refuse("Couldn't check your wedding's currency. Try again.");
      return "refused";
    }
    if (currency !== typedIn) {
      setQuotedIn(currency);
      refuse(`Your wedding's currency is now ${currency}. Check the quote, then add the vendor.`);
      return "refused";
    }
    const minor = parseMinor(typed, currency);
    if (minor === null) {
      refuse(belowSmallestUnitError(typed, currency) ?? "Quote must be a positive amount.");
      return "refused";
    }
    return minor;
  };

  const addVendor = async (e: Event) => {
    e.preventDefault();
    const name = newName().trim();
    if (!name || adding()) return;
    const sent = { name: newName(), contact: newContact(), email: newEmail(), quote: newQuoted() };
    const details = {
      name,
      category: newCategory(),
      status: newStatus(),
      contactName: newContact().trim() || null,
      email: newEmail().trim() || null,
      phone: newPhone().trim() || null,
      notes: null,
    };
    setError(null);
    setAdding(true);
    const quotedMinor = await quoteToSend(sent.quote.trim());
    setAdding(false);
    if (quotedMinor === "refused") return;
    const body = { ...details, quotedMinor };
    const unlessRetyped = (was: string) => (now: string) => (now === was ? "" : now);
    setNewName(unlessRetyped(sent.name));
    setNewContact(unlessRetyped(sent.contact));
    setNewEmail(unlessRetyped(sent.email));
    setNewPhone("");
    setNewQuoted(unlessRetyped(sent.quote));
    try {
      const res = await authFetch(vendorsUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`create ${res.status}`);
      const { vendor } = (await res.json()) as { vendor: VendorRow };
      patchVendors((vs) => [...vs, vendor]);
      haptic("commit");
    } catch {
      haptic("reject");
      setError("Couldn't add that vendor.");
      void reload();
    }
  };

  const patchStatus = async (v: VendorRow, status: VendorStatus) => {
    patchVendors((vs) => vs.map((x) => (x.id === v.id ? { ...x, status } : x)));
    haptic("commit");
    try {
      const res = await authFetch(
        apiUrl(weddingPath(props.weddingId, `/vendors/${encodeURIComponent(v.id)}`)),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`patch ${res.status}`);
      const { vendor: updated } = (await res.json()) as { vendor: VendorRow };
      patchVendors((vs) => vs.map((x) => (x.id === updated.id ? updated : x)));
    } catch {
      haptic("reject");
      setError("Couldn't update that vendor.");
      void reload();
    }
  };

  const deleteVendor = async (v: VendorRow) => {
    patchVendors((vs) => vs.filter((x) => x.id !== v.id));
    haptic("commit");
    try {
      const res = await authFetch(
        apiUrl(weddingPath(props.weddingId, `/vendors/${encodeURIComponent(v.id)}`)),
        {
          method: "DELETE",
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`delete ${res.status}`);
      invalidateDirectoryPage(props.weddingId);
    } catch {
      haptic("reject");
      setError("Couldn't delete that vendor.");
      void reload();
    }
  };

  const openListing = (v: VendorRow) => {
    setListingId(v.id);
    setListEmail(v.email ?? "");
    setListCategories([v.category]);
    setInvite(null);
  };

  const closeListing = () => {
    setListingId(null);
    setListEmail("");
    setListCategories([]);
    setInvite(null);
    setListingLoading(false);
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
      const data = (await res.json()) as { invited: boolean };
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
        <form onSubmit={addVendor} class={FIELD_BAR_CLASS}>
          <Field label="Vendor name" class="min-w-48 flex-1">
            {(field) => (
              <Input
                size="form"
                {...field}
                value={newName()}
                onInput={(e) => setNewName(e.currentTarget.value)}
                placeholder="Florist, photographer…"
              />
            )}
          </Field>
          <Field label="Category">
            {(field) => (
              <Select
                size="form"
                {...field}
                value={newCategory()}
                onChange={(e) => setNewCategory(e.currentTarget.value as ServiceCategory)}
              >
                <For each={SERVICE_CATEGORIES}>
                  {(c) => <option value={c.key}>{c.label}</option>}
                </For>
              </Select>
            )}
          </Field>
          <Field label="Status">
            {(field) => (
              <Select
                size="form"
                {...field}
                value={newStatus()}
                onChange={(e) => setNewStatus(e.currentTarget.value as VendorStatus)}
              >
                <For each={VENDOR_STATUSES}>{(s) => <option value={s.key}>{s.label}</option>}</For>
              </Select>
            )}
          </Field>
          <Field label="Contact" class="w-36">
            {(field) => (
              <Input
                size="form"
                {...field}
                value={newContact()}
                onInput={(e) => setNewContact(e.currentTarget.value)}
                placeholder="Jane Smith"
              />
            )}
          </Field>
          <Field label="Email" class="w-44">
            {(field) => (
              <Input
                size="form"
                {...field}
                type="email"
                value={newEmail()}
                onInput={(e) => setNewEmail(e.currentTarget.value)}
                placeholder="vendor@example.com"
              />
            )}
          </Field>
          <Field
            label={optionalLabel(props.currency ? `Quote (${props.currency})` : "Quote")}
            class="w-40"
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                type="number"
                min="0"
                step="any"
                value={newQuoted()}
                onInput={(e) => typeQuote(e.currentTarget.value)}
                disabled={props.currency === null}
              />
            )}
          </Field>
          <Button
            type="submit"
            variant="primary"
            size="form"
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
        <For each={grouped()}>
          {(group) => (
            <section class="flex flex-col gap-2">
              <Eyebrow as="h3" tone="muted">
                {group.status.label}
              </Eyebrow>
              <ul class="flex flex-col gap-1">
                <For each={group.vendors}>
                  {(v) => (
                    <li class="border-border bg-surface/10 flex flex-col gap-2 rounded-sm border px-3 py-2">
                      <div class="flex flex-wrap items-center gap-3">
                        <span class="text-text text-ui-base min-w-40 flex-1 font-medium wrap-anywhere">
                          {v.name}
                        </span>
                        <Chip treatment="tag">{categoryLabel(v.category)}</Chip>
                        <Show when={v.contactName ?? v.email ?? v.phone}>
                          <span class="text-text-muted text-ui-sm wrap-anywhere">
                            {v.contactName}
                            {v.contactName && (v.email || v.phone) ? " · " : ""}
                            {v.email}
                            {v.email && v.phone ? " · " : ""}
                            {v.phone}
                          </span>
                        </Show>
                        <Show when={v.quotedMinor != null && props.currency !== null}>
                          <span class="text-text text-ui-sm">
                            {formatMinor(v.quotedMinor!, props.currency!)}
                          </span>
                        </Show>

                        <Show when={props.canEdit}>
                          <div class="flex flex-wrap items-center gap-2">
                            <Select
                              size="form-compact"
                              class="w-auto"
                              aria-label={`Status for ${v.name}`}
                              value={v.status}
                              onChange={(e) =>
                                patchStatus(v, e.currentTarget.value as VendorStatus)
                              }
                            >
                              <For each={VENDOR_STATUSES}>
                                {(s) => <option value={s.key}>{s.label}</option>}
                              </For>
                            </Select>
                            <Button
                              variant="link"
                              type="button"
                              aria-label={`List ${v.name} in directory`}
                              onClick={() => openListing(v)}
                            >
                              List in directory
                            </Button>
                            <Show when={v.directoryVendorId}>
                              <Button
                                variant="link"
                                type="button"
                                aria-label={`Enquire with ${v.name}`}
                                onClick={() => setEnquireVendor(v)}
                              >
                                Enquire
                              </Button>
                            </Show>
                            <Button
                              variant="bareDanger"
                              type="button"
                              aria-label={`Delete ${v.name}`}
                              onClick={() => deleteVendor(v)}
                            >
                              ✕
                            </Button>
                          </div>
                        </Show>
                      </div>

                      <Show when={listingId() === v.id}>
                        <div class="border-border/60 ml-2 flex flex-col gap-3 border-l pl-3">
                          <Show
                            when={invite()}
                            fallback={
                              <form
                                onSubmit={(e) => submitListing(e, v)}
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
                                    Listed, but the claim invite to {invite()?.email} did not send.
                                  </Notice>
                                }
                              >
                                <output class="text-text text-ui-sm block">
                                  Listed! We emailed {v.name} a link to claim it at{" "}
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
                      </Show>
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
