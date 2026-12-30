import Button, { proseLinkClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import Loading from "@cire/ui/loading";
import { LEGAL_ENTITY } from "@shared/legal";
import { useAuth } from "@shared/rp-auth/solid";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice, type NoticeTone } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import {
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
} from "solid-js";

import {
  beginRemovalConfirmation,
  type GuestPlan,
  loadGuestPlan,
  loadRemovalPlan,
  type RemovalAction,
  RemovalError,
  type RemovalFailure,
  type RemovalPlan,
  type RemovalRole,
  type RemovalWedding,
  removeCireData,
  removeGuestLinks,
} from "../lib/account-removal";
import { isAuthExpired, navigateTo, redirectToLogin } from "../lib/api";
import { serializeRoute } from "../lib/dashboard-route";
import { followInApp, type InAppLink } from "../lib/link-click";
import {
  forgetRemoval,
  keepAnswers,
  keptAnswers,
  keptCode,
  type KeptAnswers,
} from "../lib/removal-storage";
import { haptic } from "../lib/touch-feedback";
import HollowWait from "./HollowWait";

type Phase =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly reason: RemovalFailure }
  | { readonly kind: "ready" }
  | { readonly kind: "leaving" }
  | { readonly kind: "removing"; readonly rounds: number; readonly waiting: boolean };

type GuestPhase = "ready" | "leaving" | "removing" | "done";

interface Line {
  readonly kind: "missing" | "changed" | "expired" | "failure" | "held";
  readonly tone: NoticeTone;
  readonly text: string;
}

/** Where a wedding's link from this screen goes: its download, its co-hosts, or Money gifts. */
export type RemovalPlace = "export" | "hosts" | "money";

const LIMIT_WAIT_MS = 60_000;

const MAX_ROUNDS = 400;

const ROLE_WORD = {
  owner: "an owner",
  editor: "an editor",
  viewer: "a viewer",
  helper: "a helper",
} as const satisfies Record<RemovalRole, string>;

const LOAD_FAILURE = {
  confirmation_required: "Cire couldn't load your weddings. Try again.",
  account_unavailable: "Cire couldn't load your weddings. Try again.",
  unavailable:
    "Cire can't reach Musubi right now, so it can't check your weddings. Try again in a few minutes.",
  limit: "Too many tries for now. Wait a minute, then try again.",
  server: "Cire couldn't load your weddings. Try again.",
  network: "Couldn't reach Cire. Check your connection and try again.",
} as const satisfies Record<RemovalFailure, string>;

const ACTION_FAILURE = {
  confirmation_required:
    "Your confirmation from Musubi has run out, or this browser can't use it. Confirm on Musubi again.",
  account_unavailable: "Your Musubi account is set to be deleted, so it can't confirm this.",
  unavailable: "Cire can't reach Musubi right now. Try again in a few minutes.",
  limit: "Too many tries for now. Wait a minute, then try again.",
  server: "Cire couldn't finish this. Try again.",
  network: "Couldn't reach Cire. Check your connection and try again.",
} as const satisfies Record<RemovalFailure, string>;

const PARTLY_DONE = "Part of your data is removed already.";

const BOTH_PARTS = {
  first:
    "Keep your Musubi account and remove your Cire data as a guest, as a host, or both. Each part says what goes. Confirm on Musubi before either removes anything.",
  confirmed:
    "Confirmed on Musubi, so both lists cover every profile of your account. Remove your data as a guest, as a host, or both, within 5 minutes of confirming.",
} as const;

const failureOf = (err: unknown): RemovalFailure =>
  err instanceof RemovalError ? err.reason : "server";

function soleRowsOf(plan: RemovalPlan): RemovalWedding[] {
  if (plan.openActions.some((action) => action.weddingId === null)) return [];
  const named = new Set(plan.openActions.map((action) => action.weddingId));
  return plan.weddings.filter((w) => !w.deleted && w.soleOwner && named.has(w.weddingId));
}

function unlistedOf(plan: RemovalPlan): RemovalAction[] {
  const rows = new Set(soleRowsOf(plan).map((w) => w.weddingId));
  return plan.openActions.filter(
    (action) => action.weddingId === null || !rows.has(action.weddingId),
  );
}

function offersEverything(plan: RemovalPlan): boolean {
  return unlistedOf(plan).length > 0 || soleRowsOf(plan).length >= 2;
}

const textClass = "font-body text-text text-ui-sm leading-ui-normal";
const hintClass = "font-body text-text-muted text-ui-sm leading-ui-normal";
const nameClass = "font-display text-text text-ui-md leading-ui-tight font-light wrap-anywhere";
const wrapsClass = "max-w-full whitespace-normal";
const sectionClass = "font-display text-text text-ui-md leading-ui-tight font-light";
const LIVE_ROW = `${cardClass({ padding: "sm" })} gap-2`;
const GONE_ROW = `${cardClass({ padding: "sm", fill: "none" })} gap-2`;

const SIGNED_IN_HINT =
  "The weddings of the profile you're signed in with. Once you confirm on Musubi, this lists every profile of your account.";

const SAMPLE_WEDDINGS: readonly RemovalWedding[] = ["Ada and Kit", "Bea and Sam"].map((name) => ({
  weddingId: name,
  name,
  role: "owner",
  soleOwner: false,
  deleted: false,
}));

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export interface RemoveCireDataProps {
  /** The code Musubi sent the person back with, read from the address on load. */
  code?: string;
  /**
   * Whether the signed-in profile can open this wedding's dashboard; undefined
   * while the list that says so has not loaded. Only `false` means another
   * profile of the account holds the seat.
   */
  canOpen: (weddingId: string) => boolean | undefined;
  /** Reads that list again. Given only while its last read failed. */
  onRetryList?: () => Promise<void>;
  /**
   * Whether it can open this wedding's Money gifts: the registry comes with
   * Gold, and below it the dashboard opens the overview instead. `canOpen`
   * when not given.
   */
  canOpenMoney?: (weddingId: string) => boolean;
  /** Opens a wedding's download, co-hosts or Money gifts, through the dashboard's own navigation. */
  onOpen: (weddingId: string, place: RemovalPlace) => void;
  /** The person kept their data: back to the wedding list. */
  onCancel: () => void;
  /** Everything is removed; the person's Cire sessions are gone. */
  onDone: () => void;
}

/**
 * "Remove my Cire data": a host leaves Cire and keeps their Musubi account.
 * A person whose account is linked to guest seats sees a guest part first,
 * with its own button, which removes those links and the "signed in" note on
 * the replies the seats sent, and nothing of the host's: one 5-minute
 * confirmation covers removing guest links and then host data in the same
 * session, while completing host removal clears the confirmation cookie.
 *
 * The screen lists every wedding the person holds a seat on and what removal
 * does to each, takes an answer for each wedding they alone own, sends them to
 * Musubi to confirm it is them, and on their return, with the code Musubi
 * sent, lists every profile of their account and removes. The person's
 * answers and the code wait in `sessionStorage` while they are away
 * (`lib/removal-storage.ts`), so the trip to Musubi, a reload, or a visit to a
 * wedding's settings to add an owner loses nothing.
 *
 * One state at a time (`Phase`), and one line about the whole screen under
 * the list, beside the buttons the person pressed: an answer missing, the list
 * changed under them, the confirmation run out, a failure. Every state arrives
 * at once (DESIGN.md §7, Remove my Cire data).
 *
 * A wedding whose Stripe account the person holds, beside another owner,
 * says to hand it over in Money gifts first: the API refuses the removal
 * until then (409 `holds_payout_account`). Once confirmed, the list covers
 * every profile of the account, as the removal's own check does, so a press
 * with such a wedding listed is refused here and the row marked. Before then
 * the list holds one profile, and another profile of the same account may be
 * that other owner, so step one only says so.
 *
 * A wedding another profile holds cannot be opened from here, so its row says
 * to write to us, and why, before the data is removed. A row is called that
 * only once the list behind `canOpen` has loaded without it: when that list
 * failed, the screen says so over the rows and offers it again.
 */
export default function RemoveCireData(props: RemoveCireDataProps) {
  const { authFetch } = useAuth();
  const ids = { what: createUniqueId(), weddings: createUniqueId(), guest: createUniqueId() };

  const [code, setCode] = createSignal<string | null>(props.code ?? keptCode());
  const [plan, setPlan] = createSignal<RemovalPlan | null>(null);
  const [phase, setPhase] = createSignal<Phase>({ kind: "loading" });
  const [answered, setAnswered] = createSignal<ReadonlySet<string>>(new Set());
  const [everything, setEverything] = createSignal(false);
  const [marks, setMarks] = createSignal<ReadonlySet<string>>(new Set());
  const [heldMarks, setHeldMarks] = createSignal<ReadonlySet<string>>(new Set());
  const [line, setLine] = createSignal<Line | null>(null);
  const [guest, setGuest] = createSignal<GuestPlan | null>(null);
  const [guestPhase, setGuestPhase] = createSignal<GuestPhase>("ready");
  const [guestLine, setGuestLine] = createSignal<Line | null>(null);

  let root: HTMLDivElement | undefined;
  let guestHeading: HTMLHeadingElement | undefined;
  let disposed = false;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    disposed = true;
    if (waitTimer !== undefined) clearTimeout(waitTimer);
  });

  const confirmed = () => plan()?.confirmed === true && code() !== null;
  const actions = () => plan()?.openActions ?? [];
  const weddings = () => plan()?.weddings ?? [];
  const busy = () =>
    phase().kind === "leaving" ||
    phase().kind === "removing" ||
    guestPhase() === "leaving" ||
    guestPhase() === "removing";

  const guestRows = () => guest()?.weddings ?? [];
  const guestMore = () => guest()?.more ?? 0;
  const guestDone = () => guestPhase() === "done";
  const hasGuest = () => guestRows().length > 0 || guestMore() > 0 || guestDone();
  const guestConfirmed = () => guest()?.confirmed === true && code() !== null;
  const loadFailure = (): RemovalFailure | null => {
    const current = phase();
    return current.kind === "failed" ? current.reason : null;
  };

  const many = () => actions().some((action) => action.weddingId === null);
  const actionFor = (weddingId: string): RemovalAction | undefined =>
    actions().find((action) => action.weddingId === weddingId);

  const soleRows = createMemo(() => {
    const p = plan();
    return p ? soleRowsOf(p) : [];
  });
  const ownRows = createMemo(() =>
    many() ? weddings().filter((w) => !w.deleted && w.role === "owner") : [],
  );
  const leaveRows = createMemo(() =>
    weddings().filter((w) => !w.deleted && !soleRows().includes(w) && !ownRows().includes(w)),
  );
  const deletedRows = createMemo(() => weddings().filter((w) => w.deleted));
  const heldRows = () => weddings().filter((w) => !w.deleted && w.payoutHolder === true);

  const unlisted = createMemo(() => {
    const p = plan();
    return p ? unlistedOf(p) : [];
  });
  const showEverything = () => {
    const p = plan();
    return p !== null && offersEverything(p);
  };

  const missing = (): string[] =>
    everything()
      ? []
      : actions()
          .filter((a) => !answered().has(a.id))
          .map((a) => a.id);
  const everythingMarked = () => unlisted().some((action) => marks().has(action.id));

  function keep(answers: ReadonlySet<string>, all: boolean) {
    keepAnswers({ answered: [...answers], deleteEverything: all });
  }

  function answer(actionId: string, yes: boolean) {
    let next!: Set<string>;
    setAnswered((current) => {
      next = new Set(current);
      if (yes) next.add(actionId);
      else next.delete(actionId);
      return next;
    });
    clearMark(actionId);
    keep(next, everything());
  }

  function answerEverything(yes: boolean) {
    setEverything(yes);
    if (yes) setMarks(new Set<string>());
    if (yes && line()?.kind === "missing") setLine(null);
    keep(answered(), yes);
  }

  function clearMark(actionId: string) {
    if (!marks().has(actionId)) return;
    const next = new Set(marks());
    next.delete(actionId);
    setMarks(next);
    if (next.size === 0 && line()?.kind === "missing") setLine(null);
  }

  function markMissing(kind: "missing" | "changed"): boolean {
    flush();
    const open = missing();
    if (open.length === 0) return false;
    setMarks(new Set(open));
    setLine(
      kind === "missing"
        ? { kind, tone: "danger", text: "Answer for each wedding marked above." }
        : {
            kind,
            tone: "warn",
            text: "Your weddings changed since you looked. Answer for each wedding marked above.",
          },
    );
    queueMicrotask(() =>
      root?.querySelector<HTMLInputElement>("[data-removal-marked] input:not([disabled])")?.focus(),
    );
    return true;
  }

  function show(next: RemovalPlan, restore: KeptAnswers | null) {
    const open = new Set(next.openActions.map((action) => action.id));
    const offered = offersEverything(next);
    const answers = restore ? new Set(restore.answered.filter((id) => open.has(id))) : answered();
    const before = everything();
    const all = offered && (restore ? restore.deleteEverything : before);
    setPlan(next);
    setAnswered(answers);
    setEverything(all);
    setMarks((current) => new Set([...current].filter((id) => open.has(id))));
    if (restore || all !== before) {
      keep(answers, all);
    }
  }

  function dropCode() {
    forgetRemoval();
    keep(answered(), everything());
    setCode(null);
    flush();
  }

  async function load(restore: KeptAnswers | null) {
    setPhase({ kind: "loading" });
    const asked = code();
    try {
      const [next, nextGuest] = await Promise.all([
        loadRemovalPlan(authFetch, asked ?? undefined),
        loadGuestPlan(authFetch, asked ?? undefined),
      ]);
      if (disposed) return;
      setGuest(nextGuest);
      if (asked !== null && !next.confirmed) {
        dropCode();
        if (line() === null) {
          setLine({ kind: "expired", tone: "warn", text: ACTION_FAILURE.confirmation_required });
        }
      }
      show(next, restore);
      setPhase({ kind: "ready" });
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      if (!disposed) setPhase({ kind: "failed", reason: failureOf(err) });
    }
  }

  onSettled(() => {
    void load(keptAnswers());
  });

  async function leaveForMusubi(): Promise<RemovalFailure | null> {
    keep(answered(), everything());
    try {
      const url = await beginRemovalConfirmation(authFetch);
      if (disposed) return null;
      if (!/^https?:\/\//i.test(url)) throw new RemovalError("server");
      navigateTo(url);
      return null;
    } catch (err) {
      if (isAuthExpired(err)) {
        redirectToLogin();
        return null;
      }
      if (disposed) return null;
      haptic("reject");
      return failureOf(err);
    }
  }

  async function toMusubi() {
    if (phase().kind !== "ready" || busy()) return;
    if (markMissing("missing")) return haptic("reject");
    setLine(null);
    setPhase({ kind: "leaving" });
    const failed = await leaveForMusubi();
    if (failed === null) return;
    setPhase({ kind: "ready" });
    setLine({ kind: "failure", tone: "danger", text: ACTION_FAILURE[failed] });
  }

  async function guestToMusubi() {
    if (phase().kind !== "ready" || busy()) return;
    setGuestLine(null);
    setGuestPhase("leaving");
    const failed = await leaveForMusubi();
    if (failed === null) return;
    setGuestPhase("ready");
    setGuestLine({ kind: "failure", tone: "danger", text: ACTION_FAILURE[failed] });
  }

  async function removeGuest() {
    const current = code();
    if (phase().kind !== "ready" || busy() || current === null) return;
    setGuestLine(null);
    setGuestPhase("removing");
    try {
      await removeGuestLinks(authFetch, current);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      if (disposed) return;
      haptic("reject");
      const reason = failureOf(err);
      const expired = reason === "confirmation_required";
      setGuestPhase("ready");
      setGuestLine({
        kind: expired ? "expired" : "failure",
        tone: expired ? "warn" : "danger",
        text: ACTION_FAILURE[reason],
      });
      if (expired) dropCode();
      if (expired) void load(keptAnswers());
      return;
    }
    if (disposed) return;
    haptic("commit");
    setGuestPhase("done");
    queueMicrotask(() => guestHeading?.focus());
  }

  function wait(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      waitTimer = setTimeout(() => {
        waitTimer = undefined;
        resolve(!disposed);
      }, ms);
    });
  }

  function markHeld(): void {
    const held = heldRows();
    setHeldMarks(new Set(held.map((w) => w.weddingId)));
    if (held.length === 0) return;
    queueMicrotask(() => {
      const note = root?.querySelector<HTMLElement>("[data-removal-held] [data-held-note]");
      (note?.querySelector<HTMLElement>("a") ?? note)?.focus();
    });
  }

  async function remove() {
    const current = code();
    if (phase().kind !== "ready" || busy() || current === null) return;
    if (markMissing("missing")) return haptic("reject");
    setLine(null);
    setHeldMarks(new Set<string>());
    let rounds = 0;
    setPhase({ kind: "removing", rounds, waiting: false });
    // oxlint-disable no-await-in-loop
    while (rounds <= MAX_ROUNDS) {
      let outcome: Awaited<ReturnType<typeof removeCireData>>;
      try {
        outcome = await removeCireData(authFetch, {
          code: current,
          answered: [...answered()],
          deleteEverything: everything(),
        });
      } catch (err) {
        if (isAuthExpired(err)) return redirectToLogin();
        if (disposed) return;
        const reason = failureOf(err);
        if (reason === "limit" && rounds > 0) {
          setPhase({ kind: "removing", rounds, waiting: true });
          if (!(await wait(LIMIT_WAIT_MS))) return;
          setPhase({ kind: "removing", rounds, waiting: false });
          continue;
        }
        haptic("reject");
        return stopped(reason, rounds);
      }
      if (disposed) return;
      if (outcome.status === "done") {
        forgetRemoval();
        haptic("commit");
        return props.onDone();
      }
      if (outcome.status === "not_finished") {
        rounds += 1;
        setPhase({ kind: "removing", rounds, waiting: false });
        continue;
      }
      if (outcome.status === "holds_payout_account") {
        haptic("reject");
        const partly = rounds > 0 ? `${PARTLY_DONE} ` : "";
        setLine({ kind: "held", tone: "danger", text: `${partly}${outcome.message}` });
        await load(null);
        if (!disposed) markHeld();
        return;
      }
      const fresh = outcome;
      haptic("reject");
      show(
        {
          weddings: fresh.weddings,
          more: fresh.more,
          openActions: fresh.openActions,
          confirmed: true,
        },
        null,
      );
      setPhase({ kind: "ready" });
      markMissing("changed");
      return;
    }
    // oxlint-enable no-await-in-loop
    return stopped("server", rounds);
  }

  function stopped(reason: RemovalFailure, rounds: number) {
    const partly = rounds > 0 ? `${PARTLY_DONE} ` : "";
    setLine({
      kind: reason === "confirmation_required" ? "expired" : "failure",
      tone: reason === "confirmation_required" ? "warn" : "danger",
      text: `${partly}${ACTION_FAILURE[reason]}`,
    });
    if (reason === "confirmation_required") {
      dropCode();
      return void load(null);
    }
    if (rounds > 0) return void load(null);
    setPhase({ kind: "ready" });
  }

  function cancel() {
    if (busy()) return;
    forgetRemoval();
    props.onCancel();
  }

  const listFailed = () =>
    props.onRetryList !== undefined &&
    (soleRows().length > 0 || ownRows().length > 0 || heldRows().length > 0);
  const [retrying, setRetrying] = createSignal(false);
  const [retries, setRetries] = createSignal(1);

  async function retryList() {
    if (retrying()) return;
    setRetrying(true);
    await props.onRetryList?.();
    if (disposed) return;
    setRetrying(false);
    setRetries((n) => n + 1);
    flush();
    if (!listFailed()) document.getElementById(ids.weddings)?.focus();
  }

  const linkTo = (weddingId: string, place: RemovalPlace): InAppLink => ({
    href: serializeRoute(
      place === "money"
        ? { view: "weddings", weddingId, module: "registry", sub: "settings" }
        : { view: "weddings", weddingId, module: "settings", sub: place },
    ),
    onOpen: () => props.onOpen(weddingId, place),
  });
  const moneyLinkFor = (weddingId: string): InAppLink | null =>
    props.canOpen(weddingId) === true && (props.canOpenMoney ?? props.canOpen)(weddingId) === true
      ? linkTo(weddingId, "money")
      : null;

  const hasRows = () => weddings().length > 0 || (plan()?.more ?? 0) > 0;
  const firstLoad = () => phase().kind === "loading" && plan() === null;

  return (
    <div ref={root} class="flex w-full max-w-3xl flex-col gap-6" data-remove-cire-data>
      <header class="flex flex-col gap-1.5">
        <Eyebrow>{confirmed() ? "Step 2 of 2" : "Step 1 of 2"}</Eyebrow>
        <h2 class="font-display text-text text-ui-lg leading-ui-tight font-light">
          Remove your Cire data
        </h2>
        <p class="font-body text-text-muted text-ui-base leading-ui-normal max-w-prose">
          {hasGuest() && !guestDone()
            ? BOTH_PARTS[confirmed() ? "confirmed" : "first"]
            : confirmed()
              ? "Leave Cire as a host and keep your Musubi account. Check the list once more, now that it covers every profile of your account, then remove your data."
              : "Leave Cire as a host and keep your Musubi account. Check what happens to each wedding, answer for any that only you own, then confirm on Musubi."}
        </p>
      </header>

      <Show when={hasGuest()}>
        <section
          aria-labelledby={ids.guest}
          class="border-border flex flex-col gap-4 border-b pb-6"
          data-guest-removal
        >
          <div class="flex flex-col gap-1">
            <h3
              id={ids.guest}
              ref={guestHeading}
              tabindex={-1}
              class="font-display text-text text-ui-md leading-ui-tight font-light"
            >
              Your guest invitations
            </h3>
            <Show when={!guestDone()}>
              <p class={`${hintClass} max-w-prose`}>
                {guestConfirmed()
                  ? "Every invitation linked to a profile of your Musubi account."
                  : "The invitations linked to the profile you're signed in with. Once you confirm on Musubi, this lists every profile of your account."}
              </p>
            </Show>
          </div>

          <Show
            when={!guestDone()}
            fallback={
              <Notice tone="success" size="sm" alert class="max-w-prose">
                Your guest links are removed. Your Musubi account stays, and so does anything you
                host.
              </Notice>
            }
          >
            <ul class={`${textClass} flex max-w-prose list-disc flex-col gap-1.5 pl-5`}>
              <li>
                The link between each invitation listed here and your Musubi account goes, so your
                account no longer shows those invitations.
              </li>
              <li>Replies you sent lose the note that you were signed in.</li>
              <li>
                Your household's replies, names and notes stay with the wedding. To change them, ask
                the couple.
              </li>
              <li>You stay signed in to Cire, and keep any wedding you host.</li>
            </ul>

            <ul class="flex flex-col gap-2" inert={busy()}>
              <For each={guestRows()}>
                {(invitation) => (
                  <li class={LIVE_ROW}>
                    <p class={nameClass}>{invitation.name}</p>
                    <p class={hintClass}>
                      Linked to <span data-numeric>{invitation.seats}</span>{" "}
                      {plural(invitation.seats, "guest", "guests")} here
                    </p>
                  </li>
                )}
              </For>
            </ul>
            <Show when={guestMore() > 0}>
              <p class={hintClass}>
                And <span data-numeric>{guestMore()}</span> more{" "}
                {plural(
                  guestMore(),
                  "invitation not listed here. Its link goes too.",
                  "invitations not listed here. Their links go too.",
                )}
              </p>
            </Show>

            <div class="flex flex-col items-start gap-3">
              <Show when={guestLine()} keyed>
                {(current) => (
                  <Notice tone={current.tone} size="sm" alert class="max-w-prose">
                    {current.text}
                  </Notice>
                )}
              </Show>
              <Show
                when={guestConfirmed()}
                fallback={
                  <Button
                    variant="primary"
                    class={wrapsClass}
                    aria-label={
                      guestPhase() === "leaving"
                        ? undefined
                        : "Confirm on Musubi to remove your guest links"
                    }
                    aria-disabled={busy() || phase().kind === "loading" ? "true" : undefined}
                    onClick={() => void guestToMusubi()}
                  >
                    {guestPhase() === "leaving" ? "Going to Musubi…" : "Confirm on Musubi"}
                  </Button>
                }
              >
                <Button
                  variant="danger"
                  class={wrapsClass}
                  aria-disabled={busy() || phase().kind === "loading" ? "true" : undefined}
                  onClick={() => void removeGuest()}
                >
                  {guestPhase() === "removing" ? "Removing…" : "Remove my guest links"}
                </Button>
              </Show>
            </div>
          </Show>
        </section>
      </Show>

      <Show when={!firstLoad()}>
        <section aria-labelledby={ids.what} class={`${cardClass({ padding: "lg" })} gap-3`}>
          <h3 id={ids.what} class="font-display text-text text-ui-md leading-ui-tight font-light">
            {hasGuest() ? "What happens as a host" : "What happens"}
          </h3>
          <ul class={`${textClass} flex max-w-prose list-disc flex-col gap-1.5 pl-5`}>
            <li>
              You leave every wedding you hold a seat on, from every profile of your Musubi account.
            </li>
            <li>
              A wedding left with no owner is deleted at once. Cire's daily clean-up then erases it,
              later while a payment or gift for it is still settling.
            </li>
            <li>The other owners of a wedding you leave get an email saying you left.</li>
            <li>
              You're signed out of Cire. You can sign in again later and start fresh, with no
              weddings.
            </li>
            <li>
              <Show
                when={hasGuest() && !guestDone()}
                fallback={
                  guestDone()
                    ? "Your Musubi account stays, and so does any vendor listing you claimed."
                    : "Your Musubi account stays. So do the guest invitations linked to it and any vendor listing you claimed."
                }
              >
                Your Musubi account stays, and so does any vendor listing you claimed. So do the
                guest invitations linked to it: remove those links under Your guest invitations.
              </Show>
            </li>
            <li>You can't undo this.</li>
          </ul>
        </section>
      </Show>

      <Switch>
        <Match when={firstLoad()}>
          <HollowWait says="Checking your weddings…">
            <div class="flex flex-col gap-4">
              <div class="flex flex-col gap-1">
                <h3 class={sectionClass}>Your weddings</h3>
                <p class={`${hintClass} max-w-prose`}>{SIGNED_IN_HINT}</p>
              </div>
              <Group label="You own these" count={SAMPLE_WEDDINGS.length}>
                <For each={SAMPLE_WEDDINGS}>
                  {(wedding) => (
                    <li class={LIVE_ROW}>
                      <WeddingName wedding={wedding} />
                      <p class={textClass}>You own it. If no one else does, it's deleted.</p>
                    </li>
                  )}
                </For>
              </Group>
            </div>
          </HollowWait>
        </Match>

        <Match when={loadFailure()}>
          {(reason) => (
            <div class="flex flex-col items-start gap-3">
              <Notice tone="danger" size="sm" alert class="max-w-prose">
                {LOAD_FAILURE[reason()]}
              </Notice>
              <Button variant="outline" size="sm" onClick={() => void load(keptAnswers())}>
                Try again
              </Button>
            </div>
          )}
        </Match>

        <Match when={plan()}>
          <section aria-labelledby={ids.weddings} inert={busy()} class="flex flex-col gap-4">
            <div class="flex flex-col gap-1">
              <h3 id={ids.weddings} tabindex={-1} class={sectionClass}>
                Your weddings
              </h3>
              <p class={`${hintClass} max-w-prose`}>
                {confirmed()
                  ? "Every wedding a profile of your Musubi account holds a seat on."
                  : SIGNED_IN_HINT}
              </p>
            </div>

            <Show
              when={hasRows()}
              fallback={
                <EmptyState
                  title="No weddings"
                  description={
                    confirmed()
                      ? "No profile of your Musubi account holds a seat on a wedding."
                      : "The profile you're signed in with holds no seat on a wedding. Removing your data still signs you out of Cire."
                  }
                />
              }
            >
              <Show when={listFailed()}>
                <div class="flex flex-col items-start gap-3">
                  <Show when={retries()} keyed>
                    {(_attempt) => (
                      <Notice tone="danger" size="sm" alert class="max-w-prose">
                        Cire couldn't check which of these weddings you can open, so their links are
                        missing. Try again.
                      </Notice>
                    )}
                  </Show>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-disabled={retrying() ? "true" : undefined}
                    onClick={() => void retryList()}
                  >
                    {retrying() ? "Checking…" : "Try again"}
                  </Button>
                </div>
              </Show>
              <Show when={showEverything() || soleRows().length > 0}>
                <Group label="Deleted with your data" count={many() ? null : soleRows().length}>
                  <Show when={showEverything()}>
                    <li
                      class={`${cardClass({ padding: "sm", tone: "accent" })} gap-2`}
                      data-removal-marked={everythingMarked() || undefined}
                    >
                      <Checkbox
                        box="native"
                        size="sm"
                        checked={everything()}
                        disabled={busy()}
                        aria-invalid={everythingMarked() ? "true" : undefined}
                        onChange={answerEverything}
                        label="Delete every wedding only you own"
                        description={
                          many()
                            ? "You alone own more than 100 weddings, too many to answer one by one. To keep one, add another owner to it first."
                            : unlisted().length > 0
                              ? "Answers for each wedding below, and for the ones this list leaves out."
                              : "Answers for each wedding below at once."
                        }
                        note={
                          <Show when={everythingMarked()}>
                            <Notice tone="danger" size="inline">
                              Tick this to go on, or add another owner first.
                            </Notice>
                          </Show>
                        }
                      />
                    </li>
                  </Show>
                  <For each={soleRows()}>
                    {(wedding) => {
                      const action = () => actionFor(wedding.weddingId);
                      const marked = () => {
                        const id = action()?.id;
                        return id !== undefined && marks().has(id);
                      };
                      return (
                        <li class={LIVE_ROW} data-removal-marked={marked() || undefined}>
                          <WeddingName wedding={wedding} />
                          <p class={textClass}>
                            Only you own it, so it's deleted when you remove your data.
                          </p>
                          <KeepLinks
                            wedding={wedding}
                            canOpen={props.canOpen(wedding.weddingId)}
                            listFailed={listFailed()}
                            linkTo={linkTo}
                          />
                          <Checkbox
                            box="native"
                            size="sm"
                            checked={everything() || answered().has(action()?.id ?? "")}
                            disabled={busy() || everything()}
                            aria-invalid={marked() ? "true" : undefined}
                            aria-label={`Delete this wedding: ${wedding.name}`}
                            onChange={(yes) => {
                              const id = action()?.id;
                              if (id) answer(id, yes);
                            }}
                            label="Delete this wedding"
                            note={
                              <Show when={marked()}>
                                <Notice tone="danger" size="inline">
                                  Tick this to go on, or{" "}
                                  {props.canOpen(wedding.weddingId) === false
                                    ? "write to us first."
                                    : "add another owner first."}
                                </Notice>
                              </Show>
                            }
                          />
                        </li>
                      );
                    }}
                  </For>
                </Group>
              </Show>

              <Show when={ownRows().length > 0}>
                <Group label="You own these" count={ownRows().length}>
                  <For each={ownRows()}>
                    {(wedding) => (
                      <li
                        class={LIVE_ROW}
                        data-removal-held={heldMarks().has(wedding.weddingId) || undefined}
                      >
                        <WeddingName wedding={wedding} />
                        <p class={textClass}>You own it. If no one else does, it's deleted.</p>
                        <KeepLinks
                          wedding={wedding}
                          canOpen={props.canOpen(wedding.weddingId)}
                          listFailed={listFailed()}
                          linkTo={linkTo}
                        />
                        <Show when={wedding.payoutHolder}>
                          <HeldAccount
                            canOpen={props.canOpen(wedding.weddingId)}
                            money={moneyLinkFor(wedding.weddingId)}
                            marked={heldMarks().has(wedding.weddingId)}
                          />
                        </Show>
                      </li>
                    )}
                  </For>
                </Group>
              </Show>

              <Show when={leaveRows().length > 0}>
                <Group label="You leave these" count={leaveRows().length}>
                  <For each={leaveRows()}>
                    {(wedding) => (
                      <li
                        class={LIVE_ROW}
                        data-removal-held={heldMarks().has(wedding.weddingId) || undefined}
                      >
                        <WeddingName wedding={wedding} />
                        <p class={hintClass}>
                          {wedding.role === "owner"
                            ? "You own it with others. You leave it, and they keep it."
                            : `You're ${ROLE_WORD[wedding.role]}. You leave it, and it stays.`}
                        </p>
                        <Show when={wedding.payoutHolder}>
                          <HeldAccount
                            canOpen={props.canOpen(wedding.weddingId)}
                            money={moneyLinkFor(wedding.weddingId)}
                            marked={heldMarks().has(wedding.weddingId)}
                          />
                        </Show>
                      </li>
                    )}
                  </For>
                </Group>
              </Show>

              <Show when={deletedRows().length > 0}>
                <Group label="Already deleted" count={deletedRows().length}>
                  <For each={deletedRows()}>
                    {(wedding) => (
                      <li class={GONE_ROW}>
                        <WeddingName wedding={wedding} />
                        <p class={hintClass}>Removing your data ends your chance to restore it.</p>
                      </li>
                    )}
                  </For>
                </Group>
              </Show>

              <Show when={(plan()?.more ?? 0) > 0}>
                <p class={hintClass}>
                  And <span data-numeric>{plan()!.more}</span> more{" "}
                  {plan()!.more === 1
                    ? "wedding not listed here. You leave it too."
                    : "weddings not listed here. You leave them too."}
                </p>
              </Show>
            </Show>
          </section>

          <section
            aria-label={confirmed() ? "Remove" : "Confirm"}
            class="border-border flex flex-col items-start gap-3 border-t pt-5"
          >
            <Show when={line()} keyed>
              {(current) => (
                <Notice tone={current.tone} size="sm" alert class="max-w-prose">
                  {current.text}
                </Notice>
              )}
            </Show>

            <Show
              when={confirmed()}
              fallback={
                <p class={`${hintClass} max-w-prose`}>
                  Musubi asks you to confirm it's you, then sends you back here to finish. Nothing
                  is removed until you do.
                </p>
              }
            >
              <Show when={line() === null && phase().kind !== "removing"}>
                <Notice tone="success" size="sm" class="max-w-prose">
                  Confirmed on Musubi. Remove your data within 5 minutes of confirming, or confirm
                  again.
                </Notice>
              </Show>
            </Show>

            <div class="flex flex-wrap items-center gap-3">
              <Show
                when={confirmed()}
                fallback={
                  <Button
                    variant="primary"
                    class={wrapsClass}
                    aria-disabled={busy() || phase().kind === "loading" ? "true" : undefined}
                    onClick={() => void toMusubi()}
                  >
                    {phase().kind === "leaving" ? "Going to Musubi…" : "Confirm on Musubi"}
                  </Button>
                }
              >
                <Button
                  variant="danger"
                  class={wrapsClass}
                  aria-disabled={busy() || phase().kind === "loading" ? "true" : undefined}
                  onClick={() => void remove()}
                >
                  {phase().kind === "removing" ? "Removing…" : "Remove my Cire data"}
                </Button>
              </Show>
              <Button variant="quiet" disabled={busy()} onClick={cancel}>
                Cancel
              </Button>
            </div>

            <RemovingStatus phase={phase()} />
          </section>
        </Match>
      </Switch>
    </div>
  );
}

function Group(props: { label: string; count: number | null; children: JSX.Element }) {
  const id = createUniqueId();
  return (
    <div class="flex flex-col gap-2">
      <Eyebrow id={id} tone="muted">
        {props.label}
        <Show when={props.count !== null}>
          <span data-numeric> · {props.count}</span>
        </Show>
      </Eyebrow>
      <ul aria-labelledby={id} class="flex flex-col gap-2">
        {props.children}
      </ul>
    </div>
  );
}

function WeddingName(props: { wedding: RemovalWedding }) {
  return <p class={nameClass}>{props.wedding.name}</p>;
}

function WriteToUsPhrase() {
  return (
    <>
      write to us at{" "}
      <a href={`mailto:${LEGAL_ENTITY.supportEmail}`} class={`${proseLinkClass()} wrap-anywhere`}>
        {LEGAL_ENTITY.supportEmail}
      </a>
    </>
  );
}

function KeepLinks(props: {
  wedding: RemovalWedding;
  canOpen: boolean | undefined;
  listFailed: boolean;
  linkTo: (weddingId: string, place: RemovalPlace) => InAppLink;
}) {
  const download = () => props.linkTo(props.wedding.weddingId, "export");
  const owners = () => props.linkTo(props.wedding.weddingId, "hosts");
  return (
    <Show
      when={props.canOpen !== false}
      fallback={
        <p class={hintClass}>
          Another of your Musubi profiles owns this wedding, and Cire opens with your main profile
          alone. To download it or add another owner, <WriteToUsPhrase /> before you remove your
          data, and we'll move it to your main profile.
        </p>
      }
    >
      <Show when={props.canOpen === true || !props.listFailed}>
        <p class={hintClass}>
          <a
            href={download().href}
            class={proseLinkClass()}
            onClick={(e) => followInApp(download())(e)}
          >
            Download wedding
          </a>{" "}
          to keep a copy.{" "}
          <a
            href={owners().href}
            class={proseLinkClass()}
            onClick={(e) => followInApp(owners())(e)}
          >
            Add another owner
          </a>{" "}
          to keep it on Cire.
        </p>
      </Show>
    </Show>
  );
}

function HeldAccount(props: {
  canOpen: boolean | undefined;
  money: InAppLink | null;
  marked: boolean;
}) {
  return (
    <>
      <p class={hintClass} data-held-note tabindex={props.money ? undefined : -1}>
        You connected the Stripe account money gifts are paid into.{" "}
        <Show
          when={props.canOpen !== false}
          fallback={
            <>
              To hand it over, <WriteToUsPhrase /> before you remove your data.
            </>
          }
        >
          Hand money gifts to another owner or disconnect it in{" "}
          <Show when={props.money} fallback="Money gifts">
            {(link) => (
              <a
                href={link().href}
                class={proseLinkClass()}
                onClick={(e) => followInApp(link())(e)}
              >
                Money gifts
              </a>
            )}
          </Show>{" "}
          before you remove your data.
        </Show>
      </p>
      <Show when={props.marked}>
        <Notice tone="danger" size="inline">
          Hand this over before you remove your data.
        </Notice>
      </Show>
    </>
  );
}

function RemovingStatus(props: { phase: Phase }) {
  const removing = () => (props.phase.kind === "removing" ? props.phase : null);
  return (
    <Show when={removing()}>
      {(state) => (
        <div class="flex flex-col gap-1">
          <Loading
            label={
              state().waiting ? "Waiting a minute before the next part…" : "Removing your data…"
            }
          />
          <Show when={state().rounds > 0}>
            <p class={hintClass}>Many weddings take a few rounds. Keep this page open.</p>
          </Show>
        </div>
      )}
    </Show>
  );
}
