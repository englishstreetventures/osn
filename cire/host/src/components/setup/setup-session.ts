import { whenIdle } from "@cire/ui/lib/when-idle";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { type Accessor, createEffect, flush, onCleanup, onSettled, untrack } from "solid-js";

import { apiUrl, isAuthExpired, navigateTo, redirectToLogin, weddingPath } from "../../lib/api";
import { setupBelow, setupDepth } from "../../lib/entry-state";
import { addHostError, readRefusalBody } from "../../lib/host-refusals";
import { invalidateHosts, invalidateHostsPanel } from "../../lib/hosts-store";
import { watchPurchase } from "../../lib/purchase-outcome";
import { CURRENCY_LOCKED } from "../../lib/settings-refusals";
import { inSettingsTurn } from "../../lib/settings-saved";
import type { WeddingSettings } from "../../lib/settings-store";
import { createSharedSignal } from "../../lib/shared-signal";
import { isPaidTier, type PaidTier, type Tier, tierOf } from "../../lib/tiers";
import {
  type Catalogue,
  fetchCatalogue,
  startUpgrade,
  UpgradeApiError,
} from "../../lib/upgrade-api";
import {
  forgetSetupCheckout,
  POLL_ATTEMPTS,
  pollDelayMs,
  type UpgradeReturn,
} from "../../lib/upgrade-return";
import type { WeddingSummary } from "../../lib/wedding-summary";
import { holdPage } from "./hold-page";
import type { LastWave } from "./last-wave";
import type { Envelope } from "./scene/beat";
import { frames, wait } from "./scene/motion";
import { pageToShow } from "./setup-flow";
import { type OnboardingStep, pagesFor, SETUP_PAGES, type SetupPage } from "./setup-pages";
import {
  complete,
  createWedding,
  NOT_SAVED,
  type NotSaved,
  OWNERS_ONLY,
  reach,
  readAnswers,
  saveAnswers,
  type SetupAnswers,
  type SetupSave,
} from "./setup-saves";

const PLANS_WAIT_MS = 3_000;
const PLAN_READS = 2;
const FINISH_WAIT_MS = 15_000;
const PAGE_MOVE_MS = 700;
const WAVE_WAIT_MS = 1_500;

interface Seat {
  osnProfileId?: string;
  handle?: string | null;
  role: string;
}

const isNamed = (seat: Seat, handle: string): boolean =>
  seat.handle?.toLowerCase() === handle.toLowerCase();

interface Attempt {
  landed: boolean;
  sent: ReadonlySet<unknown>;
  asStart?: boolean;
}

/** What the portal lends setup. */
export interface SetupProps {
  /** The page the address names, or undefined once it names none. */
  asked: SetupPage | undefined;
  /** The wedding setup was opened for, or null for one not made yet. Fixed. */
  openedFor: string | null;
  /** The wedding the address names, or null for one not made yet. */
  weddingId: string | null;
  weddings: WeddingSummary[];
  /** The return from Stripe that opened setup for this wedding, when one did. */
  receipt: UpgradeReturn | null;
  /** Moves the address, to a page of setup, a wedding's dashboard or the list.
   *  `depth` is how many of setup's own entries then lie below. */
  go: (
    to: { weddingId: string | null; page?: SetupPage },
    mode: "push" | "replace",
    depth?: number,
  ) => void;
  /** Leaves for the wedding's dashboard, back over the `depth` entries of
   *  setup's own that lie below this one. From a module opened over setup as the
   *  wave ran, it stays there and takes setup's entries from under it. Call it once
   *  the dashboard has taken over, so that no wave is running as the browser steps
   *  back. */
  exit: (weddingId: string, depth: number) => void;
  /** Makes what is beneath inert while true. */
  hold: (held: boolean) => void;
  /** Mounts the wedding's Overview beneath, for the wave to leave. */
  mountBeneath: () => void;
  /** Whether the page beneath is drawn, with nothing on it still loading. */
  isBeneathReady: () => boolean;
  /** Focuses what setup leaves, once it can take focus. */
  focusBeneath: () => void;
  /** Puts a wedding just made in the list. */
  add: (wedding: WeddingSummary) => void;
  /** Writes what a save answered into the list. */
  patch: (weddingId: string, answer: Partial<WeddingSummary>) => void;
  /** A code put the wedding on `tier`: writes it into the list, and asks for nothing. */
  setTier: (weddingId: string, tier: PaidTier) => void;
  /** The wedding is on `tier` now, and the list is read again; null is a tier
   *  this build does not know. */
  refreshTier: (weddingId: string, tier: PaidTier | null) => Promise<void>;
  /** Reads the list of weddings again, where setup cannot say if it finished. */
  recheck: () => void;
  /** The plan page shows how the payment ended; `over` is false while it is
   *  still being confirmed. */
  onSaid: (over: boolean) => void;
  /** Setup has gone, and any wave with it. `elsewhere` when the address may still
   *  name a page of setup: another wedding's, or one come to since. */
  onClosed: (elsewhere: boolean) => void;
}

/**
 * The frame setup draws over the portal. It follows the address only while
 * `open`. From the last press it is `sealing`, then `leaving` once the save has
 * landed, until the wave has handed over to the dashboard.
 */
export type SetupFrame = "open" | "sealing" | "leaving" | "closed";

/** One showing of a page; a page gone back to is a new one. */
export interface SetupVisit {
  page: SetupPage;
  key: number;
}

/**
 * What the plan page shows. `cards` is the plans, under how the last payment
 * ended when it bought nothing; `unconfirmed` is an earlier payment that stopped
 * a new one and has still not ended. `checking` is asking Stripe how it ended, and
 * `pending` is no answer after the last read. `held` is a wedding on a paid plan;
 * its `by` is null when this visit did not see how it got there.
 */
export type PlanState =
  | {
      kind: "cards";
      note: "cancelled" | "failed" | "refunding" | "refunded" | "unconfirmed" | null;
    }
  | { kind: "checking" }
  | { kind: "pending" }
  | { kind: "held"; tier: PaidTier; by: "payment" | "code" | null };

/** What was typed on a page and not saved yet, so going back loses none of it. */
export interface SetupDrafts {
  names?: { first: string; second: string; whole: string | null };
  partner?: string;
  country?: string | null;
  month?: string | null;
  size?: { guests: string; budget: string; currency: string };
}

/** What is on the page now, saved or not, for the desk to show. A page leaves out
 *  what it does not ask, and the next page starts with none. */
export interface SetupLive {
  names?: { first: string; second: string; whole: string | null };
  country?: string | null;
  month?: string | null;
  /** The month (0 to 11) the pointer rests on. */
  pointedAt?: number | null;
  guests?: number;
  tier?: Tier;
}

/** Saves a page's answers: null once they are saved, or why they were not.
 *  "stay" when the page has something to say before the couple go on. */
export type Work = () => Promise<NotSaved | "stay" | null>;

/** Why a press went nowhere: the sentence for the foot of the page, or null
 *  where the page has said it at a field. */
export interface Refused {
  message: string | null;
}

/** How a press ended: refused, on another page (null), or with setup gone. */
export type Pressed = Refused | "left" | null;

/** What setup's bar and pages draw, and what their buttons call. */
export interface SetupSession {
  frame: Accessor<SetupFrame>;
  visit: Accessor<SetupVisit>;
  /** Null until the names page has made it. */
  wedding: Accessor<WeddingSummary | null>;
  /** The answers saved so far, or null until they are read. */
  profile: Accessor<WeddingSettings | null>;
  /** Whether that read failed; `readProfile` tries it again. */
  unread: Accessor<boolean>;
  readProfile: () => Promise<void>;
  catalogue: Accessor<Catalogue | "reading" | "failed">;
  plan: Accessor<PlanState>;
  /** Why the last press on the plan page was refused, until the next: what the page
   *  shows may have changed while that press was out, and with it the page's own. */
  planRefusal: Accessor<string | null>;
  /** The handle of the other owner, once there is one. */
  partner: Accessor<string | null>;
  readPartner: () => Promise<void>;
  /** Not reactive: a page reads its own as it is drawn, and writes it as they type. */
  drafts: SetupDrafts;
  live: Accessor<SetupLive>;
  /** Shows on the desk what has just been put on the page. */
  tell: (answers: SetupLive) => void;
  /** Whether this page's button finishes setup. */
  isLast: Accessor<boolean>;
  /** This page's place. */
  step: Accessor<number>;
  /** How many pages there are, or null until the plans have been read. */
  total: Accessor<number | null>;
  /** Whether the wedding has not got past the page that shows. */
  isFirstVisit: Accessor<boolean>;
  /** The names page's first press: makes the wedding, then goes on to the partner. */
  create: (displayName: string) => Promise<Refused | null>;
  /**
   * The answers to send, of those on the page: each that is not as it was drawn,
   * and each a save has been tried of since this page was come to, since that one
   * may have landed. The rest are left out, so a co-owner's change stands.
   */
  changed: (onPage: SetupAnswers, drawn: SetupAnswers) => SetupAnswers;
  /**
   * For Skip: puts back what this page was drawn with, of the answers it has tried
   * to save. It reads what is saved now first, and leaves an answer that is no
   * longer one this page sent, and a budget whose money is not; where that cannot
   * be read it leaves them all.
   */
  putBack: (drawn: SetupAnswers) => Promise<NotSaved | null>;
  /** Reads into `profile` what is saved now, which may be a save whose answer was
   *  lost. A read that fails leaves what there is. */
  reread: () => Promise<void>;
  /** The same, only where a save of this page may have been lost that way. */
  rereadLost: () => Promise<void>;
  /** Saves answers and moves nothing; `goOn` is given it as its work. */
  save: (answers: SetupSave) => Promise<NotSaved | null>;
  /** The same, sending nothing where there is no answer to send. */
  saveAny: (answers: SetupSave) => Promise<NotSaved | null>;
  /**
   * A page's press: `work` saves its answers, then the next page is recorded and
   * shown; from the last page setup finishes instead. Anything the press waits
   * for belongs in `work`: `goOn` acts on the page that shows as it is called. A
   * page left while a save was out is not come back from, but how far the wedding
   * has got is still kept.
   */
  goOn: (work?: Work) => Promise<Pressed>;
  /** Back, from the bar: over setup's own entries while there are any. */
  back: () => void;
  /** The way out: from the names to the list, from any other page to Overview. */
  leave: () => void;
  /** Seats the partner as an owner. Answers what is wrong with the handle, or null. */
  addPartner: (handle: string) => Promise<string | null>;
  /**
   * Opens Stripe's page for a plan, if they are still on this page when it is
   * ready. `away` is true once the browser is on its way there; otherwise
   * `message` says why not, or is null where they have left, or where the plan
   * page now shows the plan the wedding already holds.
   */
  checkout: (bought: PaidTier) => Promise<{ away: boolean; message: string | null }>;
  /** An unlock code was accepted and the wedding is on this plan now. */
  redeemed: (to: PaidTier) => void;
}

const NEVER_SENT: NotSaved = { ok: false, message: NOT_SAVED, code: null, lost: false };

const pageAt = (page: SetupPage, by: number): SetupPage =>
  SETUP_PAGES[SETUP_PAGES.indexOf(page) + by]!;

const further = (a: SetupPage, b: SetupPage): SetupPage =>
  SETUP_PAGES.indexOf(a) > SETUP_PAGES.indexOf(b) ? a : b;

/**
 * Setup's state for as long as its frame is up: which page shows, how far the
 * wedding has got, the answers saved, and every way in, on and out. The pages
 * draw it. A page's press goes through `goOn`, which saves its answers, records
 * the next page, and finishes setup from the last one. It shuts the `envelope`
 * on the desk over the last save, and sends the `wave` once that has landed.
 */
export function createSetupSession(
  props: SetupProps,
  envelope: Envelope,
  wave: LastWave,
): SetupSession {
  const { authFetch, session } = useAuth();
  const receipt = untrack(() => props.receipt);
  const stopped = new AbortController();

  const [frame, setFrame] = createSharedSignal<SetupFrame>("open");
  const [id, setId] = createSharedSignal(untrack(() => props.openedFor));
  const [reached, setReached] = createSharedSignal<SetupPage>("names");
  const [visit, setVisit] = createSharedSignal<SetupVisit>({ page: "names", key: 0 });
  const [profile, setProfile] = createSharedSignal<WeddingSettings | null>(null);
  const [unread, setUnread] = createSharedSignal(false);
  const [catalogue, setCatalogue] = createSharedSignal<Catalogue | "reading" | "failed">("reading");
  const [planAnswer, setPlanAnswer] = createSharedSignal<PlanState | null>(null);
  const [partner, setPartner] = createSharedSignal<string | null>(null);

  const [live, setLive] = createSharedSignal<SetupLive>({});

  const drafts: SetupDrafts = {};
  const attempts = new Map<keyof SetupAnswers, Attempt>();
  let finishing: AbortController | null = null;
  let finishLost = false;
  let plansRead: Promise<void> = Promise.resolve();
  let planReads = 0;
  let known: ReadonlySet<string> | null = null;
  let createLost = false;
  let steppingBack = false;

  let last: WeddingSummary | null = null;
  const wedding: Accessor<WeddingSummary | null> = () => {
    const weddingId = id();
    last = props.weddings.find((one) => one.id === weddingId) ?? last;
    return last;
  };
  const tier = (): Tier => tierOf(wedding() ?? {});
  const hasPlanPage = () => receipt !== null || tier() !== "ivory";
  const sells = (): boolean | null => {
    const plans = catalogue();
    if (hasPlanPage()) return true;
    return typeof plans === "string" ? null : plans.upgrades.length > 0;
  };
  const sellsAfterSize = () =>
    sells() ?? (catalogue() === "failed" && planReads >= PLAN_READS ? false : null);
  const isLast = () =>
    visit().page === "plan" || (visit().page === "size" && sellsAfterSize() === false);
  const demoted = () => {
    const mine = props.weddings.find((one) => one.id === id());
    return mine !== undefined && mine.role !== "owner";
  };
  const planNow = (): PlanState => {
    const held = tier();
    return (
      planAnswer() ??
      (isPaidTier(held) ? { kind: "held", tier: held, by: null } : { kind: "cards", note: null })
    );
  };
  const [planPressed, setPlanPressed] = createSharedSignal<PlanState | null>(null);
  const [planRefusal, setPlanRefusal] = createSharedSignal<string | null>(null);
  const plan = () => planPressed() ?? planNow();

  const giveBackPage = holdPage();

  let released = false;
  // WARNING: `flush` throws inside an effect, so never call this straight from one.
  function release(): void {
    if (released) return;
    released = true;
    stopped.abort();
    props.hold(false);
    giveBackPage();
    flush();
    props.focusBeneath();
    if (finishLost) props.recheck();
  }

  function focusIfLost(): void {
    if (document.activeElement === document.body) props.focusBeneath();
  }

  function close(elsewhere: boolean): void {
    queueMicrotask(() => {
      if (frame() !== "open") return;
      setFrame("closed");
      release();
      focusIfLost();
      props.onClosed(elsewhere);
    });
  }

  async function beneathIsDrawn(until: number): Promise<void> {
    while (!props.isBeneathReady() && performance.now() < until) {
      // oxlint-disable-next-line no-await-in-loop
      await frames(1);
    }
  }

  async function letGo(weddingId: string): Promise<void> {
    setFrame("leaving");
    props.mountBeneath();
    const drawn = beneathIsDrawn(performance.now() + WAVE_WAIT_MS);
    const ready = Promise.race([Promise.all([wave.load(), drawn]), wait(WAVE_WAIT_MS)]);
    await envelope.close();
    await envelope.press();
    await ready;
    if (frame() !== "leaving") return;
    await new Promise<void>((resolve) => {
      const onHandover = () => {
        setFrame("closed");
        focusIfLost();
        props.exit(weddingId, setupDepth());
      };
      const onFinish = () => {
        flush();
        props.onClosed(props.asked !== undefined);
        resolve();
      };
      if (wave.run({ onSwap: release, onHandover, onFinish })) return;
      release();
      onHandover();
      onFinish();
    });
  }

  function leaveForDashboard(): void {
    props.mountBeneath();
    flush();
    setFrame("closed");
    release();
    props.exit(id()!, setupDepth());
    props.onClosed(false);
  }

  function closeForDemotion(): void {
    queueMicrotask(() => {
      if (frame() !== "open") return;
      leaveForDashboard();
      toast.info("Only owners can finish setting up this wedding.");
    });
  }

  function come(page: SetupPage): void {
    for (const [answer, { landed }] of attempts) if (landed) attempts.delete(answer);
    setLive({});
    setPlanPressed(null);
    setPlanRefusal(null);
    setVisit({ page, key: visit().key + 1 });
  }

  function show(asked: SetupPage): void {
    const page = pageToShow({
      asked,
      reached: reached(),
      sells: sells() !== false,
      tier: tier(),
      returned: receipt !== null,
    });
    if (page !== asked) props.go({ weddingId: id(), page }, "replace", setupDepth());
    if (visit().key === 0 || visit().page !== page) come(page);
    if (page === "plan") readPlansAgain();
  }

  function follow(asked: SetupPage | undefined, weddingId: string | null): void {
    if (frame() === "closed") return;
    const here = asked !== undefined && weddingId === id();
    if (frame() === "open") {
      if (!here) close(asked !== undefined);
      else if (demoted()) closeForDemotion();
      else show(asked);
      return;
    }
    if (here || (released && (weddingId === id() || setupBelow() > 0))) return;
    if (props.weddings.some((one) => one.id === id())) {
      props.go({ weddingId: id(), page: visit().page }, "push", 0);
      return;
    }
    setFrame("open");
    close(false);
  }

  function toLogin(err: unknown): boolean {
    const signedOut = isAuthExpired(err) || (err instanceof UpgradeApiError && err.status === 401);
    if (signedOut) redirectToLogin();
    return signedOut;
  }

  function readPlans(): void {
    const weddingId = id();
    if (weddingId === null) return;
    planReads += 1;
    setCatalogue("reading");
    plansRead = fetchCatalogue(authFetch, weddingId).then(
      (found) => void setCatalogue(found),
      (err: unknown) => {
        toLogin(err);
        setCatalogue("failed");
        if (visit().page === "plan") readPlansAgain();
      },
    );
  }

  function readPlansAgain(): void {
    if (catalogue() === "failed" && planReads < PLAN_READS) readPlans();
  }

  async function readProfile(): Promise<void> {
    const weddingId = id();
    if (weddingId === null) return;
    setUnread(false);
    const read = await readAnswers(authFetch, weddingId);
    if (read.ok) setProfile(profile() ?? read.profile);
    else setUnread(true);
  }

  function begin(weddingId: string, step: SetupPage): void {
    setId(weddingId);
    setReached(step);
    readPlans();
    void readProfile();
  }

  async function reread(): Promise<void> {
    const press = finishing;
    const read = await readAnswers(authFetch, id()!);
    if (read.ok && !press?.signal.aborted) setProfile(read.profile);
  }

  async function rereadLost(): Promise<void> {
    if ([...attempts.values()].some(({ landed }) => !landed)) await reread();
  }

  async function save(answers: SetupSave): Promise<NotSaved | null> {
    const weddingId = id()!;
    const sent = await inSettingsTurn(
      weddingId,
      async (signal) => ({ failed: await send(weddingId, answers, signal) }),
      finishing?.signal,
    );
    return sent ? sent.failed : NEVER_SENT;
  }

  async function send(
    weddingId: string,
    answers: SetupSave,
    signal: AbortSignal,
  ): Promise<NotSaved | null> {
    const { startingCurrency, ...own } = answers;
    const asStart = startingCurrency !== undefined;
    const values: SetupAnswers = asStart ? { currency: startingCurrency.to, ...own } : own;
    const sent = Object.keys(values) as (keyof SetupAnswers)[];
    const before = new Map(attempts);
    for (const answer of sent) {
      const tried = new Set(before.get(answer)?.sent).add(values[answer]);
      attempts.set(answer, { landed: false, sent: tried, asStart });
    }
    const saved = await saveAnswers(authFetch, weddingId, answers, signal);
    if (!saved.ok) {
      if (saved.lost) return saved;
      for (const answer of sent) {
        const earlier = before.get(answer);
        if (earlier) attempts.set(answer, earlier);
        else attempts.delete(answer);
      }
      return saved;
    }
    for (const answer of sent) {
      attempts.set(answer, { landed: true, sent: new Set([values[answer]]), asStart });
    }
    setProfile(saved.profile);
    const { displayName, slug } = saved.profile;
    if (answers.displayName !== undefined) props.patch(weddingId, { displayName, slug });
    return null;
  }

  const saveAny = async (answers: SetupSave) =>
    Object.keys(answers).length > 0 ? save(answers) : null;

  function changed(onPage: SetupAnswers, drawn: SetupAnswers): SetupAnswers {
    const keys = Object.keys(onPage) as (keyof SetupAnswers)[];
    const kept = keys.filter((key) => attempts.has(key) || onPage[key] !== drawn[key]);
    return Object.fromEntries(kept.map((key) => [key, onPage[key]]));
  }

  async function putBack(drawn: SetupAnswers): Promise<NotSaved | null> {
    const keys = (Object.keys(drawn) as (keyof SetupAnswers)[]).filter((key) => attempts.has(key));
    if (keys.length === 0) return null;
    const press = finishing;
    const read = await readAnswers(authFetch, id()!);
    if (!read.ok || press?.signal.aborted) return null;
    const { profile: held } = read;
    setProfile(held);
    const isMine = (key: keyof SetupAnswers) =>
      attempts.get(key)?.sent.has(held[key] ?? null) === true;
    const isTheirMoney = held.currency !== drawn.currency && !isMine("currency");
    const mine = keys.filter(
      (key) =>
        (held[key] ?? null) !== (drawn[key] ?? null) &&
        isMine(key) &&
        !(key === "budgetTotalMinor" && isTheirMoney),
    );
    const undo: SetupAnswers = Object.fromEntries(mine.map((key) => [key, drawn[key]]));
    const { currency: _currency, budgetTotalMinor: _budget, ...unpriced } = undo;
    const hasBudget = typeof undo.budgetTotalMinor === "number";
    const { currency = hasBudget ? drawn.currency : undefined, ...rest } = undo;
    if (currency === undefined) return saveAny(rest);
    const asStart = attempts.get("currency")?.asStart === true;
    const startingCurrency = { from: held.currency, to: currency };
    const failed = await save({ ...rest, ...(asStart ? { startingCurrency } : { currency }) });
    return failed?.code === CURRENCY_LOCKED ? saveAny(hasBudget ? unpriced : rest) : failed;
  }

  async function plansAreSold(): Promise<boolean> {
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), PLANS_WAIT_MS);
    });
    readPlansAgain();
    while (!over && catalogue() === "reading" && sells() === null) {
      // oxlint-disable-next-line no-await-in-loop
      over = await Promise.race([plansRead.then(() => false), waited]);
      if (!over) readPlansAgain();
    }
    clearTimeout(timer);
    return sells() === true;
  }

  const stillAt = (from: SetupVisit) => frame() === "open" && visit().key === from.key;

  function moveOn(from: SetupVisit, next: OnboardingStep): void {
    if (!stillAt(from)) return;
    delete drafts[from.page as keyof SetupDrafts];
    props.go({ weddingId: id(), page: next }, "push", setupDepth() + 1);
  }

  const refused = (failed: NotSaved | "stay"): Refused => ({
    message: failed === "stay" ? null : failed.message,
  });

  async function saveAndComplete(work?: Work): Promise<NotSaved | "stay" | null> {
    const weddingId = id()!;
    const limit = new AbortController();
    finishing = limit;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<NotSaved>((resolve) => {
      timer = setTimeout(() => {
        resolve({ ok: false, message: NOT_SAVED, code: null, lost: true });
        limit.abort();
      }, FINISH_WAIT_MS);
    });
    const saved = async () => {
      const failed = await work?.();
      if (failed || limit.signal.aborted) return failed ?? null;
      const done = await complete(authFetch, weddingId, limit.signal);
      return done.ok ? null : done;
    };
    try {
      return await Promise.race([saved(), waited]);
    } finally {
      clearTimeout(timer);
      finishing = null;
    }
  }

  async function finish(work?: Work): Promise<Pressed> {
    const weddingId = id()!;
    if (visit().page === "plan") setPlanPressed(plan());
    setPlanRefusal(null);
    setFrame("sealing");
    props.mountBeneath();
    void wave.load();
    const shut = envelope.close();
    const failed = await saveAndComplete(work);
    finishLost = failed !== null && failed !== "stay" && failed.lost;
    if (failed === null) {
      props.patch(weddingId, { setup: undefined });
      if (frame() !== "sealing") return "left";
      await letGo(weddingId);
      return "left";
    }
    await shut;
    if (frame() !== "sealing") return "left";
    envelope.open();
    setFrame("open");
    const { page } = visit();
    setPlanPressed(null);
    if (page === "plan") setPlanRefusal(refused(failed).message);
    if (props.asked !== page) props.go({ weddingId, page }, "replace", setupDepth());
    return refused(failed);
  }

  async function goOn(work?: Work): Promise<Pressed> {
    const from = visit();
    const weddingId = id()!;
    if (from.page === "plan") return finish(work);
    if (from.page === "size" && !(await plansAreSold())) {
      return stillAt(from) ? finish(work) : null;
    }
    const failed = await work?.();
    if (failed) return refused(failed);
    const next = pageAt(from.page, 1) as OnboardingStep;
    const saved = await reach(authFetch, weddingId, next);
    if (!saved.ok) return refused(saved);
    if (saved.setup === null) {
      props.patch(weddingId, { setup: undefined });
      if (!stillAt(from)) return null;
      await letGo(weddingId);
      return "left";
    }
    const step = further(further(saved.setup.step, reached()), next) as OnboardingStep;
    if (props.weddings.some((one) => one.id === weddingId && one.setup)) {
      props.patch(weddingId, { setup: { step } });
    }
    setReached(step);
    moveOn(from, next);
    return null;
  }

  async function create(displayName: string): Promise<Refused | null> {
    const from = visit();
    known ??= new Set(props.weddings.map((one) => one.id));
    const made = await createWedding(authFetch, displayName, createLost ? known : undefined);
    if (!made.ok) {
      createLost ||= made.lost;
      return refused(made);
    }
    props.add(made.wedding);
    if (!stillAt(from)) return null;
    begin(made.wedding.id, made.setup.step);
    delete drafts.names;
    const depth = setupDepth();
    props.go({ weddingId: id(), page: "names" }, "replace", depth);
    props.go({ weddingId: id(), page: "partner" }, "push", depth + 1);
    return null;
  }

  function back(): void {
    if (frame() !== "open" || steppingBack || visit().page === "names") return;
    if (setupDepth() > 0) {
      steppingBack = true;
      history.back();
      return;
    }
    props.go({ weddingId: id(), page: pageAt(visit().page, -1) }, "replace", 0);
  }

  function leave(): void {
    if (frame() !== "open") return;
    if (visit().page === "names") props.go({ weddingId: null }, "replace");
    else leaveForDashboard();
  }

  let seatLost: string | null = null;

  async function addPartner(handle: string): Promise<string | null> {
    const weddingId = id()!;
    try {
      const res = await authFetch(apiUrl(weddingPath(weddingId, "/hosts")), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handle: `@${handle}`, role: "owner" }),
      });
      if (res.status === 401) {
        redirectToLogin();
        return NOT_SAVED;
      }
      if (!res.ok) {
        const body = await readRefusalBody(res);
        const mayBeSeated = body?.error === "already_host" && seatLost === handle;
        const isSeated = mayBeSeated && (await readOwners()).some((one) => isNamed(one, handle));
        if (!isSeated) return addHostError(res.status, body, handle);
      }
    } catch (err) {
      if (isAuthExpired(err)) redirectToLogin();
      else seatLost = handle;
      return NOT_SAVED;
    }
    setPartner(handle);
    delete drafts.partner;
    invalidateHosts(weddingId);
    invalidateHostsPanel(weddingId);
    return null;
  }

  async function readOwners(): Promise<Seat[]> {
    try {
      const res = await authFetch(apiUrl(weddingPath(id()!, "/hosts")));
      if (!res.ok) return [];
      const { hosts = [] } = (await res.json()) as { hosts?: Seat[] };
      return hosts.filter(({ role }) => role === "owner");
    } catch (err) {
      toLogin(err);
      return [];
    }
  }

  async function readPartner(): Promise<void> {
    if (partner() !== null || reached() === "partner") return;
    const owners = await readOwners();
    const me = session()?.osnProfileId;
    const other = owners.find((one) => one.osnProfileId !== me);
    if (other?.handle) setPartner(other.handle);
  }

  async function tierNow(): Promise<PaidTier | null> {
    try {
      const now = (await fetchCatalogue(authFetch, id()!)).tier;
      return isPaidTier(now) ? now : null;
    } catch (err) {
      toLogin(err);
      return null;
    }
  }

  function showHeld(held: PaidTier, by: "payment" | "code" | null): void {
    setPlanAnswer({ kind: "held", tier: held, by });
    setLive({ ...untrack(live), tier: held });
    if (by === "code") props.setTier(id()!, held);
    else void props.refreshTier(id()!, held);
  }

  let watching = false;
  async function watchTier(): Promise<void> {
    if (watching) return;
    watching = true;
    let landed = false;
    // oxlint-disable no-await-in-loop
    for (let attempt = 0; attempt < POLL_ATTEMPTS && !stopped.signal.aborted; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, pollDelayMs(attempt - 1)));
        if (stopped.signal.aborted) break;
      }
      const held = await tierNow();
      if (held !== null) {
        showHeld(held, "payment");
        landed = true;
        break;
      }
    }
    // oxlint-enable no-await-in-loop
    watching = false;
    if (landed || stopped.signal.aborted || plan().kind !== "cards") return;
    setPlanAnswer({ kind: "cards", note: "unconfirmed" });
  }

  async function checkout(bought: PaidTier): Promise<{ away: boolean; message: string | null }> {
    const from = visit();
    setPlanRefusal(null);
    try {
      const { url } = await startUpgrade(authFetch, id()!, bought, "setup");
      if (!stillAt(from)) {
        forgetSetupCheckout();
        return { away: false, message: null };
      }
      navigateTo(url);
      return { away: true, message: null };
    } catch (err) {
      const code = !toLogin(err) && err instanceof UpgradeApiError ? err.code : null;
      if (code === "already_held") {
        showHeld((await tierNow()) ?? bought, null);
        return { away: false, message: null };
      }
      if (code === "forbidden") return { away: false, message: OWNERS_ONLY };
      if (code === "processing") {
        void watchTier();
        return { away: false, message: "Your previous payment is still being confirmed." };
      }
      return { away: false, message: "Could not start checkout. Please try again." };
    }
  }

  async function confirmPayment({ weddingId, purchaseId }: UpgradeReturn): Promise<void> {
    if (purchaseId === null) return void setPlanAnswer({ kind: "cards", note: "cancelled" });
    setPlanAnswer({ kind: "checking" });
    const ended = await watchPurchase(authFetch, weddingId, purchaseId, stopped.signal).catch(
      () => null,
    );
    if (ended === null || stopped.signal.aborted) return;
    if (ended.outcome === "pending") return void setPlanAnswer({ kind: "pending" });
    if (ended.outcome !== "paid") {
      return void setPlanAnswer({ kind: "cards", note: ended.outcome });
    }
    if (ended.tier) return showHeld(ended.tier, "payment");
    await props.refreshTier(weddingId, null);
    if (stopped.signal.aborted) return;
    flush();
    const held = tier();
    setPlanAnswer(
      isPaidTier(held) ? { kind: "held", tier: held, by: "payment" } : { kind: "pending" },
    );
  }

  untrack(() => {
    const weddingId = id();
    if (weddingId === null) return;
    begin(weddingId, receipt ? "plan" : (wedding()?.setup?.step ?? "names"));
    if (receipt) void confirmPayment(receipt);
  });

  onSettled(() => {
    props.hold(true);
    const onPopState = () => {
      steppingBack = false;
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  });
  createEffect(
    () => ({
      asked: props.asked,
      weddingId: props.weddingId,
      plans: catalogue(),
      frame: frame(),
      demoted: demoted(),
    }),
    ({ asked, weddingId }) => untrack(() => follow(asked, weddingId)),
  );
  createEffect(isLast, (onLast) => {
    if (!onLast) return;
    let callOff = () => {};
    const timer = setTimeout(() => {
      callOff = whenIdle(() => {
        props.mountBeneath();
        void wave.load();
      });
    }, PAGE_MOVE_MS);
    return () => {
      clearTimeout(timer);
      callOff();
    };
  });
  createEffect(
    () => (receipt && visit().page === "plan" ? planAnswer()?.kind : undefined),
    (kind) => {
      if (kind !== undefined && kind !== "checking") props.onSaid(kind !== "pending");
    },
  );
  onCleanup(() => {
    setFrame("closed");
    stopped.abort();
    wave.destroy();
    giveBackPage();
    if (!released) props.hold(false);
  });

  return {
    frame,
    visit,
    wedding,
    profile,
    unread,
    readProfile,
    catalogue,
    plan,
    planRefusal,
    partner,
    readPartner,
    drafts,
    live,
    tell: (answers) => void setLive({ ...untrack(live), ...answers }),
    isLast,
    step: () => SETUP_PAGES.indexOf(visit().page) + 1,
    total: () => {
      if (visit().page === "plan") return SETUP_PAGES.length;
      const sold = id() === null ? null : sellsAfterSize();
      return sold === null ? null : pagesFor(sold).length;
    },
    isFirstVisit: () => visit().page === reached(),
    create,
    changed,
    putBack,
    reread,
    rereadLost,
    save,
    saveAny,
    goOn,
    back,
    leave,
    addPartner,
    checkout,
    redeemed: (to: PaidTier) => {
      setPlanRefusal(null);
      showHeld(to, "code");
    },
  };
}
