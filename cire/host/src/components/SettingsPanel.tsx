import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, Errored, lazy, Loading, onCleanup, onSettled, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { invalidateBudget, peekCachedBudget } from "../lib/budget-store";
import type { InAppLink } from "../lib/link-click";
import { type PlanUse, readPlanUse } from "../lib/plan-use";
import { ANSWER_REFUSALS } from "../lib/settings-refusals";
import { inSettingsTurn, settingsSaved } from "../lib/settings-saved";
import {
  ensureSettingsLoaded,
  invalidateSettings,
  settingsAccessor,
  type WeddingSettings,
} from "../lib/settings-store";
import type { PaidTier, Tier } from "../lib/tiers";
import { browserTimeZone, describeTimeZone } from "../lib/timezones";
import { haptic } from "../lib/touch-feedback";
import { legacyDate, monthOf } from "../lib/wedding-month";
import type { CodeStyle } from "../lib/wedding-summary";
import DatePicker from "./DatePicker";
import DeleteWeddingDialog from "./DeleteWeddingDialog";
import HouseholdCodes from "./HouseholdCodes";
import LockedModuleDownloads from "./LockedModuleDownloads";
import MonthField, { hintClass } from "./MonthField";
import PlaceFieldsHeld from "./PlaceFieldsHeld";
import SectionIntro from "./SectionIntro";
import WeddingPlan from "./WeddingPlan";

const loadPlaceFields = () => import("./PlaceFields");
const PlaceFields = lazy(loadPlaceFields);

const PANEL_CLASS = `${cardClass({ padding: "lg" })} gap-6`;

type WeddingProfile = WeddingSettings;

const labelClass = "font-body text-text-muted text-ui-xs tracking-ui-wider uppercase";

interface RsvpDeadlinePatch {
  rsvpDeadline: string | null;
  rsvpDeadlineTimezone: string | null;
}

interface WeddingSettingsPatch extends RsvpDeadlinePatch {
  displayName: string;
  weddingMonth: string | null;
  // DEFER: weddingDate is sent beside weddingMonth until englishstreetventures/osn#2979 lands.
  weddingDate: string | null;
  guestCountEstimate: number | null;
  currency: string;
  country?: string | null;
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
  /** The wedding's plan tier. Everyone here reads it with what is used of it; an
   *  owner is offered the plans above it, and the rows held in the modules it
   *  locks, as downloads. */
  tier: Tier;
  /** Reports a saved name/slug up so the header + wedding list stay current
   *  without a refetch. */
  onWeddingUpdated?: (patch: { displayName: string; slug: string }) => void;
  /** An owner deleted the wedding; it can be restored until `restoreUntil`
   *  (ISO). Without it the danger zone is not offered. */
  onWeddingDeleted?: (restoreUntil: string) => void;
  /** An owner redeemed an unlock code and the wedding is on `tier` now. */
  onTierRaised?: (tier: PaidTier) => void;
  /** The API answered a tier that is not {@link SettingsPanelProps.tier}: the
   *  portal's list of weddings is out of date. */
  onTierOutdated?: () => void;
  /** Invite › Codes, where an owner changes the code style. */
  codesPage?: InAppLink;
  /** Settings → Export, where the delete dialog sends an owner for a copy
   *  first. */
  exportPage: InAppLink;
}

/**
 * The wedding profile: name, guest-site link, month, guest count, and money.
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

  const [displayName, setDisplayName] = createSignal("");
  const [slug, setSlug] = createSignal("");
  const [weddingMonth, setWeddingMonth] = createSignal<string | null>(null);
  const [guestCount, setGuestCount] = createSignal("");
  const [currency, setCurrency] = createSignal("AUD");
  const [country, setCountry] = createSignal<string | null>(null);
  const [unmatchedCountry, setUnmatchedCountry] = createSignal<string | null>(null);
  const [countryRefused, setCountryRefused] = createSignal(false);
  const [saved, setSaved] = createSignal<{
    month: string | null;
    country: string | null;
    currency: string;
  }>({ month: null, country: null, currency: "AUD" });
  const [rsvpDeadline, setRsvpDeadline] = createSignal("");
  const [rsvpDeadlineTimezone, setRsvpDeadlineTimezone] = createSignal<string | null>(null);
  const [seededRsvpDeadline, setSeededRsvpDeadline] = createSignal("");
  const [codeStyle, setCodeStyle] = createSignal<CodeStyle>();
  const [planUse, setPlanUse] = createSignal<PlanUse | null>(null);
  // DEFER: answeredDate is kept for legacyDate until englishstreetventures/osn#2979 lands.
  let answeredDate: string | null = null;

  const [saving, setSaving] = createSignal(false);

  const readOnly = () => !props.canManage;
  const rsvpReadOnly = () => !props.canManage && !props.canEditRsvpDeadline;
  const canSave = () => !rsvpReadOnly();

  function seed(profile: WeddingProfile) {
    setDisplayName(profile.displayName);
    setSlug(profile.slug);
    setWeddingMonth(monthOf(profile));
    answeredDate = profile.weddingDate;
    setGuestCount(profile.guestCountEstimate === null ? "" : String(profile.guestCountEstimate));
    setCurrency(profile.currency);
    setCountry(profile.country ?? null);
    setSaved({
      month: monthOf(profile),
      country: profile.country ?? null,
      currency: profile.currency,
    });
    setRsvpDeadline(profile.rsvpDeadline ?? "");
    setSeededRsvpDeadline(profile.rsvpDeadline ?? "");
    setRsvpDeadlineTimezone(profile.rsvpDeadlineTimezone);
    setCodeStyle(profile.codeStyle);
  }

  function changeRsvpDeadline(value: string | null) {
    setRsvpDeadline(value ?? "");
    setRsvpDeadlineTimezone(value ? browserTimeZone() : null);
  }

  let answeredUse: PlanUse | null = null;
  const read = async (): Promise<WeddingProfile> => {
    const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/settings?include=plan")));
    if (res.status === 401) {
      redirectToLogin();
      throw new Error("unauthenticated");
    }
    if (!res.ok) throw new Error(`Could not load the wedding profile (${res.status}).`);
    const body = (await res.json()) as { wedding: WeddingProfile; plan?: unknown };
    answeredUse = readPlanUse(body.plan);
    return body.wedding;
  };

  let gone = false;
  onCleanup(() => {
    gone = true;
  });
  async function load(retried = false): Promise<void> {
    invalidateSettings(props.weddingId);
    if (await ensureSettingsLoaded(props.weddingId, read)) {
      const profile = settingsAccessor(props.weddingId)();
      if (profile) seed(profile);
      setPlanUse(answeredUse);
      if (answeredUse && answeredUse.tier !== props.tier && !gone) props.onTierOutdated?.();
      return;
    }
    if (gone) return;
    if (!retried) return load(true);
    setLoadError("Could not load the wedding profile. Is the API running?");
  }
  onSettled(() => {
    if (props.canManage) loadPlaceFields().catch(() => {});
    void (async () => {
      try {
        await load();
      } catch (err) {
        if (isAuthExpired(err)) return redirectToLogin();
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

  function rsvpDeadlineFields(): RsvpDeadlinePatch {
    return {
      rsvpDeadline: rsvpDeadline() || null,
      rsvpDeadlineTimezone: rsvpDeadline() ? rsvpDeadlineTimezone() : null,
    };
  }

  function todayIso(): string {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  function deadlineMovedIntoPast(): boolean {
    const picked = rsvpDeadline();
    if (picked === "" || picked === seededRsvpDeadline()) return false;
    return picked < todayIso();
  }

  function buildBody(): { body: WeddingSettingsPatch | RsvpDeadlinePatch } | { error: string } {
    if (deadlineMovedIntoPast()) {
      return {
        error:
          "The RSVP-by date can't be moved into the past — guests would be locked out at once.",
      };
    }

    if (readOnly()) return { body: rsvpDeadlineFields() };

    const name = displayName().trim();
    if (!name) return { error: "Give the wedding a name." };

    const guests = guestCount().trim();
    const guestNum = guests === "" ? null : Number(guests);
    if (guestNum !== null && (!Number.isInteger(guestNum) || guestNum < 1 || guestNum > 10_000)) {
      return { error: "Guest count must be a whole number between 1 and 10,000." };
    }

    const body: WeddingSettingsPatch = {
      displayName: name,
      weddingMonth: weddingMonth(),
      // DEFER: weddingDate is sent beside weddingMonth until englishstreetventures/osn#2979 lands.
      weddingDate: legacyDate(weddingMonth(), answeredDate),
      guestCountEstimate: guestNum,
      currency: currency(),
      ...rsvpDeadlineFields(),
    };
    if (country() !== saved().country) body.country = country();
    return { body };
  }

  async function save(e: SubmitEvent & { currentTarget: HTMLFormElement }) {
    e.preventDefault();
    if (saving() || !canSave()) return;
    if (!readOnly() && unmatchedCountry() !== null) {
      haptic("reject");
      setCountryRefused(true);
      e.currentTarget.querySelector<HTMLElement>('[name="country"]')?.focus();
      return;
    }
    const built = buildBody();
    if ("error" in built) {
      haptic("reject");
      toast.error(built.error);
      return;
    }
    setSaving(true);
    try {
      const { weddingId } = props;
      const res = await inSettingsTurn(weddingId, (signal) =>
        authFetch(apiUrl(weddingPath(weddingId, "/settings")), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(built.body),
          signal,
        }),
      );
      if (res === null) return;
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        haptic("reject");
        const refused = (await res.json().catch(() => null)) as { error?: string } | null;
        toast.error(
          res.status === 403
            ? "You don't have permission to change these settings. Reload the page to see your current access."
            : res.status === 409
              ? "Money gifts are on, and Stripe pays this wedding out in another currency or hasn't said which, so the currency can't change. Turn money gifts off in Registry settings first. If someone else changed the currency, reload to see it."
              : (ANSWER_REFUSALS.get(refused?.error) ??
                "Could not save the settings. Please check the fields and try again."),
        );
        return;
      }
      const body = (await res.json()) as { wedding: WeddingProfile };
      settingsSaved(props.weddingId, body.wedding, built.body);
      if (peekCachedBudget(props.weddingId)?.currency !== body.wedding.currency) {
        invalidateBudget(props.weddingId);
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
        description="The facts that drive your planning tools — the month and roughly how many guests, in the currency you think in. Where each event happens is set per event on the Events tab, so celebrations across cities or countries just work. Guests only ever see the name, the invite link, the RSVP-by date and, in the registry, the currency; the rest is for you and your co-hosts."
      />

      <Show when={loadError()}>
        {(message) => (
          <Notice tone="danger" alert>
            {message()}
          </Notice>
        )}
      </Show>

      <Show when={!loading() && !loadError()}>
        <form class="flex flex-col gap-5" novalidate onSubmit={save}>
          <Show when={readOnly()}>
            <p class={hintClass}>
              Only the wedding&apos;s owner can change these settings.
              <Show when={!rsvpReadOnly()}> The RSVP-by date is yours to set as a co-host.</Show>
            </p>
          </Show>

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

            <MonthField
              label="Wedding month"
              value={weddingMonth()}
              saved={saved().month}
              onChange={setWeddingMonth}
              readOnly={readOnly()}
              disabled={saving()}
              hint="Leave this as not decided if you haven't chosen yet. If you have ceremonies in different months, choose the first one your checklist should count to."
            />

            <div class="flex flex-col gap-1.5">
              <DatePicker
                label="RSVP by"
                value={rsvpDeadline() || null}
                onChange={changeRsvpDeadline}
                readOnly={rsvpReadOnly()}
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

            <Show
              when={props.canManage}
              fallback={<PlaceFieldsHeld isReadOnly country={country()} currency={currency()} />}
            >
              <Errored
                fallback={
                  <PlaceFieldsHeld
                    country={country()}
                    currency={currency()}
                    note="The lists of countries and currencies did not load. Reload the page to change these two."
                  />
                }
              >
                <Loading fallback={<PlaceFieldsHeld country={country()} currency={currency()} />}>
                  <PlaceFields
                    country={country()}
                    onCountry={setCountry}
                    onUnmatched={(text) => {
                      setUnmatchedCountry(text);
                      setCountryRefused(false);
                    }}
                    refused={countryRefused()}
                    currency={currency()}
                    onCurrency={setCurrency}
                    savedCurrency={saved().currency}
                    disabled={saving()}
                  />
                </Loading>
              </Errored>
            </Show>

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
          </div>

          <Show when={canSave()}>
            <Button type="submit" variant="primary" class="self-start" disabled={saving()}>
              {saving() ? "Saving…" : readOnly() ? "Save RSVP-by date" : "Save settings"}
            </Button>
          </Show>
        </form>
      </Show>

      <Show when={!loading() && !loadError()}>
        <HouseholdCodes style={codeStyle()} codesPage={props.codesPage} />
        <WeddingPlan
          weddingId={props.weddingId}
          tier={props.tier}
          use={planUse()}
          canManage={props.canManage}
          onTierRaised={props.onTierRaised}
        />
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
