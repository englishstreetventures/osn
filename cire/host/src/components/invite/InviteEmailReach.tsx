import { buildInviteMessage } from "@cire/guest-email";
import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import { Stat } from "@shared/ui/ui/stat";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../../lib/api";
import { copyToClipboard } from "../../lib/clipboard";
import {
  ensureHouseholdsLoaded,
  householdsAccessor,
  invalidateHouseholds,
  type OrganiserHouseholdRow,
} from "../../lib/households-store";
import {
  codeReplacedIds,
  codeReplacedLine,
  type InviteEmailPreview,
  leftOut,
  noAddressHeading,
  noAddressIds,
  nobodyReached,
  reachedCount,
  spokenAnswer,
} from "../../lib/invite-reach";
import { CODE_CHANGED_MESSAGE, markHouseholdShared } from "../../lib/mark-shared";
import { CIRE_WEB_URL } from "../../lib/osn";
import { IconButton } from "../ActionTip";
import { FilterSearch } from "../FilterField";
import HollowWait from "../HollowWait";
import { Ban, Copy, Send } from "../icons";
import { StatusMark } from "../StatusMark";

const NOTE_CLASS = "font-body text-text-muted text-ui-xs italic";
const LINE_CLASS = "font-body text-text-muted text-ui-sm leading-ui-snug";
const HEADING_CLASS = "font-body text-text text-ui-sm font-medium";
const LIST_CLASS = "border-border divide-border divide-y overflow-y-auto rounded-sm border";
const NAME_CLASS = "font-body text-text text-ui-sm wrap-anywhere";
const CODE_CLASS = "font-ui-mono text-text-muted text-ui-xs wrap-anywhere";

const PICK_PAUSE_MS = 400;
const ASK_GAP_MS = 1100;

type Refusal = "failed" | "limit" | "forbidden";

const REFUSAL = {
  failed: "Could not check who an invite email would reach.",
  limit: "Too many tries for now. Wait a minute, then try again.",
  forbidden: "Only an owner or an editor can check this.",
} satisfies Readonly<Record<Refusal, string>>;

type Outcome = { key: string } & ({ preview: InviteEmailPreview } | { refusal: Refusal });

const refusalOf = (status: number): Refusal =>
  status === 429 ? "limit" : status === 403 ? "forbidden" : "failed";

const opensInvite = (row: OrganiserHouseholdRow) =>
  row.guestCount > 0 && row.deactivatedAt === null;

const asSent = (line: string | null) => line?.trim() || null;

interface InviteEmailReachProps {
  weddingId: string;
  weddingName: string;
  weddingSlug: string;
  /** The first line as saved — what an email holds and a copy sends. */
  savedLine: string | null;
  /** The first line as typed: while it differs from the saved one, copying
   *  waits. */
  draftLine: string;
  /** Counts the owner's re-mints on this view: each asks again, since it may
   *  have replaced a code an earlier invite email holds. */
  codesRevision?: number;
}

/**
 * Who an invite email would reach: an owner or editor picks every household or
 * some, and reads how many households and addresses the email would reach,
 * which households have no address, who is left out and why, and whose code was
 * replaced after an earlier invite email. It sends nothing.
 *
 * While every household is picked, a wide card draws the list ticked whole, and
 * unticking one picks all the others. A narrow card leaves the list out, so the
 * answer stands right under the choice.
 *
 * It asks as the pick changes: at once for every household, and after a pause
 * for ticks, never less than {@link ASK_GAP_MS} apart, so one tab stays under
 * the route's 60 requests a minute.
 *
 * An answer is drawn only while its key — the pick, the re-mint count and the
 * try — is the current one, so none can stand for a pick it was not asked for.
 *
 * A linked account is counted and never promised the email: some have no
 * address with cire, and the hosts are not told which.
 */
export default function InviteEmailReach(props: InviteEmailReachProps) {
  const { authFetch } = useAuth();
  const [listRead, setListRead] = createSignal<"loading" | "ready" | "failed">("loading");
  const [scope, setScope] = createSignal<"every" | "some">("every");
  const [picked, setPicked] = createSignal<ReadonlySet<string>>(new Set());
  const [query, setQuery] = createSignal("");
  const [gone, setGone] = createSignal(0);
  const [tries, setTries] = createSignal(0);
  const [outcome, setOutcome] = createSignal<Outcome | null>(null);
  const pickId = createUniqueId();
  const answerId = createUniqueId();
  const noAddressId = createUniqueId();
  const leftOutId = createUniqueId();
  const unsavedId = createUniqueId();

  const rows = createMemo(() => householdsAccessor(props.weddingId)() ?? []);
  const byId = createMemo(() => new Map(rows().map((row) => [row.familyId, row])));
  const isPicked = (id: string) => scope() === "every" || picked().has(id);
  const chosen = createMemo(() =>
    rows()
      .map((row) => row.familyId)
      .filter(isPicked),
  );
  const shown = createMemo(() => {
    const wanted = query().trim().toLowerCase();
    return rows()
      .filter((row) => `${row.familyName} ${row.publicId}`.toLowerCase().includes(wanted))
      .map((row) => row.familyId);
  });
  const allShownPicked = () => shown().length > 0 && shown().every(isPicked);

  const body = createMemo(() => {
    if (listRead() !== "ready" || rows().length === 0) return null;
    if (scope() === "every") return JSON.stringify({ households: "all" });
    return chosen().length > 0 ? JSON.stringify({ households: chosen() }) : null;
  });
  const key = createMemo(() => {
    const asks = body();
    return asks === null ? null : `${props.codesRevision ?? 0} ${tries()} ${asks}`;
  });
  const current = createMemo(() => {
    const last = outcome();
    return last !== null && last.key === key() ? last : null;
  });
  const preview = () => {
    const now = current();
    return now !== null && "preview" in now ? now.preview : null;
  };
  const refusal = () => {
    const now = current();
    return now !== null && "refusal" in now ? now.refusal : null;
  };
  const unsaved = () => asSent(props.draftLine) !== asSent(props.savedLine);

  let readSeq = 0;
  async function readList(retried = false): Promise<void> {
    const mine = ++readSeq;
    try {
      const loaded = await ensureHouseholdsLoaded(props.weddingId, async () => {
        const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/households")));
        if (res.status === 401) {
          redirectToLogin();
          throw new Error("unauthenticated");
        }
        if (!res.ok) throw new Error(`Could not load households (${res.status})`);
        return (await res.json()) as OrganiserHouseholdRow[];
      });
      if (mine !== readSeq) return;
      if (!loaded && !retried) return await readList(true);
      setListRead(loaded ? "ready" : "failed");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      if (mine === readSeq) setListRead("failed");
    }
  }
  createEffect(
    () => props.codesRevision,
    () => {
      setListRead("loading");
      void untrack(() => readList());
    },
  );

  function rereadIfListMoved(asks: string, answered: InviteEmailPreview) {
    const known = new Set(answered.households.map((household) => household.familyId));
    const missing = chosen().filter((id) => !known.has(id));
    const unnamed = answered.households.some((household) => !byId().has(household.familyId));
    if (missing.length === 0 && !unnamed) return;
    if (scope() === "some" && asks === body()) setGone(missing.length);
    invalidateHouseholds(props.weddingId);
    void readList();
  }

  async function ask(asks: string, forKey: string, stop: AbortSignal) {
    const settle = (result: { preview: InviteEmailPreview } | { refusal: Refusal }) => {
      if (!stop.aborted) setOutcome({ key: forKey, ...result });
    };
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/invite-email/preview")), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: asks,
        signal: stop,
      });
      if (stop.aborted) return;
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) return settle({ refusal: refusalOf(res.status) });
      const answered = (await res.json()) as InviteEmailPreview;
      if (!Array.isArray(answered.households)) return settle({ refusal: "failed" });
      if (stop.aborted) return;
      settle({ preview: answered });
      rereadIfListMoved(asks, answered);
    } catch (err) {
      if (stop.aborted) return;
      if (isAuthExpired(err)) return redirectToLogin();
      settle({ refusal: "failed" });
    }
  }

  let askedAt = Number.NEGATIVE_INFINITY;
  createEffect(
    () => ({ asks: body(), forKey: key(), pause: scope() === "every" ? 0 : PICK_PAUSE_MS }),
    ({ asks, forKey, pause }) => {
      if (asks === null || forKey === null) return;
      const stop = new AbortController();
      const wait = Math.max(pause, askedAt + ASK_GAP_MS - performance.now());
      const timer = setTimeout(() => {
        askedAt = performance.now();
        void ask(asks, forKey, stop.signal);
      }, wait);
      return () => {
        clearTimeout(timer);
        stop.abort();
      };
    },
  );

  function pick(ids: readonly string[], on: boolean) {
    const next = new Set(chosen());
    setGone(0);
    setScope("some");
    setPicked(() => {
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function copy(row: OrganiserHouseholdRow) {
    if (unsaved()) return;
    const message = buildInviteMessage({
      weddingName: props.weddingName,
      familyCode: row.publicId,
      weddingSlug: props.weddingSlug,
      webOrigin: CIRE_WEB_URL,
      customMessage: props.savedLine,
    });
    if (!(await copyToClipboard(message))) {
      toast.error(
        "Couldn't copy automatically. Choose the household above and copy its message by hand.",
      );
      return;
    }
    toast.success(`Copied ${row.familyName}'s invite message`);
    if ((await markHouseholdShared(authFetch, props.weddingId, row)) !== "code_changed") return;
    toast.error(CODE_CHANGED_MESSAGE);
    await readList();
    setTries((n) => n + 1);
  }

  const copyRow = (id: string) => (
    <Show when={byId().get(id)}>
      {(row) => (
        <li class="flex min-h-10 items-center gap-3 px-3 py-1.5">
          <span class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
            <span data-household class={NAME_CLASS}>
              {row().familyName}
            </span>
            <span class={CODE_CLASS}>{row().publicId}</span>
          </span>
          <Show
            when={opensInvite(row())}
            fallback={
              <Show
                when={row().deactivatedAt !== null}
                fallback={<span class={`${LINE_CLASS} shrink-0`}>No guests</span>}
              >
                <StatusMark tone="no" glyph={Ban} label="Deactivated" />
              </Show>
            }
          >
            <Show when={row().codeSharedAt !== null}>
              <StatusMark tone="maybe" glyph={Send} label="Sent" />
            </Show>
            <IconButton
              label={`Copy ${row().familyName}'s invite message`}
              variant="quiet"
              size="icon"
              aria-disabled={unsaved() ? "true" : undefined}
              aria-describedby={unsaved() ? unsavedId : undefined}
              onClick={() => void copy(row())}
            >
              <Copy aria-hidden="true" strokeWidth={1.75} class="size-4" />
            </IconButton>
          </Show>
        </li>
      )}
    </Show>
  );

  const figures = (reached: number, of: number, addresses: number, linked: number) => (
    <div class="flex flex-wrap gap-x-8 gap-y-4">
      <Stat value={reached} label={reached === 1 ? "household" : "households"} hint={`of ${of}`} />
      <Stat value={addresses} label={addresses === 1 ? "address" : "addresses"} />
      <Show when={linked > 0}>
        <Stat
          value={linked}
          label={linked === 1 ? "linked account" : "linked accounts"}
          hint="The email may not get to them"
        />
      </Show>
    </div>
  );

  const answerView = (answered: () => InviteEmailPreview) => {
    const noAddress = createMemo(() => noAddressIds(answered()));
    const replaced = createMemo(() => codeReplacedIds(answered()));
    const copyable = () =>
      noAddress().filter((id) => {
        const row = byId().get(id);
        return row !== undefined && opensInvite(row);
      }).length;
    return (
      <>
        <Show when={answered().delivery === "off"}>
          <Notice size="sm">
            Email isn't set up yet. These counts still hold, and you can still copy each household's
            message.
          </Notice>
        </Show>
        <Show
          when={reachedCount(answered()) > 0}
          fallback={<p class="font-body text-text text-ui-base">{nobodyReached(answered())}</p>}
        >
          {figures(
            reachedCount(answered()),
            answered().households.length,
            answered().addresses,
            answered().linkedAccounts,
          )}
        </Show>
        <Show when={unsaved()}>
          <p id={unsavedId} class={NOTE_CLASS}>
            The first line has changes you haven't saved. An invite email would hold the saved line.
            Save the invite to copy a message here.
          </p>
        </Show>
        <Show when={replaced().length > 0}>
          <div class="flex flex-col gap-2">
            <Notice tone="warn" size="sm">
              {codeReplacedLine(replaced().length)}
            </Notice>
            <ul aria-label="Households with a new code" class={`${LIST_CLASS} max-h-72`}>
              <For each={replaced()}>{copyRow}</For>
            </ul>
          </div>
        </Show>
        <Show when={noAddress().length > 0}>
          <div class="flex flex-col gap-2">
            <div class="flex flex-col gap-0.5">
              <h4 id={noAddressId} class={HEADING_CLASS}>
                {noAddressHeading(noAddress().length)}
              </h4>
              <Show when={copyable() > 0}>
                <p class={LINE_CLASS}>
                  {noAddress().length === 1
                    ? "Copy its message by hand."
                    : "Copy each one's message by hand."}
                </p>
              </Show>
            </div>
            <ul aria-labelledby={noAddressId} class={`${LIST_CLASS} max-h-72`}>
              <For each={noAddress()}>{copyRow}</For>
            </ul>
          </div>
        </Show>
        <Show when={leftOut(answered())}>
          {(out) => (
            <div class="flex flex-col gap-2">
              <h4 id={leftOutId} class={HEADING_CLASS}>
                {out().heading}
              </h4>
              <ul
                aria-labelledby={leftOutId}
                class={`${LINE_CLASS} flex list-disc flex-col gap-1 pl-4`}
              >
                <For each={out().reasons}>{(reason) => <li>{reason}</li>}</For>
              </ul>
            </div>
          )}
        </Show>
      </>
    );
  };

  const picker = () => (
    <div class={`flex-col gap-2 ${scope() === "every" ? "hidden @3xl/builder:flex" : "flex"}`}>
      <div class="flex items-center gap-2">
        <FilterSearch
          type="search"
          aria-label="Search households"
          placeholder="Name or code…"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <Button
          variant="subtle"
          size="sm"
          type="button"
          class="shrink-0"
          onClick={() => pick(shown(), !allShownPicked())}
        >
          {`${allShownPicked() ? "Clear" : "Pick"} all${query().trim() ? " shown" : ""}`}
        </Button>
      </div>
      <Show
        when={shown().length > 0}
        fallback={<p class={NOTE_CLASS}>No household matches “{query().trim()}”.</p>}
      >
        <div
          role="group"
          aria-label="Households to check"
          class={`${LIST_CLASS} max-h-72 @3xl/builder:max-h-96`}
        >
          <For each={shown()}>
            {(id) => (
              <div class="px-3 py-2 max-md:py-3">
                <Checkbox
                  box="native"
                  size="sm"
                  touch
                  checked={isPicked(id)}
                  onChange={(on) => pick([id], on)}
                  label={
                    <span class="flex flex-wrap items-baseline gap-x-3">
                      <span data-household class="wrap-anywhere">
                        {byId().get(id)?.familyName}
                      </span>
                      <span class={CODE_CLASS}>{byId().get(id)?.publicId}</span>
                    </span>
                  }
                />
              </div>
            )}
          </For>
        </div>
      </Show>
      <p class="font-body text-text-muted text-ui-xs tabular-nums">
        {`${chosen().length} of ${rows().length} picked`}
      </p>
      <Show when={gone() > 0}>
        <p class={NOTE_CLASS}>
          {gone() === 1
            ? "1 household you picked is no longer on your guest list."
            : `${gone()} households you picked are no longer on your guest list.`}
        </p>
      </Show>
    </div>
  );

  return (
    <Switch>
      <Match when={listRead() === "failed"}>
        <p class={NOTE_CLASS}>Could not load the households. Refresh to try again.</p>
      </Match>
      <Match when={listRead() === "ready" && rows().length === 0}>
        <p class={NOTE_CLASS}>No households to check yet.</p>
      </Match>
      <Match when>
        <div
          class="flex min-w-0 flex-col gap-6 @3xl/builder:grid @3xl/builder:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] @3xl/builder:gap-8"
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
              event.preventDefault();
            }
          }}
        >
          <section aria-labelledby={pickId} class="flex min-w-0 flex-col gap-4">
            <Eyebrow as="h3" id={pickId}>
              Pick households
            </Eyebrow>
            <RadioGroup
              box="native"
              size="sm"
              touch
              aria-labelledby={pickId}
              value={scope()}
              onChange={(next) => {
                setGone(0);
                setScope(next === "some" ? "some" : "every");
              }}
            >
              <RadioGroupItem
                value="every"
                label={rows().length > 0 ? `Every household (${rows().length})` : "Every household"}
              />
              <RadioGroupItem value="some" label="Some households" />
            </RadioGroup>
            <Show when={listRead() === "ready"}>{picker()}</Show>
          </section>
          <section
            aria-labelledby={answerId}
            class="border-border flex min-w-0 flex-col gap-6 border-t pt-6 @3xl/builder:border-t-0 @3xl/builder:border-l @3xl/builder:pt-0 @3xl/builder:pl-8"
          >
            <Eyebrow as="h3" id={answerId}>
              The email would reach
            </Eyebrow>
            <output class="sr-only">
              {(() => {
                const answered = preview();
                return answered ? spokenAnswer(answered) : "";
              })()}
            </output>
            <Switch
              fallback={
                <HollowWait says="Checking who the email would reach">
                  {figures(38, 47, 61, 0)}
                </HollowWait>
              }
            >
              <Match when={listRead() === "ready" && key() === null}>
                <p class={LINE_CLASS}>
                  Pick at least one household to see who an invite email would reach.
                </p>
              </Match>
              <Match when={refusal()}>
                {(why) => (
                  <Notice
                    tone={why() === "limit" ? "warn" : "danger"}
                    size="sm"
                    alert
                    action={
                      why() === "forbidden" ? undefined : (
                        <NoticeAction onClick={() => setTries((n) => n + 1)}>
                          Try again
                        </NoticeAction>
                      )
                    }
                  >
                    {REFUSAL[why()]}
                  </Notice>
                )}
              </Match>
              <Match when={preview()}>{(answered) => answerView(answered)}</Match>
            </Switch>
          </section>
        </div>
      </Match>
    </Switch>
  );
}
