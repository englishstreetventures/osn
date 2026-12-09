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
import { batch, createMemo, createSignal, For, onMount, Show } from "solid-js";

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

type StripeState = "none" | "incomplete" | "ready";

interface ReusableAccount {
  fromWeddingId: string;
  weddingNames: string[];
  chargesEnabled: boolean;
  currencyKnown: boolean;
  blockedBy: "currency_mismatch" | "stripe_owners_differ" | null;
}

const NEW_ACCOUNT = "new";
const EXISTING_ACCOUNT = "existing";

const STRIPE_DASHBOARD_URL = "https://dashboard.stripe.com/";

const EXISTING_ACCOUNT_TERMS =
  "You sign in to Stripe and choose the account. Gifts are charged on it as your own sales: Stripe’s fees come out of each gift at your account’s rates, and refunds and disputes are yours to handle in your Stripe Dashboard.";

function reusableAccounts(body: unknown): ReusableAccount[] {
  const list = (body as { accounts?: unknown } | null)?.accounts;
  return Array.isArray(list) ? (list as ReusableAccount[]) : [];
}

function namesInWords(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
}

function reusableStateWords(account: ReusableAccount): string {
  if (!account.chargesEnabled) return "Stripe still wants something before it can take payments.";
  if (!account.currencyKnown) return "Stripe hasn’t said which currency it pays out in yet.";
  return "Stripe can take payments on it.";
}

function blockedWords(account: ReusableAccount, currency: string): string {
  const names = namesInWords(account.weddingNames);
  return account.blockedBy === "currency_mismatch"
    ? `The account you use for ${names} pays out in a currency other than ${currency}, the one this wedding’s gifts are charged in, so it can’t take them.`
    : `The account you use for ${names} can’t be used here: this wedding has an owner who isn’t an owner of ${names}.`;
}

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

const textOrNull = (value: string): string | null => (value.trim() === "" ? null : value.trim());

function isStripeConnectUrl(raw: string): boolean {
  try {
    return new URL(raw).origin === "https://connect.stripe.com";
  } catch {
    return false;
  }
}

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

const CONNECTOR_ONLY =
  "Only the person who connected this Stripe account can continue its setup or change it.";

interface StripeCheckWords {
  ready: boolean;
  text: string;
}

const HOLDER_ABSENT =
  "Guests can’t give money right now. This Stripe account isn’t held by a current owner of this wedding, so gifts would be paid to someone who no longer runs it. Use your own account to take gifts again, or leave money gifts off.";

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
  const [offered, setOffered] = createSignal<ReusableAccount[] | null>(null);
  const [chosen, setChosen] = createSignal("");
  let questionEl: HTMLFieldSetElement | undefined;
  let connectButtonEl: HTMLButtonElement | undefined;
  let statusEl: HTMLParagraphElement | undefined;
  function closeQuestion(): void {
    batch(() => {
      setConnecting(false);
      setOffered(null);
      setChosen("");
    });
    if (connectButtonEl?.isConnected) connectButtonEl.focus();
    else statusEl?.focus();
  }
  const [checking, setChecking] = createSignal(false);
  const [seeded, setSeeded] = createSignal(false);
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
  const siteTakesPayments = () => snapshot()?.takesPayments === true;
  const connectsExisting = () => snapshot()?.connectsExistingStripe === true;
  const accountIsTheirOwn = () => settings()?.stripeAccountType === "standard";
  const moneyBlock = () => settings()?.moneyGiftsBlockedBy;
  const currency = () => snapshot()?.currency ?? "AUD";
  const canPublish = createMemo(() => {
    const fundsShow = moneyBlock() === null;
    return (snapshot()?.items ?? []).some((it) => it.kind !== "cash_fund" || fundsShow);
  });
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

  const holderAbsent = () =>
    props.canManage === true && stripeState() !== "none" && settings()?.payoutHolderAbsent === true;

  const payoutMode = (): PayoutAccountMode | null => {
    if (!props.canManage || stripeState() === "none") return null;
    if (holderAbsent()) return "absent";
    return canOpenStripe() ? "holder" : "other";
  };

  let retireSeq = 0;

  const canOpenStripe = () => {
    if (!props.canManage) return false;
    if (stripeState() === "none") return true;
    const me = activeProfileId();
    return me !== null && settings()?.stripeConnectedByOsnProfileId === me;
  };
  const accountIsAnotherOwners = () => props.canManage === true && !canOpenStripe();
  const stripeReasonId = () => (props.canManage ? "stripe-connector-only" : "stripe-owner-only");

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

  function changedFields(): (keyof FormFields)[] {
    const from = base();
    if (!from) return [];
    const now = formValues();
    return FORM_FIELDS.filter((field) => now[field] !== (from[field] ?? null));
  }

  function patchCache(next: RegistrySettings): void {
    const current = snapshot();
    if (!current) return;
    setCachedRegistry(props.weddingId, { ...current, settings: next } as RegistrySnapshot);
  }

  function patchSettings(next: RegistrySettings): void {
    batch(() => {
      patchCache(next);
      seed(next);
    });
  }

  onMount(() => {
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

  async function answerAccountQuestion(): Promise<void> {
    const answer = chosen();
    if (answer === "" || connecting()) return;
    if (answer === NEW_ACCOUNT) return openOnboarding();
    if (answer === EXISTING_ACCOUNT) return openOAuth();
    await reuseAccount(answer);
  }

  function dropOffered(fromWeddingId: string): void {
    batch(() => {
      setOffered((list) => list?.filter((a) => a.fromWeddingId !== fromWeddingId) ?? null);
      setChosen("");
    });
  }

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

  async function openOnboarding(): Promise<void> {
    setConnecting(true);
    try {
      const res = await authFetch(stripeUrl("session"), { method: "POST" });
      if (res.status === 401) return redirectToLogin();
      if (res.status === 404) {
        haptic("reject");
        toast.error("Money gifts aren’t available on this site yet.");
        return;
      }
      if (!res.ok) {
        haptic("reject");
        const refusal =
          res.status === 403 || res.status === 409
            ? ((await res.json().catch(() => null)) as { error?: unknown } | null)
            : null;
        if (refusal?.error === "stripe_account_changed") {
          toast.error(
            "This wedding’s Stripe account changed while you were connecting. Check what it shows now, then try again.",
          );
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

  async function refreshStripe(quiet = false): Promise<void> {
    if (checking() || !props.canManage) return;
    setChecking(true);
    const sentAt = retireSeq;
    try {
      const res = await authFetch(stripeUrl("refresh"), { method: "POST" });
      if (res.status === 401) return redirectToLogin();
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

  function afterRetire(next: AfterRetire): void {
    if (next === "connect") return void connectStripe();
    if (connectButtonEl?.isConnected) connectButtonEl.focus();
    else statusEl?.focus();
  }

  const hintClass = "font-body text-text-muted text-ui-sm leading-ui-normal";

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

        <form class="flex flex-col gap-8" noValidate onSubmit={(event) => void save(event)}>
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
                  maxLength={120}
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
                  maxLength={1000}
                  onInput={(event) => setMessage(event.currentTarget.value)}
                />
              )}
            </Field>
          </fieldset>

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
                  maxLength={500}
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

          <fieldset class="flex flex-col gap-3 border-0 p-0">
            <Eyebrow as="legend" class="mb-1">
              Money gifts
            </Eyebrow>

            <Show when={!siteTakesPayments()}>
              <Notice tone="info" data-testid="money-gifts-unavailable">
                Money gifts aren’t available on this site yet, so guests won’t be offered them
                whatever is set here.
              </Notice>
            </Show>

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

            <Show when={!(stripeState() === "none" && offered() !== null)}>
              <div class="flex flex-wrap items-center gap-3">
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
