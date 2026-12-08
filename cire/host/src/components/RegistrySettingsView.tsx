import Button, { buttonClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import { Textarea } from "@shared/ui/ui/textarea";
import { batch, createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import {
  claimStripeCheck,
  ensureRegistryLoaded,
  invalidateRegistry,
  type MoneyGiftsBlock,
  registryAccessor,
  setCachedRegistry,
  type RegistrySettings,
  type RegistrySnapshot,
} from "../lib/registry-store";
import { haptic } from "../lib/touch-feedback";
import PayoutAccountActions, {
  type AfterRetire,
  type PayoutAccountMode,
} from "./PayoutAccountActions";
import SectionIntro from "./SectionIntro";

const PANEL_CLASS = `${cardClass({ padding: "lg" })} gap-6`;

/**
 * THE REGISTRY'S SETTINGS — the four decisions the guest surface has been
 * reading all along with nowhere for a couple to make them: whether the list is
 * published, what it is called, where parcels go, and whether guests may give
 * money instead.
 *
 * ONE SNAPSHOT, SHARED WITH THE LIST. This reads the same cached
 * `RegistrySnapshot` the gift list does, so moving between the sub-tabs costs
 * no fetch, and a save patches the cache rather than invalidating it.
 *
 * TWO ROLES, TWO LINES. Everything here is `weddingEditor` — a co-host helping
 * with the list may write it — EXCEPT connecting the Stripe account, which is
 * `weddingOwner` at the API. Naming the bank account gifts are paid into is not
 * ordinary help. An editor still SEES that panel, disabled, with the reason:
 * a co-host who wonders why money gifts are off deserves an answer rather than
 * a missing section.
 *
 * ONE OWNER'S ACCOUNT. Whoever connects the account puts their own identity and
 * bank on it, so once it is connected the API hands its onboarding link to that
 * owner alone (`stripeConnectedByOsnProfileId`) and answers any other 403
 * `stripe_connector_only`. This panel mirrors that: another owner sees the
 * account's status, the same disabled button with the reason, and can still
 * "Check again", which only reads the status. A connected account with nobody on
 * record is no owner's to continue.
 *
 * WHOSE ACCOUNT IT IS CAN CHANGE. The account carries its holder's identity,
 * so a hand-over is a new account (`PayoutAccountActions`): the holder hands
 * money gifts to another owner or disconnects; any other owner replaces it
 * with their own. While the account's holder is no owner of the wedding
 * (`payoutHolderAbsent`, owners only), money gifts are closed and the panel
 * says why and offers to use the owner's own account. Only `true` there means
 * absent: a missing connector id never does. An editor is told nothing about
 * whose account it is: the API sends them such an account as one Stripe has
 * not finished with.
 *
 * WHICH ACCOUNT IS ASKED AT CONNECT. An owner pressing "Connect an account" may
 * already have connected one on another wedding of theirs, and the press asks
 * the API for those first (`…/stripe/accounts`, not on load: most visits never
 * connect anything). Where the site connects existing Stripe accounts
 * (`connectsExistingStripe`), or they have some, the panel asks which account
 * takes this wedding's gifts — one already theirs here, a new one, or a Stripe
 * account they already have — with nothing chosen for them, and says why any
 * listed account cannot. With neither, it goes on to Stripe as it always did.
 * Choosing one of theirs gives it to this wedding without leaving the portal
 * (`…/stripe/reuse`); choosing their own Stripe account sends them to sign in
 * at Stripe (`…/stripe/oauth`), and cire-api's callback brings them back here.
 *
 * THEIR OWN STRIPE ACCOUNT RUNS ITSELF. An account connected that way
 * (`stripeAccountType: "standard"`) is the couple's, managed in their own Stripe
 * Dashboard: no "Continue on Stripe", which is cire's onboarding, but a link to
 * that Dashboard for the person who connected it, and words saying Stripe's
 * fees and any disputes are theirs.
 *
 * INTENT AND CAPABILITY ARE DIFFERENT THINGS. "Let guests give money" is the
 * couple's intent (`cash_gifts_enabled`); whether Stripe can take a charge
 * today is `stripe_charges_enabled`, which only Stripe decides. The API refuses
 * to store the first without the second (`stripe_not_ready`), so the switch is
 * disabled until onboarding is genuinely finished — and the panel says which of
 * the two is missing rather than making the couple guess.
 *
 * THE SITE IS A THIRD CONDITION. Guests are offered money only where the API
 * holds a Stripe key AND the webhook secret that records each gift
 * (`takesPayments` on the snapshot). Where it does not, the panel says so and
 * the switch cannot be turned on. Connecting the account still works, since a
 * site can hold the key before the webhook. While Stripe can charge, a switch
 * already saved on can still be turned off: the wedding's currency stays
 * locked while it is on, and the wedding Settings panel sends the couple here
 * to turn it off.
 *
 * WHETHER GUESTS CAN GIVE IS THE SERVER'S ANSWER. The guest list also needs
 * the account to pay out in the wedding's currency, which only the server
 * knows. It sends `moneyGiftsBlockedBy` — `null` when guests are offered money
 * and funds, otherwise the first reason they are not — so a fund counts
 * towards publishing only on `null`, and every reason is worded here without
 * the panel judging any of them itself.
 */

interface RegistrySettingsViewProps {
  weddingId: string;
  /** Owner or editor. A read-only viewer never reaches this sub-tab. */
  canEdit?: boolean;
  /** Owner only — the one control that names where money lands. Once an
   *  account is connected, only the owner who connected it may continue it. */
  canManage?: boolean;
}

/** What the money panel says about the connected account, in one word. */
type StripeState = "none" | "incomplete" | "ready";

/**
 * An account this owner connected on another wedding of theirs, as
 * `GET …/stripe/accounts` lists it: named by the weddings it takes gifts for,
 * never by its id.
 */
interface ReusableAccount {
  fromWeddingId: string;
  weddingNames: string[];
  chargesEnabled: boolean;
  currencyKnown: boolean;
  /** Why it cannot take this wedding's gifts; `null` when it can. */
  blockedBy: "currency_mismatch" | "stripe_owners_differ" | null;
}

/** The answer in the account question that means "have Stripe make one". */
const NEW_ACCOUNT = "new";
/** The answer that means "connect a Stripe account I already have". */
const EXISTING_ACCOUNT = "existing";

/** Where the holder of their own Stripe account runs it. */
const STRIPE_DASHBOARD_URL = "https://dashboard.stripe.com/";

/** What connecting an account of their own means for the couple: the fees and
 *  the disputes are theirs, on their own Stripe account. */
const EXISTING_ACCOUNT_TERMS =
  "You sign in to Stripe and choose the account. Gifts are charged on it as your own sales: Stripe’s fees come out of each gift at your account’s rates, and refunds and disputes are yours to handle in your Stripe Dashboard.";

/** The accounts in a list body; anything else reads as none. */
function reusableAccounts(body: unknown): ReusableAccount[] {
  const list = (body as { accounts?: unknown } | null)?.accounts;
  return Array.isArray(list) ? (list as ReusableAccount[]) : [];
}

/** "Beach", "Beach and Ceremony", "Beach, Ceremony and Party". */
function namesInWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

/** What Stripe can do with a listed account, as the line under its radio. */
function reusableStateWords(account: ReusableAccount): string {
  if (!account.chargesEnabled) return "Stripe still wants something before it can take payments.";
  if (!account.currencyKnown) return "Stripe hasn’t said which currency it pays out in yet.";
  return "Stripe can take payments on it.";
}

/** Why a listed account cannot take this wedding's gifts, in a sentence. */
function blockedWords(account: ReusableAccount, currency: string): string {
  const names = namesInWords(account.weddingNames);
  return account.blockedBy === "currency_mismatch"
    ? `The account you use for ${names} pays out in a currency other than ${currency}, the one this wedding’s gifts are charged in, so it can’t take them.`
    : `The account you use for ${names} can’t be used here: this wedding has an owner who isn’t an owner of ${names}.`;
}

/** The six fields this form edits, in the shape the server stores them. */
type FormFields = Pick<
  RegistrySettings,
  | "published"
  | "headline"
  | "message"
  | "cashGiftsEnabled"
  | "shippingAddress"
  | "shippingVisibleFrom"
>;

const FORM_FIELDS = [
  "published",
  "headline",
  "message",
  "cashGiftsEnabled",
  "shippingAddress",
  "shippingVisibleFrom",
] as const satisfies readonly (keyof FormFields)[];

/** Empty means "I wrote nothing", which is null on the wire, not "" — the
 *  guest surface reads null as "use the built-in default", and an empty string
 *  would beat it. */
const textOrNull = (value: string): string | null => (value.trim() === "" ? null : value.trim());

/**
 * Stripe's own hosted onboarding, and nowhere else.
 *
 * The twin of `isStripeCheckoutUrl` on the guest site. The API hands back a URL
 * and this button navigates to it, so the response body decides where a signed-in
 * owner's browser goes next. One parse closes the whole class — a compromised
 * API, a proxy in the middle, a refactor that lets some other value reach the
 * field — where that becomes `javascript:` or a page dressed up as Stripe.
 */
function isStripeConnectUrl(raw: string): boolean {
  try {
    return new URL(raw).origin === "https://connect.stripe.com";
  } catch {
    return false;
  }
}

/**
 * The publish notice's last sentence on a list with funds: why the funds do not
 * count yet, from the server's reason. One it has no words for still says they
 * do not count.
 */
function fundsDontCountWords(reason: MoneyGiftsBlock | null | undefined, currency: string): string {
  switch (reason) {
    case "payments_unavailable":
      return " Cash funds and group gifts don’t count: money gifts aren’t available on this site yet.";
    case "payout_holder_absent":
      return " Cash funds and group gifts don’t count: the Stripe account isn’t held by a current owner of this wedding.";
    case "stripe_not_ready":
      return " Cash funds and group gifts count once Stripe can take payments for you and money gifts are on.";
    case "stripe_currency_unknown":
      return " Cash funds and group gifts don’t count until Stripe says which currency your account pays out in.";
    case "currency_mismatch":
      return ` Cash funds and group gifts don’t count: your Stripe account pays out in a currency other than ${currency}.`;
    case "cash_gifts_off":
      return " Cash funds and group gifts count once money gifts are on.";
    default:
      return " Cash funds and group gifts don’t count while guests can’t see them.";
  }
}

/** Why an owner who did not connect the account cannot continue it. Names no
 *  one: the settings carry the connector's profile id, not their name. */
const CONNECTOR_ONLY =
  "Only the person who connected this Stripe account can continue its setup or change it.";

/** What a press of "Check again" found: the toast, and whether it is good news. */
interface StripeCheckWords {
  ready: boolean;
  text: string;
}

/** Why guests can't give money while the account's holder is no owner here, as
 *  the panel's status line says it to an owner. */
const HOLDER_ABSENT =
  "Guests can’t give money right now. This Stripe account isn’t held by a current owner of this wedding, so gifts would be paid to someone who no longer runs it. Use your own account to take gifts again, or leave money gifts off.";

/**
 * What a press of "Check again" found, as a toast. "Ready" only when nothing
 * on Stripe's side keeps guests from giving: an account that can charge but
 * pays out in another currency, or has not said which, is not, and nor is one
 * no current owner holds, whatever Stripe says of it.
 */
function stripeCheckWords(
  status: {
    chargesEnabled: boolean;
    moneyGiftsBlockedBy: MoneyGiftsBlock | null;
    payoutHolderAbsent?: boolean;
  },
  currency: string,
): StripeCheckWords {
  if (status.payoutHolderAbsent === true || status.moneyGiftsBlockedBy === "payout_holder_absent") {
    return {
      ready: false,
      text: "This Stripe account isn’t held by a current owner of this wedding, so guests can’t give money. Use your own account to take gifts again.",
    };
  }
  if (!status.chargesEnabled) {
    return { ready: false, text: "Stripe still has something outstanding on your account." };
  }
  switch (status.moneyGiftsBlockedBy) {
    case "stripe_currency_unknown":
      return {
        ready: false,
        text: "Stripe can take payments, but hasn’t said which currency your account pays out in yet.",
      };
    case "currency_mismatch":
      return {
        ready: false,
        text: `Stripe can take payments, but your account pays out in a currency other than ${currency}, the one every gift is charged in.`,
      };
    case "payments_unavailable":
      return {
        ready: false,
        text: "Stripe can take payments, but money gifts aren’t available on this site yet.",
      };
    default:
      return { ready: true, text: "Stripe is ready — you can let guests give money." };
  }
}

export default function RegistrySettingsView(props: RegistrySettingsViewProps) {
  const { authFetch, activeProfileId } = useAuth();
  const snapshot = registryAccessor(props.weddingId);

  const [loading, setLoading] = createSignal(true);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);
  const [connecting, setConnecting] = createSignal(false);
  /** The accounts the owner was offered after pressing Connect; `null` while
   *  nothing is being asked. */
  const [offered, setOffered] = createSignal<ReusableAccount[] | null>(null);
  /** Their answer: a wedding to take the account from, `NEW_ACCOUNT`, or `""`. */
  const [chosen, setChosen] = createSignal("");
  /**
   * Where focus goes as the account question opens and closes: the question,
   * when the button that opened it disappears; the Connect (or, once there is
   * an account, Continue) button, when the question does.
   */
  let questionEl: HTMLFieldSetElement | undefined;
  let connectButtonEl: HTMLButtonElement | undefined;
  /** Where focus goes when the question closes onto an account whose row
   *  draws no button: the status line that says what is connected. */
  let statusEl: HTMLParagraphElement | undefined;
  /**
   * Close the account question and give focus back to the panel's button,
   * which a request still in flight leaves disabled and so unfocusable: the
   * question is closed only once there is nothing left to wait for.
   */
  function closeQuestion(): void {
    batch(() => {
      setConnecting(false);
      setOffered(null);
      setChosen("");
    });
    // An account connected meanwhile may be one whose row has no button at
    // all — the couple's own, or another owner's — so the old ref can point at
    // nothing in the page.
    if (connectButtonEl?.isConnected) connectButtonEl.focus();
    else statusEl?.focus();
  }
  const [checking, setChecking] = createSignal(false);
  /** `null` until the first snapshot lands; the form seeds from it once. */
  const [seeded, setSeeded] = createSignal(false);
  /**
   * The settings the form was last seeded from. A save sends only the fields
   * that differ from these, and names what it saw for each, so a tab left open
   * while a co-host saves cannot put back what they changed.
   */
  const [base, setBase] = createSignal<RegistrySettings | null>(null);

  const [published, setPublished] = createSignal(false);
  const [headline, setHeadline] = createSignal("");
  const [message, setMessage] = createSignal("");
  const [shippingAddress, setShippingAddress] = createSignal("");
  const [shippingVisibleFrom, setShippingVisibleFrom] = createSignal("");
  const [cashGifts, setCashGifts] = createSignal(false);

  const settingsUrl = () => apiUrl(weddingPath(props.weddingId, "/registry/settings"));
  const stripeUrl = (leaf: "session" | "refresh" | "accounts" | "reuse" | "oauth") =>
    apiUrl(weddingPath(props.weddingId, `/registry/stripe/${leaf}`));

  const settings = (): RegistrySettings | null => snapshot()?.settings ?? null;
  /** Whether this site can take a money gift at all, whatever the settings say. */
  const siteTakesPayments = () => snapshot()?.takesPayments === true;
  /** Whether this site lets an owner connect a Stripe account they already have. */
  const connectsExisting = () => snapshot()?.connectsExistingStripe === true;
  /** The couple's own Stripe account, run in their own Dashboard. */
  const accountIsTheirOwn = () => settings()?.stripeAccountType === "standard";
  /** Why guests cannot give money, as the server says; `null` when they can. */
  const moneyBlock = () => settings()?.moneyGiftsBlockedBy;
  /** The wedding's currency — every gift is charged in it. */
  const currency = () => snapshot()?.currency ?? "AUD";
  /**
   * Whether a published list would show a guest anything. A cash fund counts
   * only while the server says guests can give money (`null`), as saved:
   * guests see a fund only then, so a list of funds alone otherwise would
   * publish an empty page. Publishing an empty list is blocked — see the notice
   * this drives.
   */
  const canPublish = createMemo(() => {
    const fundsShow = moneyBlock() === null;
    return (snapshot()?.items ?? []).some((it) => it.kind !== "cash_fund" || fundsShow);
  });
  /**
   * The money switch can be turned on only where this site takes money gifts,
   * Stripe can charge, and a current owner holds the account. A switch saved
   * on stays usable whatever else holds, so the couple, an editor included,
   * can always turn it off: the API never refuses that.
   */
  const cashGiftsLocked = () => {
    if (!props.canEdit) return true;
    if (settings()?.cashGiftsEnabled === true) return false;
    return stripeState() !== "ready" || holderAbsent() || !siteTakesPayments();
  };
  const hasFunds = () => (snapshot()?.items ?? []).some((it) => it.kind === "cash_fund");

  const stripeState = createMemo<StripeState>(() => {
    const s = settings();
    if (!s?.stripeConnected) return "none";
    return s.stripeChargesEnabled ? "ready" : "incomplete";
  });

  /**
   * The account's holder is no owner of this wedding now, or nobody is on
   * record, as the API tells owners alone. Only `true` means it: a missing
   * connector id, which a 403 or an older API leaves, never does.
   */
  const holderAbsent = () =>
    props.canManage === true && stripeState() !== "none" && settings()?.payoutHolderAbsent === true;

  /** Which way this owner may stop the wedding using its account, or none. */
  const payoutMode = (): PayoutAccountMode | null => {
    if (!props.canManage || stripeState() === "none") return null;
    if (holderAbsent()) return "absent";
    return canOpenStripe() ? "holder" : "other";
  };

  /**
   * Moved by every retire, so a Stripe read sent before one, which may still
   * name the retired account, is dropped when it answers.
   */
  let retireSeq = 0;

  /**
   * Whether this organiser may open Stripe's onboarding — the API's rule: an
   * owner, and once an account is connected, the owner who connected it. A
   * session still loading, or an account with nobody on record, matches no one.
   */
  const canOpenStripe = () => {
    if (!props.canManage) return false;
    if (stripeState() === "none") return true;
    const me = activeProfileId();
    return me !== null && settings()?.stripeConnectedByOsnProfileId === me;
  };
  /** An owner looking at an account they did not connect, or nobody's on record.
   *  (An owner can always open a wedding with no account, so none is included.) */
  const accountIsAnotherOwners = () => props.canManage === true && !canOpenStripe();
  /** The reason the onboarding button is not this organiser's, by its id. */
  const stripeReasonId = () => (props.canManage ? "stripe-connector-only" : "stripe-owner-only");

  /**
   * Fill the form from a settings row and make that row the new base, in one
   * update. Every caller reaches this past an `await`, which is outside Solid's
   * automatic batching, so without `batch` the setters are that many separate
   * renders of the whole form.
   *
   * `keep` names fields the couple has typed into and that must stay as typed:
   * after a refused save the form takes the other organiser's values for
   * everything else, and the couple's own edits survive to be saved again.
   */
  function seed(s: RegistrySettings, keep: ReadonlySet<keyof FormFields> = new Set()): void {
    batch(() => {
      if (!keep.has("published")) setPublished(s.published);
      if (!keep.has("headline")) setHeadline(s.headline ?? "");
      if (!keep.has("message")) setMessage(s.message ?? "");
      if (!keep.has("shippingAddress")) setShippingAddress(s.shippingAddress ?? "");
      if (!keep.has("shippingVisibleFrom")) setShippingVisibleFrom(s.shippingVisibleFrom ?? "");
      if (!keep.has("cashGiftsEnabled")) setCashGifts(s.cashGiftsEnabled);
      setBase(s);
      setSeeded(true);
    });
  }

  /** What the form holds now, in the shape the server stores. */
  function formValues(): FormFields {
    return {
      published: published(),
      headline: textOrNull(headline()),
      message: textOrNull(message()),
      cashGiftsEnabled: cashGifts(),
      shippingAddress: textOrNull(shippingAddress()),
      shippingVisibleFrom: shippingVisibleFrom() === "" ? null : shippingVisibleFrom(),
    };
  }

  /** The fields that differ from the base — typed and then typed back is no change. */
  function changedFields(): (keyof FormFields)[] {
    const from = base();
    if (!from) return [];
    const now = formValues();
    return FORM_FIELDS.filter((field) => now[field] !== (from[field] ?? null));
  }

  /**
   * Write a fresh settings row into the shared snapshot, list untouched.
   *
   * Deliberately does NOT re-seed the form. The Stripe refresh runs while a
   * couple is typing — on mount, and from a button inside the same fieldset —
   * and seeding from it would silently wipe an address they were half way
   * through. `stripeState()` reads the snapshot, so the panel still updates.
   */
  function patchCache(next: RegistrySettings): void {
    const current = snapshot();
    if (!current) return;
    setCachedRegistry(props.weddingId, { ...current, settings: next } as RegistrySnapshot);
  }

  /** A save: the server row is now the truth, so the form takes it too. */
  function patchSettings(next: RegistrySettings): void {
    batch(() => {
      patchCache(next);
      seed(next);
    });
  }

  onSettled(() => {
    void (async () => {
      try {
        await ensureRegistryLoaded(props.weddingId, async () => {
          const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/registry")));
          if (res.status === 401) {
            redirectToLogin();
            throw new Error("unauthorised");
          }
          if (!res.ok) throw new Error("load failed");
          return (await res.json()) as RegistrySnapshot;
        });
        const s = settings();
        if (s) seed(s);
        // ONE live Stripe read per page load, and only for a couple
        // mid-onboarding, or one whose Stripe can charge but has not yet named
        // the currency it pays out in. These are the states where the answer
        // genuinely may have changed since the page was cached — they have
        // just come back from Stripe and the `account.updated` webhook can be
        // seconds behind them. A couple ready in the wedding's currency, or
        // with no account at all, cost nothing.
        //
        // `claimStripeCheck` is what keeps it to one. This panel is
        // behind a `<Show>`, so every list→settings switch remounts it, and
        // `incomplete` is not a seconds-long state: Stripe can hold an account
        // there for days pending documents. Without the guard, idle tab
        // flipping would spend a Stripe round-trip and a D1 write each time,
        // against the same per-organiser limiter that guards the Connect
        // button the couple actually needs. Coming back from Stripe is a fresh
        // page load, which is exactly when the guard is empty.
        //
        // `canManage` first: the route behind this is owner-only, so for a
        // co-host the call can only ever come back 403. `claimStripeCheck`
        // stays last because it SPENDS the one-shot token — checking it ahead
        // of a gate that refuses would burn the owner's single check of the
        // page load on a request that never happens.
        if (
          props.canManage &&
          s?.stripeConnected &&
          (!s.stripeChargesEnabled || s.moneyGiftsBlockedBy === "stripe_currency_unknown") &&
          claimStripeCheck(props.weddingId)
        ) {
          void refreshStripe(true);
        }
      } catch (err) {
        if (isAuthExpired(err)) return redirectToLogin();
        setLoadError("Could not load the registry settings. Is the API running?");
      } finally {
        setLoading(false);
      }
    })();
  });

  async function save(event: Event): Promise<void> {
    event.preventDefault();
    if (saving() || !props.canEdit) return;
    setSaving(true);
    // Only what the couple changed goes on the wire, with what they saw before
    // they changed it. A field left alone is never sent, so a tab opened an hour
    // ago cannot re-publish a list or restore an address a co-host has since
    // withdrawn; a field someone else HAS changed since is refused by the API
    // rather than overwritten. Nothing changed sends `{}`, which still answers
    // with the row as it stands.
    const now = formValues();
    const from = base();
    const patch: Partial<FormFields> = {};
    const expected: Partial<FormFields> = {};
    for (const field of changedFields()) {
      Object.assign(patch, { [field]: now[field] });
      Object.assign(expected, { [field]: from?.[field] ?? null });
    }
    const payload = Object.keys(patch).length > 0 ? { ...patch, expected } : {};
    try {
      const res = await authFetch(settingsUrl(), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.status === 401) return redirectToLogin();
      const refusal =
        res.status === 409
          ? ((await res.json().catch(() => null)) as {
              error?: string;
              settings?: RegistrySettings;
            } | null)
          : null;
      if (refusal?.error === "settings_changed" && refusal.settings) {
        // A co-host saved one of the same fields since this form was seeded.
        // Show their values for everything the couple did not touch, keep what
        // the couple typed, and make the row as it stands the new base — so
        // saving again is a choice made with the other change in view.
        haptic("reject");
        const current = refusal.settings;
        const typed = new Set(changedFields());
        batch(() => {
          patchCache(current);
          seed(current, typed);
        });
        toast.error(
          "Someone else saved these settings while you had them open, so yours weren’t saved. Their changes are showing now — check yours and save again.",
        );
        return;
      }
      if (res.status === 409) {
        // One of the API's money-gift refusals. Each says what is true rather
        // than "check the fields": nothing in the form is wrong.
        //  - `stripe_not_ready`: the switch below is disabled until Stripe can
        //    charge, so reaching this means the account changed under the page.
        //  - `currency_mismatch`: every gift is charged in the wedding's
        //    currency, and this account would pay it out in another.
        //  - `stripe_currency_unknown`: Stripe has not yet said which currency
        //    the account pays out in. Only an owner may ask it again.
        //  - `payout_holder_absent`: to an owner, the account's holder is no
        //    owner of the wedding now (an editor is sent `stripe_not_ready`).
        haptic("reject");
        setCashGifts(false);
        const code = refusal?.error;
        toast.error(
          code === "payout_holder_absent"
            ? "This Stripe account isn’t held by a current owner of this wedding, so money gifts stay off. Use your own account to take gifts again."
            : code === "currency_mismatch"
              ? "Your Stripe account pays out in a different currency from this wedding, so money gifts stay off."
              : code === "stripe_currency_unknown"
                ? props.canManage
                  ? "Stripe hasn’t told us which currency your account pays out in yet, so money gifts stay off. We’ve asked again — try in a few minutes."
                  : "Stripe hasn’t told us which currency your account pays out in yet, so money gifts stay off. Ask an owner to check the Stripe connection, then try again."
                : "Stripe can’t take a payment for this wedding yet, so money gifts stay off.",
        );
        // The page is out of date about Stripe, and about why guests cannot
        // give money. The refusal carries the row as it stands, which patches
        // both; an owner also asks Stripe again, which only an owner may. Only
        // the settings are patched — NOT `invalidateRegistry`: nothing on this
        // tab re-fetches the whole registry, and a refetch that failed would
        // drop the snapshot and leave the form rendering off `null` — no items,
        // so "add a gift before publishing" over a full list; no settings, so
        // "connect an account" to a connected couple.
        if (refusal?.settings) patchCache(refusal.settings);
        if (props.canManage) void refreshStripe(true);
        return;
      }
      if (!res.ok) {
        haptic("reject");
        toast.error(
          res.status === 403
            ? "You don’t have permission to change these settings. Reload the page to see your current access."
            : "Could not save the settings. Please check the fields and try again.",
        );
        return;
      }
      const body = (await res.json()) as { settings: RegistrySettings };
      patchSettings(body.settings);
      haptic("commit");
      toast.success("Registry settings saved");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      toast.error("Could not save the settings. Is the API running?");
    } finally {
      setSaving(false);
    }
  }

  /**
   * The Connect button. With an account already, back to Stripe to continue it.
   * Without one, first ask which account the owner wants: one they connected on
   * another wedding, or a new one. Only when they have none to offer does the
   * press go straight on to Stripe.
   */
  async function connectStripe(): Promise<void> {
    if (connecting() || !canOpenStripe()) return;
    if (stripeState() !== "none") return openOnboarding();
    setConnecting(true);
    let asked = false;
    try {
      const res = await authFetch(stripeUrl("accounts"));
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        haptic("reject");
        toast.error(
          res.status === 404
            ? "Money gifts aren’t available on this site yet."
            : res.status === 403
              ? "Only the wedding’s owner can connect the account gifts are paid into."
              : "Couldn’t start connecting an account just now. Try again in a moment.",
        );
        return;
      }
      const accounts = reusableAccounts(await res.json().catch(() => null));
      if (accounts.length > 0 || connectsExisting()) {
        batch(() => {
          setChosen("");
          setOffered(accounts);
        });
        // The button that was pressed is gone; the question takes its focus,
        // and a screen reader reads it out.
        questionEl?.focus();
        asked = true;
      }
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      toast.error("Couldn’t start connecting an account just now. Is the API running?");
      return;
    } finally {
      setConnecting(false);
    }
    if (!asked) await openOnboarding();
  }

  /** The account question's action: give this wedding the chosen account, or
   *  go on to Stripe for a new one. Nothing chosen does nothing. */
  async function answerAccountQuestion(): Promise<void> {
    const answer = chosen();
    if (answer === "" || connecting()) return;
    if (answer === NEW_ACCOUNT) return openOnboarding();
    if (answer === EXISTING_ACCOUNT) return openOAuth();
    await reuseAccount(answer);
  }

  /** Drop one offered account, after the API refused it. */
  function dropOffered(fromWeddingId: string): void {
    batch(() => {
      setOffered((list) => list?.filter((a) => a.fromWeddingId !== fromWeddingId) ?? null);
      setChosen("");
    });
  }

  /** Give this wedding the account the owner connected on `fromWeddingId`. */
  async function reuseAccount(fromWeddingId: string): Promise<void> {
    const account = offered()?.find((a) => a.fromWeddingId === fromWeddingId);
    const names = namesInWords(account?.weddingNames ?? []);
    setConnecting(true);
    try {
      const res = await authFetch(stripeUrl("reuse"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromWeddingId }),
      });
      if (res.status === 401) return redirectToLogin();
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        settings?: RegistrySettings;
      } | null;
      if (res.ok && body?.settings) {
        patchCache(body.settings);
        closeQuestion();
        haptic("commit");
        toast.success(`This wedding’s gifts now go to the account you use for ${names}.`);
        return;
      }
      haptic("reject");
      // The page is out of date about this wedding, or about that account.
      if (body?.settings) patchCache(body.settings);
      switch (body?.error) {
        case "stripe_already_connected":
          closeQuestion();
          toast.error(
            "This wedding already has a Stripe account — someone connected it while you were choosing. It’s showing now.",
          );
          return;
        case "stripe_account_not_found":
          dropOffered(fromWeddingId);
          toast.error("That account can’t be used here any more. Choose another, or a new one.");
          return;
        case "stripe_owners_differ":
        case "currency_mismatch":
          dropOffered(fromWeddingId);
          if (account) toast.error(blockedWords({ ...account, blockedBy: body.error }, currency()));
          else toast.error("That account can’t take this wedding’s gifts.");
          return;
        default:
          toast.error(
            res.status === 404
              ? "Money gifts aren’t available on this site yet."
              : res.status === 403
                ? "Only the wedding’s owner can connect the account gifts are paid into."
                : "Couldn’t connect the account just now. Try again in a moment.",
          );
      }
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      toast.error("Couldn’t connect the account just now. Is the API running?");
    } finally {
      setConnecting(false);
    }
  }

  /**
   * Send the owner to sign in at Stripe and choose an account they already
   * have. The API mints a state bound to them and this wedding; cire-api's own
   * callback finishes the connect and brings them back here with a word saying
   * how it went (`lib/stripe-connect-return.ts`).
   */
  async function openOAuth(): Promise<void> {
    setConnecting(true);
    try {
      const res = await authFetch(stripeUrl("oauth"), { method: "POST" });
      if (res.status === 401) return redirectToLogin();
      const body = (await res.json().catch(() => null)) as {
        url?: string;
        error?: string;
        settings?: RegistrySettings;
      } | null;
      if (!res.ok) {
        haptic("reject");
        if (body?.error === "stripe_already_connected" && body.settings) {
          patchCache(body.settings);
          closeQuestion();
          toast.error(
            "This wedding already has a Stripe account — someone connected it while you were choosing. It’s showing now.",
          );
          return;
        }
        toast.error(
          res.status === 404
            ? "Connecting a Stripe account you already have isn’t available on this site yet."
            : res.status === 403
              ? "Only the wedding’s owner can connect the account gifts are paid into."
              : "Couldn’t reach Stripe just now. Try again in a moment.",
        );
        return;
      }
      if (!body?.url || !isStripeConnectUrl(body.url)) {
        haptic("reject");
        toast.error("Couldn’t reach Stripe just now. Try again in a moment.");
        return;
      }
      // Leaving the portal; coming back re-reads the settings.
      invalidateRegistry(props.weddingId);
      window.location.assign(body.url);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      toast.error("Couldn’t reach Stripe just now. Is the API running?");
    } finally {
      setConnecting(false);
    }
  }

  /** Start (or resume) Stripe onboarding, then hand the couple to Stripe. */
  async function openOnboarding(): Promise<void> {
    setConnecting(true);
    try {
      const res = await authFetch(stripeUrl("session"), { method: "POST" });
      if (res.status === 401) return redirectToLogin();
      if (res.status === 404) {
        // The routes are not mounted, which means this deployment has no Stripe
        // configuration at all. Not the couple's problem, and not a fault they
        // can act on — say so plainly.
        haptic("reject");
        toast.error("Money gifts aren’t available on this site yet.");
        return;
      }
      if (!res.ok) {
        haptic("reject");
        // Two 403s: the role gate's, and the account being another owner's —
        // which this page, loaded before someone else connected it, did not
        // know. And a 409 when the wedding's account was connected and
        // retired while this owner's was being made.
        const refusal =
          res.status === 403 || res.status === 409
            ? ((await res.json().catch(() => null)) as { error?: unknown } | null)
            : null;
        if (refusal?.error === "stripe_account_changed") {
          toast.error(
            "This wedding’s Stripe account changed while you were connecting. Check what it shows now, then try again.",
          );
          // The refusal carries no settings: read them, and patch only them.
          const fresh = await readSettings();
          if (fresh) patchCache(fresh);
          return;
        }
        toast.error(
          refusal?.error === "stripe_connector_only"
            ? CONNECTOR_ONLY
            : res.status === 403
              ? "Only the wedding’s owner can connect the account gifts are paid into."
              : "Couldn’t reach Stripe just now. Try again in a moment.",
        );
        // The wedding has an account and it is not this owner's, whatever the
        // page loaded with. Say so until the next read names who connected it,
        // rather than offer the button again. Its holder is not taken to be
        // absent: only the API's own word says that.
        const current = settings();
        if (refusal?.error === "stripe_connector_only" && current) {
          patchCache({
            ...current,
            stripeConnected: true,
            stripeConnectedByOsnProfileId: null,
            payoutHolderAbsent: false,
          });
        }
        return;
      }
      const body = (await res.json()) as { url?: string };
      if (!body.url || !isStripeConnectUrl(body.url)) {
        haptic("reject");
        toast.error("Couldn’t reach Stripe just now. Try again in a moment.");
        return;
      }
      // Leaving the portal. The snapshot is dropped first so coming back
      // re-reads rather than showing the state from before onboarding.
      invalidateRegistry(props.weddingId);
      window.location.assign(body.url);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      toast.error("Couldn’t reach Stripe just now. Is the API running?");
    } finally {
      setConnecting(false);
    }
  }

  /**
   * Ask Stripe what the account can do now.
   *
   * `quiet` is the on-mount call for a couple mid-onboarding: it updates the
   * panel and says nothing, because nobody pressed anything. Pressed by hand,
   * it reports what it found — including "still not ready", which is the answer
   * a couple staring at a disabled switch actually needs, and a payout currency
   * that still keeps guests from giving, which "ready" would hide.
   */
  async function refreshStripe(quiet = false): Promise<void> {
    if (checking() || !props.canManage) return;
    setChecking(true);
    const sentAt = retireSeq;
    try {
      const res = await authFetch(stripeUrl("refresh"), { method: "POST" });
      if (res.status === 401) return redirectToLogin();
      // A retire committed while this was out: what it read may name the
      // retired account, so it says nothing and changes nothing.
      if (sentAt !== retireSeq) return;
      if (!res.ok) {
        if (!quiet) {
          haptic("reject");
          toast.error("Couldn’t reach Stripe just now. Try again in a moment.");
        }
        return;
      }
      const status = (await res.json()) as {
        connected: boolean;
        chargesEnabled: boolean;
        moneyGiftsBlockedBy: MoneyGiftsBlock | null;
        payoutHolderAbsent?: boolean;
      };
      if (sentAt !== retireSeq) return;
      const current = settings();
      if (current) {
        // `patchCache`, never `patchSettings`: this read changes Stripe state
        // the form does not own, and re-seeding would discard whatever the
        // couple has typed since the page loaded. `connected` as well as the
        // charge flag, so an account Stripe has since revoked reads as "connect
        // one" rather than as unfinished onboarding; the reason, which the
        // payout currency Stripe just reported may have changed; and whether
        // a current owner holds the account.
        patchCache({
          ...current,
          stripeConnected: status.connected,
          stripeChargesEnabled: status.chargesEnabled,
          moneyGiftsBlockedBy: status.moneyGiftsBlockedBy,
          payoutHolderAbsent: status.payoutHolderAbsent ?? current.payoutHolderAbsent,
        });
      }
      if (!quiet) {
        const words = stripeCheckWords(status, currency());
        haptic(words.ready ? "commit" : "reject");
        toast.success(words.text);
      }
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      if (!quiet) {
        haptic("reject");
        toast.error("Couldn’t reach Stripe just now. Is the API running?");
      }
    } finally {
      setChecking(false);
    }
  }

  /**
   * The settings as they stand, read again with the whole registry, or `null`
   * when the read failed. Only the settings are used: the snapshot is never
   * dropped from this tab, since a refetch that failed would leave the form
   * rendering from nothing (see the save's refusals).
   */
  async function readSettings(): Promise<RegistrySettings | null> {
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/registry")));
      if (res.status === 401) {
        redirectToLogin();
        return null;
      }
      if (!res.ok) return null;
      const body = (await res.json().catch(() => null)) as RegistrySnapshot | null;
      return body?.settings ?? null;
    } catch (err) {
      if (isAuthExpired(err)) redirectToLogin();
      return null;
    }
  }

  /** What follows a retire, once its dialog has closed. */
  function afterRetire(next: AfterRetire): void {
    if (next === "connect") return void connectStripe();
    if (connectButtonEl?.isConnected) connectButtonEl.focus();
    else statusEl?.focus();
  }

  const hintClass = "font-body text-text-muted text-ui-sm leading-ui-normal";

  /** The status line: what is connected, and whether it can take payments. */
  const statusWords = () =>
    holderAbsent()
      ? HOLDER_ABSENT
      : accountIsTheirOwn() && stripeState() !== "none"
        ? stripeState() === "ready"
          ? accountIsAnotherOwners()
            ? "The Stripe account of the person who connected it can take payments. Gifts go straight to it — we never hold the money. Only they can manage it, in their own Stripe Dashboard."
            : "Your own Stripe account is connected and can take payments. Gifts go straight to it — we never hold the money. Stripe’s fees come out of each gift at your account’s rates, and you handle refunds and disputes in your Stripe Dashboard."
          : accountIsAnotherOwners()
            ? "The Stripe account of the person who connected it can’t take payments yet: Stripe wants something from them. Only they can manage it, in their own Stripe Dashboard."
            : "Your Stripe account is connected but can’t take payments yet. Finish what Stripe asks for in your Stripe Dashboard."
        : stripeState() === "ready"
          ? accountIsAnotherOwners()
            ? "Stripe is connected and can take payments. Gifts go straight to the account of the person who connected it — we never hold the money."
            : "Stripe is connected and can take payments. Gifts go straight to your account — we never hold the money."
          : stripeState() === "incomplete"
            ? accountIsAnotherOwners()
              ? "Stripe has the account but still wants something from the person who connected it before it can take payments."
              : "Stripe has your account but still wants something before it can take payments."
            : props.canManage
              ? "To let guests give money, connect a Stripe account. Gifts go straight to it — we never hold the money. One you connected for another of your weddings can take this one’s gifts too."
              : "To let guests give money, connect a Stripe account. Gifts go straight to it — we never hold the money.";

  return (
    <div class={PANEL_CLASS}>
      <SectionIntro
        title="Gift list settings"
        description="Whether your guests can see the list, what it says at the top, where parcels should go, and whether people can give money instead. Guests only ever see this list after entering their invite code."
      />

      <Show when={loadError()}>
        {(error) => (
          <Notice tone="danger" alert>
            {error()}
          </Notice>
        )}
      </Show>

      <Show when={!loading() && !loadError() && seeded()}>
        <Show when={!props.canEdit}>
          <p class={hintClass}>You can read these settings, but not change them.</p>
        </Show>

        <form class="flex flex-col gap-8" novalidate onSubmit={(event) => void save(event)}>
          {/* ── Visibility ─────────────────────────────────────────────── */}
          {/* The description hangs off the RADIO GROUP, not off the blocked
              radio. A `disabled` radio is out of the tab order and skipped by a
              screen reader in forms mode, so a description on it would be
              unreachable by the one person who needs it; a group description
              is announced on entering the group, and the Draft radio beside it
              is always reachable. Making the radio `aria-disabled` instead
              would let a click flip the DOM's checked state while the signal
              stayed put. The fieldset only disables every control at once: it
              takes no role, so the group's name, the legend, is said once. */}
          <fieldset role="none" class="flex flex-col gap-3 border-0 p-0" disabled={!props.canEdit}>
            <Eyebrow as="legend" id="registry-visibility-label" class="mb-1">
              Visibility
            </Eyebrow>

            <Show when={!canPublish()}>
              <Notice id="registry-publish-blocked" tone="warn">
                Add a gift before publishing. Guests reach the list — and the money-gift option with
                it — only once it is published, so an empty published list is a page with nothing on
                it.
                <Show when={hasFunds()}>{fundsDontCountWords(moneyBlock(), currency())}</Show>
              </Notice>
            </Show>

            <RadioGroup
              box="native"
              name="registry-visibility"
              value={published() ? "published" : "draft"}
              onChange={(value) => setPublished(value === "published")}
              aria-labelledby="registry-visibility-label"
              aria-describedby={canPublish() ? undefined : "registry-publish-blocked"}
            >
              <RadioGroupItem value="draft" label="Draft — only you can see it" />
              <RadioGroupItem
                value="published"
                label="Published — guests with a code can see it"
                disabled={!canPublish() && !published()}
              />
            </RadioGroup>
          </fieldset>

          {/* ── The couple's own words ─────────────────────────────────── */}
          <fieldset class="flex flex-col gap-4 border-0 p-0" disabled={!props.canEdit}>
            <Eyebrow as="legend" class="mb-1">
              What it says
            </Eyebrow>
            <Field
              label="Heading"
              hint="Leave it empty to use “Gift Registry”. The invite’s own heading, if you set one there, wins over this."
            >
              {(field) => (
                <Input
                  size="form"
                  {...field}
                  value={headline()}
                  maxlength={120}
                  autocomplete="off"
                  onInput={(event) => setHeadline(event.currentTarget.value)}
                />
              )}
            </Field>
            <Field
              label="A note above the list"
              hint="“Your presence is the present”, or nothing at all."
            >
              {(field) => (
                <Textarea
                  {...field}
                  rows={3}
                  value={message()}
                  maxlength={1000}
                  onInput={(event) => setMessage(event.currentTarget.value)}
                />
              )}
            </Field>
          </fieldset>

          {/* ── Where parcels go ───────────────────────────────────────── */}
          <fieldset class="flex flex-col gap-4 border-0 p-0" disabled={!props.canEdit}>
            <Eyebrow as="legend" class="mb-1">
              Where to send things
            </Eyebrow>
            <Field
              label="Address"
              hint="Shown only to a household that has reserved something — never to anyone browsing."
            >
              {(field) => (
                <Textarea
                  {...field}
                  rows={3}
                  value={shippingAddress()}
                  maxlength={500}
                  onInput={(event) => setShippingAddress(event.currentTarget.value)}
                />
              )}
            </Field>
            <Field
              label="Hide the address until"
              hint="For “don’t post anything before we’re back”. Leave it empty to show it as soon as someone reserves a gift."
            >
              {(field) => (
                <Input
                  size="form"
                  {...field}
                  type="date"
                  value={shippingVisibleFrom()}
                  onInput={(event) => setShippingVisibleFrom(event.currentTarget.value)}
                />
              )}
            </Field>
          </fieldset>

          {/* ── Money ──────────────────────────────────────────────────── */}
          <fieldset class="flex flex-col gap-3 border-0 p-0">
            <Eyebrow as="legend" class="mb-1">
              Money gifts
            </Eyebrow>

            {/* The site, not the couple or Stripe: the API cannot record a gift
                here, so guests are offered none whatever is set below. A
                standing note, so `info` and no alert. */}
            <Show when={!siteTakesPayments()}>
              <Notice tone="info" data-testid="money-gifts-unavailable">
                Money gifts aren’t available on this site yet, so guests won’t be offered them
                whatever is set here.
              </Notice>
            </Show>

            {/* The payout currency, which only the server can judge: every gift
                is charged in the wedding's, so an account that pays out in
                another — or has not said which — is offered to no guest, with
                the switch on or off. A standing note, so `info` and no alert. */}
            <Show when={moneyBlock() === "currency_mismatch"}>
              <Notice tone="info" data-testid="money-gifts-currency">
                Guests aren’t offered money gifts, cash funds or group gifts: your Stripe account
                pays out in a currency other than {currency()}, the one every gift is charged in.
              </Notice>
            </Show>
            <Show when={moneyBlock() === "stripe_currency_unknown"}>
              <Notice tone="info" data-testid="money-gifts-currency">
                Guests aren’t offered money gifts, cash funds or group gifts until Stripe says which
                currency your account pays out in.{" "}
                {props.canManage
                  ? "Check again to ask it."
                  : "Ask an owner to check the Stripe connection."}
              </Notice>
            </Show>

            {/* An owner who did not connect the account is not told it is
                theirs: it carries the identity and bank of whoever connected it.
                An account no current owner holds closed money gifts without
                anyone here doing anything, and only an owner can act on it, so
                its line is a `warn` note: a standing one, so no alert. */}
            <Show
              when={holderAbsent()}
              fallback={
                <p
                  ref={statusEl}
                  id="stripe-status"
                  tabindex="-1"
                  class={hintClass}
                  data-testid="stripe-status"
                >
                  {statusWords()}
                </p>
              }
            >
              <Notice tone="warn">
                <p ref={statusEl} id="stripe-status" tabindex="-1" data-testid="stripe-status">
                  {statusWords()}
                </p>
              </Notice>
            </Show>

            {/* The account question, after an owner with accounts on other
                weddings pressed Connect. Nothing is chosen for them. An account
                that cannot take this wedding's gifts is a line, not a disabled
                radio, whose words a screen reader in forms mode would skip. */}
            <Show when={stripeState() === "none" ? offered() : null}>
              {(accounts) => (
                <fieldset
                  ref={questionEl}
                  tabindex="-1"
                  aria-labelledby="stripe-account-choice-label"
                  class="flex min-w-0 flex-col gap-3 border-0 p-0"
                  data-testid="stripe-account-choice"
                >
                  <p
                    id="stripe-account-choice-label"
                    class="font-body text-text text-ui-sm leading-ui-normal"
                  >
                    Which Stripe account should take this wedding’s gifts?
                  </p>
                  <RadioGroup
                    box="native"
                    orientation="vertical"
                    name="stripe-account"
                    value={chosen()}
                    onChange={setChosen}
                    aria-labelledby="stripe-account-choice-label"
                  >
                    <For each={accounts().filter((a) => a.blockedBy === null)}>
                      {(account) => (
                        <RadioGroupItem
                          value={account.fromWeddingId}
                          label={
                            <>
                              The account you use for {namesInWords(account.weddingNames)}
                              <span class={`block ${hintClass}`}>
                                {reusableStateWords(account)}
                              </span>
                            </>
                          }
                        />
                      )}
                    </For>
                    <RadioGroupItem
                      value={NEW_ACCOUNT}
                      label={
                        <>
                          A new account for this wedding
                          <span class={`block ${hintClass}`}>
                            Stripe asks for your identity and bank details.
                          </span>
                        </>
                      }
                    />
                    <Show when={connectsExisting()}>
                      <RadioGroupItem
                        value={EXISTING_ACCOUNT}
                        label={
                          <>
                            Connect a Stripe account you already have
                            <span class={`block ${hintClass}`}>{EXISTING_ACCOUNT_TERMS}</span>
                          </>
                        }
                      />
                    </Show>
                  </RadioGroup>
                  <For each={accounts().filter((a) => a.blockedBy !== null)}>
                    {(account) => <p class={hintClass}>{blockedWords(account, currency())}</p>}
                  </For>
                  <div class="flex flex-wrap items-center gap-3">
                    {/* `aria-disabled` until something is chosen, so the reason
                        stays reachable; `answerAccountQuestion` refuses too. */}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={connecting()}
                      aria-disabled={chosen() === "" ? "true" : undefined}
                      aria-describedby={chosen() === "" ? "stripe-account-choose" : undefined}
                      onClick={() => void answerAccountQuestion()}
                    >
                      {connecting()
                        ? "Connecting…"
                        : chosen() === ""
                          ? "Continue"
                          : chosen() === NEW_ACCOUNT || chosen() === EXISTING_ACCOUNT
                            ? "Continue to Stripe"
                            : "Use this account"}
                    </Button>
                    <Button
                      type="button"
                      variant="quiet"
                      disabled={connecting()}
                      onClick={closeQuestion}
                    >
                      Cancel
                    </Button>
                  </div>
                  <Show when={chosen() === ""}>
                    <p id="stripe-account-choose" class={hintClass}>
                      Choose an account first.
                    </p>
                  </Show>
                </fieldset>
              )}
            </Show>

            {/* While the account question is open its own buttons stand in for these. */}
            <Show when={!(stripeState() === "none" && offered() !== null)}>
              <div class="flex flex-wrap items-center gap-3">
                {/* Not `disabled` for an editor, or for an owner who did not
                  connect the account: the whole point of showing this panel to
                  them is that they read WHY it is not theirs, and a disabled
                  button takes its description out of reach. It stays focusable
                  and `connectStripe` refuses on `canOpenStripe`, as does the
                  route behind it. `connecting()` is a passing state with
                  nothing to explain, so that one stays `disabled`. */}
                {/* Their own Stripe account has no onboarding of cire's: the person
                  who connected it runs it in their own Dashboard, a page on
                  Stripe's site, so this is a link, not a button. Anyone else
                  is told whose it is below. An account no current owner holds
                  is no one's to continue, so it draws neither. */}
                <Show when={!holderAbsent()}>
                  <Show
                    when={accountIsTheirOwn() && stripeState() !== "none"}
                    fallback={
                      <Button
                        ref={connectButtonEl}
                        type="button"
                        variant="outline"
                        disabled={connecting()}
                        aria-disabled={canOpenStripe() ? undefined : "true"}
                        aria-describedby={canOpenStripe() ? undefined : stripeReasonId()}
                        onClick={() => void connectStripe()}
                      >
                        {connecting()
                          ? "Opening Stripe…"
                          : stripeState() === "none"
                            ? "Connect an account"
                            : "Continue on Stripe"}
                      </Button>
                    }
                  >
                    <Show when={canOpenStripe()}>
                      <a
                        href={STRIPE_DASHBOARD_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        class={buttonClass({ variant: "outline" })}
                        data-testid="stripe-dashboard-link"
                      >
                        Open your Stripe Dashboard
                        <span class="sr-only"> (opens in a new tab)</span>
                      </a>
                    </Show>
                  </Show>
                </Show>
                {/* Changing whose account it is: kept mounted for an owner
                  whatever the account, so a dialog whose retire has just
                  cleared it still closes as it should. */}
                <Show when={props.canManage}>
                  <PayoutAccountActions
                    weddingId={props.weddingId}
                    mode={payoutMode()}
                    holderId={settings()?.stripeConnectedByOsnProfileId ?? null}
                    generation={settings()?.stripeAccountGeneration ?? null}
                    busy={checking() || connecting()}
                    onSettings={patchCache}
                    onRetired={() => {
                      retireSeq += 1;
                    }}
                    onNext={afterRetire}
                    readSettings={readSettings}
                  />
                </Show>
                <Show when={stripeState() !== "none"}>
                  {/* Same owner-only route as its neighbour, so the same gate and
                    the same reason. Ungated, a co-host pressing it met "Couldn't
                    reach Stripe just now" — a 403 dressed up as an outage,
                    which is an answer to a question they did not ask. */}
                  <Button
                    type="button"
                    variant="quiet"
                    disabled={checking()}
                    aria-disabled={props.canManage ? undefined : "true"}
                    aria-describedby={props.canManage ? undefined : "stripe-owner-only"}
                    onClick={() => void refreshStripe()}
                  >
                    {checking() ? "Checking…" : "Check again"}
                  </Button>
                </Show>
              </div>
            </Show>

            <Show when={!props.canManage}>
              <p id="stripe-owner-only" class={hintClass} data-testid="stripe-owner-only">
                Only the wedding’s owner can connect the account gifts are paid into.
              </p>
            </Show>
            {/* Their own account draws no disabled button for this to describe:
                the status line above already says whose it is. */}
            <Show
              when={props.canManage && !canOpenStripe() && !accountIsTheirOwn() && !holderAbsent()}
            >
              <p id="stripe-connector-only" class={hintClass} data-testid="stripe-connector-only">
                {CONNECTOR_ONLY}
              </p>
            </Show>

            <Checkbox
              box="native"
              class="mt-1"
              checked={cashGifts()}
              disabled={cashGiftsLocked()}
              onChange={setCashGifts}
              label="Let guests give money"
              description={
                // Saved on, it says when guests get the option, not that the
                // switch will become available: it already is, to turn off.
                <Show
                  when={holderAbsent()}
                  fallback={
                    <Show when={stripeState() !== "ready"}>
                      {settings()?.cashGiftsEnabled === true
                        ? "Guests are offered money once Stripe can take payments."
                        : "Available once Stripe can take payments."}
                    </Show>
                  }
                >
                  {settings()?.cashGiftsEnabled === true
                    ? "Guests are offered money once an owner connects an account of their own."
                    : "Available once an owner connects an account of their own."}
                </Show>
              }
            />
          </fieldset>

          <Show when={props.canEdit}>
            <div>
              <Button type="submit" variant="primary" disabled={saving()}>
                {saving() ? "Saving…" : "Save settings"}
              </Button>
            </div>
          </Show>
        </form>
      </Show>
    </div>
  );
}
