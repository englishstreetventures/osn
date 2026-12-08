import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, onCleanup, onSettled, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import type { InAppLink } from "../lib/link-click";
import { invalidateRegistry, peekCachedRegistry } from "../lib/registry-store";
import {
  ensureSettingsLoaded,
  invalidateSettings,
  setFreshSettings,
  settingsAccessor,
  type WeddingSettings,
} from "../lib/settings-store";
import { invalidateTasks } from "../lib/tasks-store";
import { TIER_LABEL } from "../lib/tiers";
import type { PaidTier, Tier } from "../lib/tiers";
import { browserTimeZone, describeTimeZone } from "../lib/timezones";
import { haptic } from "../lib/touch-feedback";
import DatePicker from "./DatePicker";
import DeleteWeddingDialog from "./DeleteWeddingDialog";
import LockedModuleDownloads from "./LockedModuleDownloads";
import SectionIntro from "./SectionIntro";
import UnlockCodeDialog from "./UnlockCodeDialog";

const PANEL_CLASS = `${cardClass({ padding: "lg" })} gap-6`;

/** The wedding profile as the settings API reads/writes it. Location is
 *  deliberately absent — an event's place is its venue name and free-text
 *  `address`, shown on the invite; the wedding holds one MAIN currency +
 *  budget. */
type WeddingProfile = WeddingSettings;

// `browserTimeZone` + `describeTimeZone` used to live here. They moved to
// `lib/timezones.ts` unchanged when the events drawer needed the same two
// answers ("which zone is this organiser in?" and "what do I call it?") — two
// copies of a cached-`Intl.DateTimeFormat` helper is exactly the kind of thing
// that drifts quietly.

/** Kept for the two blocks that are NOT a control: the read-only invite link,
 *  and the standing notes beside a DatePicker (which draws its own label). Every
 *  real input on this panel goes through `Field`. */
const labelClass = "font-body text-text-muted text-ui-xs tracking-ui-wider uppercase";
const hintClass = "font-body text-text-muted text-ui-sm leading-ui-snug";

/** The RSVP-by half of the settings PUT body — on its own it is the whole patch
 *  an editor co-host may send. */
interface RsvpDeadlinePatch {
  rsvpDeadline: string | null;
  rsvpDeadlineTimezone: string | null;
}

/** The owner's patch: the profile fields plus the deadline half. Mirrors the
 *  writable subset of {@link WeddingProfile} — `id` and `slug` are not
 *  settable here. */
interface WeddingSettingsPatch extends RsvpDeadlinePatch {
  displayName: string;
  weddingDate: string | null;
  guestCountEstimate: number | null;
  currency: string;
}

interface SettingsPanelProps {
  weddingId: string;
  /** Owner of this wedding? The profile fields are owner-only — co-hosts see
   *  them read-only. */
  canManage: boolean;
  /** Editor co-host (or owner)? The RSVP-by date is the one field here an
   *  editor may change — chasing replies is exactly their job — so it stays
   *  live while the rest of the form is read-only. Viewers get nothing. */
  canEditRsvpDeadline?: boolean;
  /** The wedding's plan tier. An owner is offered the rows held in the modules
   *  it locks, as downloads. */
  tier: Tier;
  /** Reports a saved name/slug up so the header + wedding list stay current
   *  without a refetch. */
  onWeddingUpdated?: (patch: { displayName: string; slug: string }) => void;
  /** An owner deleted the wedding; it can be restored until `restoreUntil`
   *  (ISO). Without it the danger zone is not offered. */
  onWeddingDeleted?: (restoreUntil: string) => void;
  /** An owner redeemed an unlock code and the wedding is on `tier` now. */
  onTierRaised?: (tier: PaidTier) => void;
  /** Settings → Export, where the delete dialog sends an owner for a copy
   *  first. */
  exportPage: InAppLink;
}

/**
 * The wedding profile: name, guest-site link, date, guest count, and money.
 * Money is wedding-scoped on purpose — one MAIN currency the couple thinks in,
 * even when events span countries (per-event locations live on the Events
 * tab). These facts drive the planning modules (checklist lead times, pricing
 * estimates) — none of them change the guest invite except the name and the
 * link slug.
 */
export default function SettingsPanel(props: SettingsPanelProps) {
  const { authFetch } = useAuth();

  const [loading, setLoading] = createSignal(true);
  const [loadError, setLoadError] = createSignal<string | null>(null);

  // Form state, seeded from the loaded profile. Numbers are kept as input
  // strings so a half-typed value never round-trips through parseFloat.
  const [displayName, setDisplayName] = createSignal("");
  // Read-only: renaming the slug would free the old one for another organiser
  // to claim while printed invite links still point at it — a rename
  // feature needs slug tombstoning first.
  const [slug, setSlug] = createSignal("");
  const [weddingDate, setWeddingDate] = createSignal("");
  const [guestCount, setGuestCount] = createSignal("");
  const [currency, setCurrency] = createSignal("AUD");
  // The RSVP deadline is a date + the zone its day is measured in. The zone is
  // never picked by hand: it's whatever was stored, and it re-stamps to the
  // organiser's own zone the moment they CHANGE the date — so saving an
  // unrelated field from another country can't quietly move the deadline.
  const [rsvpDeadline, setRsvpDeadline] = createSignal("");
  const [rsvpDeadlineTimezone, setRsvpDeadlineTimezone] = createSignal<string | null>(null);
  // The deadline as the server last gave it to us. A date that lapsed while
  // nobody touched it is a normal state to be sitting in, so the past-date
  // guard below judges the CHANGE, not the value — otherwise a wedding whose
  // RSVP date has passed could never save this panel again.
  const [seededRsvpDeadline, setSeededRsvpDeadline] = createSignal("");
  // The wedding date as the server last gave it. Checklist tasks seeded from
  // the starter take their due dates from it, so a save that moves it has
  // re-dated them, and the cached checklist has to be read again.
  let seededWeddingDate: string | null = null;

  const [saving, setSaving] = createSignal(false);

  // Two read-only levels: the owner-only profile fields, and the RSVP-by date
  // an editor co-host may move as well. A viewer has neither, so the form
  // renders exactly as it always did for them.
  const readonly = () => !props.canManage;
  const rsvpReadOnly = () => !props.canManage && !props.canEditRsvpDeadline;
  // The deadline is the last field to go read-only, so anyone who can still
  // edit it has something to save.
  const canSave = () => !rsvpReadOnly();

  function seed(profile: WeddingProfile) {
    setDisplayName(profile.displayName);
    setSlug(profile.slug);
    setWeddingDate(profile.weddingDate ?? "");
    seededWeddingDate = profile.weddingDate;
    setGuestCount(profile.guestCountEstimate === null ? "" : String(profile.guestCountEstimate));
    setCurrency(profile.currency);
    setRsvpDeadline(profile.rsvpDeadline ?? "");
    setSeededRsvpDeadline(profile.rsvpDeadline ?? "");
    setRsvpDeadlineTimezone(profile.rsvpDeadlineTimezone);
  }

  /** Pick (or clear) the RSVP-by date. Clearing drops the zone with it; picking
   *  stamps the organiser's current zone, which is the day they mean. */
  function changeRsvpDeadline(value: string | null) {
    setRsvpDeadline(value ?? "");
    setRsvpDeadlineTimezone(value ? browserTimeZone() : null);
  }

  // Read on every visit, never seeded from the cache: the save sends the whole
  // profile with no version, so the form starts from a read taken as it opens,
  // or a co-host's save within the minute would go back. The read goes through
  // the cache (`settings-store.ts`), so the Overview gets its answer, a budget
  // total patched while it is out is not overwritten, and a refused read stops
  // the cached profile being drawn.
  const read = async (): Promise<WeddingProfile> => {
    const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/settings")));
    if (res.status === 401) {
      redirectToLogin();
      throw new Error("unauthenticated");
    }
    if (!res.ok) throw new Error(`Could not load the wedding profile (${res.status}).`);
    return ((await res.json()) as { wedding: WeddingProfile }).wedding;
  };

  let gone = false;
  onCleanup(() => {
    gone = true;
  });
  /** Read the profile and seed the form from that read. A write that lands
   *  while the read is out drops it; read once more, unless the panel has
   *  closed meanwhile. */
  async function load(retried = false): Promise<void> {
    invalidateSettings(props.weddingId);
    if (await ensureSettingsLoaded(props.weddingId, read)) {
      const profile = settingsAccessor(props.weddingId)();
      if (profile) seed(profile);
      return;
    }
    if (gone) return;
    if (!retried) return load(true);
    setLoadError("Could not load the wedding profile. Is the API running?");
  }
  onSettled(() => {
    void (async () => {
      try {
        await load();
      } catch (err) {
        if (isAuthExpired(err)) return redirectToLogin();
        // A refused read names its status; anything else is the API out of reach.
        setLoadError(
          err instanceof Error && err.message.startsWith("Could not load the wedding profile (")
            ? err.message
            : "Could not load the wedding profile. Is the API running?",
        );
      } finally {
        setLoading(false);
      }
    })();
  });

  /** The RSVP-by half of the body — the whole patch for an editor co-host, and
   *  part of the owner's. Sending the zone as null alongside a cleared date
   *  keeps the two ends in step (the server pairs them too). */
  function rsvpDeadlineFields(): RsvpDeadlinePatch {
    return {
      rsvpDeadline: rsvpDeadline() || null,
      rsvpDeadlineTimezone: rsvpDeadline() ? rsvpDeadlineTimezone() : null,
    };
  }

  /** Today as `YYYY-MM-DD` in the organiser's own zone — the same calendar the
   *  DatePicker draws, so "not before today" means what they see. */
  function todayIso(): string {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  /** A date the server would refuse (400 `rsvp_deadline_in_past`)? A backdated
   *  deadline locks the invite for every guest the moment it saves, so the
   *  server rejects MOVING one into the past for everyone — mirrored here so
   *  the mistake never round-trips. Today is fine (the deadline closes at the
   *  END of its day), and so is a deadline that lapsed while nobody touched it
   *  — otherwise a wedding whose date has passed could never save this panel
   *  again. */
  function deadlineMovedIntoPast(): boolean {
    const picked = rsvpDeadline();
    if (picked === "" || picked === seededRsvpDeadline()) return false;
    return picked < todayIso();
  }

  /** Parse the form into the PUT body, or return a human error. Mirrors the
   *  server's validation so the common mistakes never round-trip. */
  function buildBody(): { body: WeddingSettingsPatch | RsvpDeadlinePatch } | { error: string } {
    if (deadlineMovedIntoPast()) {
      return {
        error:
          "The RSVP-by date can't be moved into the past — guests would be locked out at once.",
      };
    }

    // An editor co-host may write ONLY the deadline: the server 403s a patch
    // that reaches past it, so the body must carry nothing else — not even the
    // unchanged values sitting in the disabled fields.
    if (readOnly()) return { body: rsvpDeadlineFields() };

    const name = displayName().trim();
    if (!name) return { error: "Give the wedding a name." };

    const curr = currency().trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(curr)) {
      return { error: "Currency must be a 3-letter code, like AUD." };
    }

    const guests = guestCount().trim();
    const guestNum = guests === "" ? null : Number(guests);
    if (guestNum !== null && (!Number.isInteger(guestNum) || guestNum < 1 || guestNum > 10_000)) {
      return { error: "Guest count must be a whole number between 1 and 10,000." };
    }

    return {
      body: {
        displayName: name,
        weddingDate: weddingDate() || null,
        guestCountEstimate: guestNum,
        currency: curr,
        ...rsvpDeadlineFields(),
      },
    };
  }

  async function save(e: Event) {
    e.preventDefault();
    if (saving() || !canSave()) return;
    const built = buildBody();
    if ("error" in built) {
      haptic("reject");
      toast.error(built.error);
      return;
    }
    setSaving(true);
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/settings")), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(built.body),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        // A 403 means the server disagrees with this tab about the caller's
        // role — a co-host whose access changed since the page loaded, or one
        // whose form reached past the RSVP-by date. Telling them to "check the
        // fields" would send them hunting for a validation error that isn't
        // there, so permission failures say so. A 409
        // `currency_locked_by_cash_gifts` is the same kind of answer: every
        // gift is charged in the wedding's currency, so it cannot change while
        // money gifts are on and Stripe pays out in another currency (or has
        // not said which). This form re-sends the currency it was loaded with,
        // so a stale tab after someone else changed it reaches the same answer.
        haptic("reject");
        toast.error(
          res.status === 403
            ? "You don't have permission to change these settings. Reload the page to see your current access."
            : res.status === 409
              ? "Money gifts are on, and Stripe pays this wedding out in another currency or hasn't said which, so the currency can't change. Turn money gifts off in Registry settings first. If someone else changed the currency, reload to see it."
              : "Could not save the settings. Please check the fields and try again.",
        );
        return;
      }
      const body = (await res.json()) as { wedding: WeddingProfile };
      setFreshSettings(props.weddingId, body.wedding);
      if (body.wedding.weddingDate !== seededWeddingDate) invalidateTasks(props.weddingId);
      // The gift list's snapshot holds the wedding's currency and, judged
      // against it, why guests cannot give money. Compared with the snapshot's
      // own value, so a currency a co-host changed earlier is caught too.
      const registry = peekCachedRegistry(props.weddingId);
      if (registry && registry.currency !== body.wedding.currency) {
        invalidateRegistry(props.weddingId);
      }
      seed(body.wedding);
      props.onWeddingUpdated?.({
        displayName: body.wedding.displayName,
        slug: body.wedding.slug,
      });
      haptic("commit");
      toast.success("Settings saved");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      toast.error("Could not save the settings. Is the API running?");
    } finally {
      setSaving(false);
    }
  }

  const disabled = () => readOnly() || saving();

  return (
    <div class={PANEL_CLASS}>
      <SectionIntro
        title="Wedding profile"
        description="The facts that drive your planning tools — the date and roughly how many guests, in the currency you think in. Where each event happens is set per event on the Events tab, so celebrations across cities or countries just work. Guests only ever see the name, the invite link and the RSVP-by date; the rest is yours alone."
      />

      <Show when={loadError()}>
        {(message) => (
          <Notice tone="danger" alert>
            {message()}
          </Notice>
        )}
      </Show>

      <Show when={!loading() && !loadError()}>
        {/* noValidate: buildBody() mirrors the server's validation with friendlier
            messages, so native constraint UI never fires — and number/step
            constraint math is float-buggy in some DOM engines anyway. */}
        <form class="flex flex-col gap-5" novalidate onSubmit={save}>
          <Show when={readOnly()}>
            <p class={hintClass}>
              Only the wedding&apos;s owner can change these settings.
              <Show when={!rsvpReadOnly()}> The RSVP-by date is yours to set as a co-host.</Show>
            </p>
          </Show>

          {/* Fields flow into as many ≥17rem columns as fit — a date input or a
              three-letter currency code stretched across half a widescreen looks
              broken, and stepping at `@lg/panel` capped the form at two columns
              no matter how much room it had. */}
          <div class="auto-grid items-start [--auto-grid-min:17rem]">
            <Field label="Wedding name">
              {(field) => (
                <Input
                  size="form"
                  {...field}
                  value={displayName()}
                  maxlength={120}
                  autocomplete="off"
                  onInput={(e) => setDisplayName(e.currentTarget.value)}
                  disabled={disabled()}
                />
              )}
            </Field>

            <div class="flex flex-col gap-1.5">
              <span id="settings-slug-label" class={labelClass}>
                Invite link
              </span>
              <Input
                size="form"
                readonly
                aria-labelledby="settings-slug-label"
                aria-describedby="settings-slug-hint"
                value={slug()}
              />
              <span id="settings-slug-hint" class={hintClass}>
                Your invite link can&apos;t be changed — invites you&apos;ve already shared (or
                printed) keep working.
              </span>
            </div>

            <div class="flex flex-col gap-1.5">
              <DatePicker
                label="Wedding date"
                value={weddingDate() || null}
                onChange={(v) => setWeddingDate(v ?? "")}
                readonly={readOnly()}
                disabled={saving()}
              />
              <Show when={!readOnly()}>
                <span class={hintClass}>
                  Leave this empty if you haven&apos;t set a date yet — you can add it any time.
                </span>
              </Show>
            </div>

            {/* The one field on this panel guests actually feel — hence the
                explicit "guests see this" wording in the hint, against a
                section whose intro says the opposite of everything else here. */}
            <div class="flex flex-col gap-1.5">
              <DatePicker
                label="RSVP by"
                value={rsvpDeadline() || null}
                onChange={changeRsvpDeadline}
                readonly={rsvpReadOnly()}
                disabled={saving()}
              />
              <Show
                when={rsvpDeadline()}
                fallback={
                  <Show when={!rsvpReadOnly()}>
                    <span class={hintClass}>
                      Leave this empty to keep RSVPs open — guests can reply, and change their
                      reply, right up to the day.
                    </span>
                  </Show>
                }
              >
                <span class={hintClass}>
                  Guests see this date on their invite and can reply until the end of that day (
                  {describeTimeZone(rsvpDeadlineTimezone() ?? "UTC", rsvpDeadline())}). After that
                  the invite locks — you can still record late replies yourself from the Guests tab.
                </span>
              </Show>
            </div>

            <Field label="Expected guests">
              {(field) => (
                <Input
                  size="form"
                  {...field}
                  type="number"
                  min="1"
                  max="10000"
                  step="1"
                  value={guestCount()}
                  onInput={(e) => setGuestCount(e.currentTarget.value)}
                  disabled={disabled()}
                />
              )}
            </Field>

            {/* The hint is a `hint`, not a sibling span: inside the old
                `<label>` it was folded into the input's accessible NAME, so the
                box announced as "Currency your main currency the one your
                budget and payments are counted in…". */}
            <Field
              label="Currency"
              hint="Your main currency — the one your budget and payments are counted in, even if some events happen in another country."
            >
              {(field) => (
                <Input
                  size="form"
                  {...field}
                  value={currency()}
                  maxlength={3}
                  autocomplete="off"
                  placeholder="AUD"
                  onInput={(e) => setCurrency(e.currentTarget.value.toUpperCase())}
                  disabled={disabled()}
                />
              )}
            </Field>
          </div>

          <Show when={canSave()}>
            <Button type="submit" variant="primary" class="self-start" disabled={saving()}>
              {/* A co-host's save writes the deadline and nothing else, so the
                  label says which — "Save settings" beside five disabled fields
                  reads as a button that will overwrite them. */}
              {saving() ? "Saving…" : readOnly() ? "Save RSVP-by date" : "Save settings"}
            </Button>
          </Show>
        </form>
      </Show>

      {/* The plan, for an owner, and a code to raise it. Crimson is the top
          tier, so a code could add nothing there and none is offered. */}
      <Show when={props.canManage && !loading() && !loadError()}>
        <section
          aria-labelledby="plan-title"
          class="border-border flex flex-col gap-2 border-t pt-5"
        >
          <h3 id="plan-title" class="font-display text-text text-ui-md leading-ui-tight font-light">
            Plan
          </h3>
          <p class={hintClass}>This wedding is on {TIER_LABEL[props.tier]}.</p>
          <Show when={props.tier !== "crimson"}>
            <UnlockCodeDialog
              weddingId={props.weddingId}
              onRedeemed={(tier) => props.onTierRaised?.(tier)}
            />
          </Show>
        </section>
      </Show>

      <Show when={props.canManage && !loading() && !loadError()}>
        <LockedModuleDownloads weddingId={props.weddingId} weddingSlug={slug()} tier={props.tier} />
      </Show>

      <Show when={props.canManage && !loading() && !loadError() && props.onWeddingDeleted}>
        {(onDeleted) => (
          <DeleteWeddingDialog
            weddingId={props.weddingId}
            slug={slug()}
            onDeleted={onDeleted()}
            exportPage={props.exportPage}
          />
        )}
      </Show>
    </div>
  );
}
