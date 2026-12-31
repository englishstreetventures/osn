import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Skeleton from "@cire/ui/skeleton";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Chip } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import {
  createEffect,
  createSignal,
  createUniqueId,
  flush,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import {
  addHostError,
  readRefusalBody,
  refusedPeopleLimit,
  seatRefusalMessage,
} from "../lib/host-refusals";
import {
  freshHostsPanel,
  type HostPanelRow,
  type HostSeat,
  invalidateHosts,
  invalidateHostsPanel,
  refuseHostsPanel,
  setFreshHosts,
  setFreshHostsPanel,
} from "../lib/hosts-store";
import type { InAppLink } from "../lib/link-click";
import { useMembersChanged } from "../lib/members-changed";
import {
  atPeopleLimit,
  peopleCountLabel,
  peopleLimitMessage,
  type PeopleLimit,
  readPeopleLimit,
  upgradeTierFor,
} from "../lib/people-limit";
import {
  readRunSheetScope,
  RUN_SHEET_SCOPE_COPY,
  RUN_SHEET_SCOPES,
  type RunSheetScope,
} from "../lib/run-sheet-scope";
import { markRunSheetStale } from "../lib/run-sheet-store";
import { invalidateTasks, peekCachedTasks } from "../lib/tasks-store";
import { type PaidTier, type Tier, TIER_LABEL, tierAtLeast } from "../lib/tiers";
import { haptic } from "../lib/touch-feedback";
import {
  ASSIGNABLE_ROLES,
  type AssignableRole,
  assignableRolesFor,
  needsRoleChangeConfirmation,
  NEW_SEAT_ROLE,
  normaliseWeddingRole,
  ROLE_COPY,
  surfacesFor,
  type WeddingRole,
} from "../lib/wedding-roles";
import { TipNote } from "./ActionTip";
import { BenchPage, sideHeadingClass } from "./Bench";
import ConfirmOwner from "./ConfirmOwner";
import HandleSearch from "./HandleSearch";
import { PlanFullHelp } from "./HelpWithPage";
import LeaveWedding from "./LeaveWedding";
import PayoutHolderNote, { payoutHolderSentence } from "./PayoutHolderNote";
import SectionIntro from "./SectionIntro";
import UpgradeDialog from "./UpgradeDialog";

const HOST_ROW_CLASS = `${cardClass({ padding: "sm" })} flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2`;

type HostRow = HostPanelRow;

interface PendingPromotion {
  host: HostRow;
  to: AssignableRole;
  ownSeat: boolean;
}

const withKnownRole = (host: HostRow): HostRow => ({
  ...host,
  role: normaliseWeddingRole(host.role),
});

function asSeats(rows: readonly HostRow[]): HostSeat[] | null {
  const seats: HostSeat[] = [];
  for (const { hostId, osnProfileId, handle, displayName, avatarUrl, role } of rows) {
    if (!hostId) return null;
    seats.push({ hostId, osnProfileId, handle, displayName, avatarUrl, role });
  }
  return seats;
}

const ownersFirst = (rows: readonly HostRow[]): HostRow[] =>
  rows.toSorted((a, b) => Number(b.role === "owner") - Number(a.role === "owner"));

interface Refusal {
  message: string | null;
  peopleLimit: PeopleLimit | null;
  holdsPayoutAccount: boolean;
}

async function readRefusal(res: Response): Promise<Refusal> {
  const body = await readRefusalBody(res);
  return {
    message: seatRefusalMessage(body),
    peopleLimit: refusedPeopleLimit(body),
    holdsPayoutAccount: body?.error === "holds_payout_account",
  };
}

async function peopleLimitIn(res: Response): Promise<PeopleLimit | null> {
  const body = (await res.json().catch(() => null)) as { peopleLimit?: unknown } | null;
  return readPeopleLimit(body?.peopleLimit);
}

interface HostsPanelProps {
  weddingId: string;
  /** The signed-in organiser's role on this wedding. `surfacesFor()` turns it
   *  into what this panel offers: adding someone, and changing or removing a
   *  seat, are an owner's alone (`weddingOwner()` on every one of those
   *  routes). Not named `role`: on a JSX element that reads as an ARIA role. */
  callerRole: WeddingRole;
  /** True for every seat holder (`weddingSeat()` on `DELETE /hosts/me`). An
   *  owner may leave too while another owner remains; the API refuses the last
   *  owner with 409 `last_owner`. */
  canLeave?: boolean;
  /** Called once the caller has left the wedding, after the confirmation
   *  toast. The parent drops the wedding from the organiser's list, which
   *  unmounts this panel and releases the wedding's cached rows. */
  onLeft?: () => void;
  /** Called with the caller's new role once the API has changed their OWN
   *  seat — an owner stepping down. The parent patches the wedding's role, and
   *  every view re-derives what it offers from it, this panel included. */
  onOwnRoleChanged?: (role: WeddingRole) => void;
  /** The wedding's plan tier. A helper sees only the run sheet, which comes
   *  with Gold, so below it the role is still offered but says so. Absent
   *  says nothing. */
  tier?: Tier;
  /** Money gifts, where the payout account's holder hands it over: drawn only
   *  where the reader can open it (the registry comes with Gold). */
  moneyGifts?: InAppLink;
}

/**
 * Hosts section of a wedding's dashboard. Lists everyone seated on the wedding,
 * owners first; owners alone add someone by Musubi handle, change a role or remove
 * a seat, and anyone seated here can leave.
 *
 * Owners are equals: any owner can make another, demote or remove one, or step
 * down from their own seat — and the API refuses whichever change would leave
 * the wedding with no owner. Everyone else sees the list and nothing to change
 * in it. Offering a control here that the API would 403 is the failure this
 * mirroring avoids.
 *
 * The owner who holds the wedding's Stripe account cannot leave, be removed or
 * stop being an owner until it is handed over (409 `holds_payout_account`).
 * `GET /hosts` marks their seat `payoutHolder` for an owner reading it, so
 * their remove and role controls, and their own leave and step-down, are
 * `aria-disabled` with a note saying why and pointing at Money gifts: still
 * reachable, so a keyboard or screen-reader user can find the reason. A page
 * read before the account was connected learns it from the refusal, and marks
 * the seat then.
 */
export default function HostsPanel(props: HostsPanelProps) {
  const { authFetch, activeProfileId } = useAuth();
  const surfaces = () => surfacesFor(props.callerRole);
  const canManage = () => surfaces().canManage;
  const grantable = () => assignableRolesFor(props.callerRole);
  const helperNeedsGold = () => props.tier !== undefined && !tierAtLeast(props.tier, "gold");
  const isMe = (host: HostRow) => host.osnProfileId === activeProfileId();
  const opened = untrack(() => freshHostsPanel(props.weddingId));
  const [hosts, setHosts] = createSignal<HostRow[]>(opened ? ownersFirst(opened.rows) : []);
  const [loading, setLoading] = createSignal(!opened);
  const [error, setError] = createSignal<string | null>(null);
  const [handle, setHandle] = createSignal("");
  const [adding, setAdding] = createSignal(false);
  const [addError, setAddError] = createSignal<string | null>(null);
  const [roleBusyId, setRoleBusyId] = createSignal<string | null>(null);
  const [pending, setPending] = createSignal<PendingPromotion | null>(null);
  const shownPromotion = heldWhileClosing(pending);
  const [scopeWrites, setScopeWrites] = createSignal<ReadonlyMap<string, RunSheetScope>>(new Map());
  const [scopesSet, setScopesSet] = createSignal<ReadonlyMap<HostRow, RunSheetScope>>(new Map());
  const [pendingScope, setPendingScope] = createSignal<HostRow | null>(null);
  const shownScope = heldWhileClosing(pendingScope);
  const [total, setTotal] = createSignal(opened?.total ?? 0);
  const truncated = () => total() > hosts().length;
  const hasCohosts = () => hosts().some((h) => h.role !== "owner");

  const [peopleLimit, setPeopleLimit] = createSignal<PeopleLimit | null>(
    opened?.peopleLimit ?? null,
  );
  const keepPeopleLimit = (next: PeopleLimit | null) => {
    if (next) setPeopleLimit(next);
  };
  const atLimit = () => {
    const limit = peopleLimit();
    return limit !== null && atPeopleLimit(limit);
  };
  const canAddSecondOwner = () => {
    const limit = peopleLimit();
    return (
      limit !== null &&
      limit.used === limit.limit &&
      hosts().filter((h) => h.role === "owner").length < 2
    );
  };
  const showsAddForm = () => canManage() && (!atLimit() || canAddSecondOwner());
  let limitNotice: HTMLDivElement | undefined;
  const [limitJustReached, setLimitJustReached] = createSignal(false);
  const noticeIfFormGone = (hadForm: boolean) => {
    flush();
    if (!hadForm || showsAddForm()) return;
    setLimitJustReached(true);
    flush();
    limitNotice?.focus();
  };
  const [offer, setOffer] = createSignal<PaidTier | null>(null);
  const [pendingOwnerAdd, setPendingOwnerAdd] = createSignal<string | null>(null);
  const addErrors = () => {
    const message = addError();
    return message ? [message] : undefined;
  };

  const endpoint = () => apiUrl(weddingPath(props.weddingId, "/hosts"));

  let loadSeq = 0;
  let newestRead = 0;
  let writesOut = 0;
  let readOwed = false;

  function beginWrite(): () => void {
    writesOut += 1;
    loadSeq += 1;
    return () => {
      writesOut -= 1;
      if (readOwed) {
        readOwed = false;
        void loadHosts(false);
      }
    };
  }

  function setLocalHosts(update: (prev: HostRow[]) => HostRow[]): void {
    setHosts(update);
  }

  async function loadHosts(first: boolean) {
    if (!first && writesOut > 0) {
      readOwed = true;
      return;
    }
    const seq = ++loadSeq;
    newestRead = seq;
    try {
      const res = await authFetch(endpoint());
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error("Failed to load");
      const body = (await res.json()) as {
        hosts: HostRow[];
        total?: number;
        peopleLimit?: unknown;
      };
      if (seq !== loadSeq) {
        if (seq === newestRead) void loadHosts(false);
        return;
      }
      const rows = body.hosts.map(withKnownRole);
      setFreshHostsPanel(props.weddingId, {
        rows,
        total: body.total ?? body.hosts.length,
        peopleLimit: readPeopleLimit(body.peopleLimit),
      });
      const onScreen = new Map(untrack(hosts).map((h) => [h.osnProfileId, h]));
      setHosts(
        ownersFirst(
          rows.map((row) => {
            const shown = onScreen.get(row.osnProfileId);
            return shown && showsAs(shown, row) ? shown : row;
          }),
        ),
      );
      const seats = asSeats(rows);
      if (seats) setFreshHosts(props.weddingId, seats);
      keepPeopleLimit(readPeopleLimit(body.peopleLimit));
      setTotal(body.total ?? body.hosts.length);
      setError(null);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      refuseHostsPanel(props.weddingId);
      if (first && seq === loadSeq) setError("Could not load hosts. Is the API running?");
    } finally {
      if (first) setLoading(false);
    }
  }

  onSettled(() => {
    if (!opened) void loadHosts(true);
  });

  createEffect(
    useMembersChanged(),
    () => {
      void loadHosts(false);
    },
    { defer: true },
  );

  function add(e: Event) {
    e.preventDefault();
    const value = handle().trim();
    if (!value) {
      setAddError("Enter a Musubi handle, like @alice.");
      return;
    }
    setAddError(null);
    if (canAddSecondOwner()) {
      setPendingOwnerAdd(value);
      return;
    }
    void submitAdd(value, NEW_SEAT_ROLE);
  }

  async function submitAdd(value: string, role: AssignableRole) {
    setAddError(null);
    setAdding(true);
    const hadForm = showsAddForm();
    const done = beginWrite();
    try {
      const res = await authFetch(endpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handle: `@${value}`, role }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        haptic("reject");
        const body = await readRefusalBody(res);
        setAddError(addHostError(res.status, body, value));
        if (res.status === 409) {
          keepPeopleLimit(refusedPeopleLimit(body));
          noticeIfFormGone(hadForm);
        }
        return;
      }
      const body = (await res.json()) as { host: HostRow; peopleLimit?: unknown };
      const added = withKnownRole(body.host);
      setLocalHosts((prev) => ownersFirst([...prev, added]));
      invalidateHosts(props.weddingId);
      keepPeopleLimit(readPeopleLimit(body.peopleLimit));
      noticeIfFormGone(hadForm);
      setHandle("");
      haptic("commit");
      toast.success(
        `Added ${added.handle ? `@${added.handle}` : "host"} as a ${ROLE_COPY[
          added.role
        ].label.toLowerCase()}. Change that from their row.`,
      );
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      setAddError("Could not add them. Is the API running?");
    } finally {
      setAdding(false);
      done();
    }
  }

  function markPayoutHolder(profileId: string): void {
    setHosts((prev) =>
      prev.map((h) => (h.osnProfileId === profileId ? { ...h, payoutHolder: true } : h)),
    );
    invalidateHostsPanel(props.weddingId);
  }

  const holderSentence = (host: HostRow) => payoutHolderSentence(isMe(host) ? null : nameOf(host));
  const holderNoteId = (host: HostRow) => `payout-holder-note-${host.osnProfileId}`;

  async function remove(host: HostRow) {
    const label = host.handle ? `@${host.handle}` : host.osnProfileId;
    const done = beginWrite();
    try {
      const res = await authFetch(`${endpoint()}/${encodeURIComponent(host.osnProfileId)}`, {
        method: "DELETE",
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        haptic("reject");
        const refusal = await readRefusal(res);
        if (refusal.holdsPayoutAccount) {
          markPayoutHolder(host.osnProfileId);
          toast.error(holderSentence(host));
          return;
        }
        toast.error(refusal.message ?? "Could not remove that host. Please try again.");
        return;
      }
      keepPeopleLimit(await peopleLimitIn(res));
      setLocalHosts((prev) => prev.filter((h) => h.osnProfileId !== host.osnProfileId));
      const { hostId } = host;
      if (
        hostId === undefined ||
        peekCachedTasks(props.weddingId)?.some((t) => t.assigneeHostIds.includes(hostId))
      ) {
        invalidateTasks(props.weddingId);
      }
      markRunSheetStale(props.weddingId);
      invalidateHosts(props.weddingId);
      haptic("commit");
      toast.success(`Removed ${label}.`);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      toast.error("Could not remove that host. Is the API running?");
    } finally {
      done();
    }
  }

  const nameOf = (host: HostRow) => (host.handle ? `@${host.handle}` : host.osnProfileId);

  const scopeOf = (host: HostRow): RunSheetScope =>
    scopesSet().get(host) ?? readRunSheetScope(host.runSheetScope, "own");

  const showsAs = (shown: HostRow, read: HostRow): boolean => {
    const fields = new Set([...Object.keys(shown), ...Object.keys(read)]) as Set<keyof HostRow>;
    fields.delete("runSheetScope");
    for (const field of fields) if (shown[field] !== read[field]) return false;
    const showing = untrack(scopeWrites).get(shown.osnProfileId) ?? untrack(() => scopeOf(shown));
    return showing === readRunSheetScope(read.runSheetScope, "own");
  };

  const scopeShownFor = (host: HostRow): RunSheetScope =>
    pendingScope()?.osnProfileId === host.osnProfileId
      ? "full"
      : (scopeWrites().get(host.osnProfileId) ?? scopeOf(host));

  function selectScope(host: HostRow, select: HTMLSelectElement) {
    if (scopeWrites().has(host.osnProfileId)) {
      select.value = scopeShownFor(host);
      return;
    }
    const next = select.value as RunSheetScope;
    if (next === "full") {
      setPendingScope(host);
      return;
    }
    void changeScope(host, next);
  }

  async function changeScope(host: HostRow, next: RunSheetScope) {
    setScopeWrites((writes) => new Map(writes).set(host.osnProfileId, next));
    const done = beginWrite();
    try {
      const res = await authFetch(
        `${endpoint()}/${encodeURIComponent(host.osnProfileId)}/run-sheet-scope`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scope: next }),
        },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        haptic("reject");
        const refusal = await readRefusal(res);
        toast.error(refusal.message ?? "Could not change what they see. Please try again.");
        return;
      }
      haptic("commit");
      setScopesSet((set) => new Map(set).set(host, next));
      invalidateHostsPanel(props.weddingId);
      toast.success(`${nameOf(host)} now sees ${RUN_SHEET_SCOPE_COPY[next].phrase}.`);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      toast.error("Could not change what they see. Is the API running?");
    } finally {
      setScopeWrites((writes) => {
        const left = new Map(writes);
        left.delete(host.osnProfileId);
        return left;
      });
      done();
    }
  }

  const pendingRoleFor = (host: HostRow): AssignableRole | null => {
    const promotion = pending();
    return promotion?.host.osnProfileId === host.osnProfileId ? promotion.to : null;
  };

  function selectRole(host: HostRow, nextRole: AssignableRole) {
    if (nextRole === host.role) return;
    const ownSeat = isMe(host);
    if (needsRoleChangeConfirmation(host.role, nextRole, ownSeat)) {
      setPending({ host, to: nextRole, ownSeat });
      return;
    }
    void changeRole(host, nextRole);
  }

  async function changeRole(host: HostRow, nextRole: AssignableRole) {
    const label = nameOf(host);
    setRoleBusyId(host.osnProfileId);
    const done = beginWrite();
    try {
      const res = await authFetch(`${endpoint()}/${encodeURIComponent(host.osnProfileId)}/role`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: nextRole }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        haptic("reject");
        const refusal = await readRefusal(res);
        keepPeopleLimit(refusal.peopleLimit);
        if (refusal.holdsPayoutAccount) {
          markPayoutHolder(host.osnProfileId);
          toast.error(holderSentence(host));
          return;
        }
        setLocalHosts((prev) =>
          prev.map((h) => (h.osnProfileId === host.osnProfileId ? { ...h } : h)),
        );
        toast.error(refusal.message ?? "Could not change that host's role. Please try again.");
        return;
      }
      const answer = (await res.json().catch(() => null)) as {
        peopleLimit?: unknown;
        host?: { runSheetScope?: unknown } | null;
      } | null;
      keepPeopleLimit(readPeopleLimit(answer?.peopleLimit));
      haptic("commit");
      setLocalHosts((prev) =>
        ownersFirst(
          prev.map((h) =>
            h.osnProfileId === host.osnProfileId
              ? {
                  ...h,
                  role: nextRole,
                  runSheetScope: readRunSheetScope(answer?.host?.runSheetScope, "own"),
                }
              : h,
          ),
        ),
      );
      invalidateHosts(props.weddingId);
      if (isMe(host)) {
        toast.success(
          `You are now ${anArticleFor(nextRole)} ${ROLE_COPY[nextRole].label.toLowerCase()}.`,
        );
        props.onOwnRoleChanged?.(nextRole);
        return;
      }
      toast.success(
        `${label} is now ${anArticleFor(nextRole)} ${ROLE_COPY[nextRole].label.toLowerCase()}.`,
      );
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      toast.error("Could not change that host's role. Is the API running?");
    } finally {
      setRoleBusyId(null);
      done();
    }
  }

  return (
    <>
      <BenchPage label="What each role can do" side={<RolesCard needsGold={helperNeedsGold()} />}>
        <div class="flex flex-col gap-8">
          <div class="tight:sr-only">
            <SectionIntro
              title="Share this wedding's dashboard"
              description={
                canManage()
                  ? "Invite a partner or planner to help. Pick someone from your Musubi connections, or add them by handle — everyone joins as a viewer, and an owner sets what they can do from their row. A wedding can have more than one owner, all equal: any of you can change a role or remove someone."
                  : "These people help run this wedding. Adding someone, changing a role or removing a seat is an owner's call."
              }
            />
          </div>

          <Show when={peopleLimit()}>
            {(limit) => (
              <p class="font-body text-text-muted text-ui-sm">
                <span class="text-text">{peopleCountLabel(limit())}</span> on this wedding's plan.
                The first two owners don't count.
              </p>
            )}
          </Show>

          <Show when={canManage() && atLimit() ? peopleLimit() : null}>
            {(limit) => (
              <div ref={limitNotice} tabindex="-1">
                <Notice
                  tone="info"
                  alert={limitJustReached()}
                  action={
                    <div class="mt-3 flex flex-wrap gap-2 empty:hidden">
                      <Show when={upgradeTierFor(limit())}>
                        {(tier) => (
                          <Button
                            variant="primary"
                            size="sm"
                            type="button"
                            onClick={() => setOffer(tier())}
                          >
                            Upgrade to {TIER_LABEL[tier()]}
                          </Button>
                        )}
                      </Show>
                      <PlanFullHelp look="button" />
                    </div>
                  }
                >
                  <p>
                    {peopleLimitMessage(limit())}
                    {canAddSecondOwner()
                      ? " You can still add a second owner: the first two owners don't count."
                      : ""}
                  </p>
                </Notice>
              </div>
            )}
          </Show>

          <Show when={showsAddForm()}>
            <form class="flex flex-col gap-3" onSubmit={add}>
              <HandleSearch
                label="Musubi handle"
                value={handle()}
                errors={addErrors()}
                disabled={adding()}
                onValue={(value, picked) => {
                  setHandle(value);
                  if (!picked) setAddError(null);
                }}
              >
                <Button type="submit" variant="primary" size="form" disabled={adding()}>
                  {adding() ? "Adding…" : canAddSecondOwner() ? "Add as owner" : "Add host"}
                </Button>
              </HandleSearch>
            </form>
          </Show>

          <div class="flex flex-col gap-8 empty:hidden" aria-busy={loading() ? "true" : undefined}>
            <Show when={loading()}>
              <div class="flex flex-col gap-2">
                <For each={[1, 2]}>{() => <Skeleton class="h-17" />}</For>
              </div>
            </Show>

            <Show when={error()}>
              <Notice tone="danger" alert>
                {error()}
              </Notice>
            </Show>

            <Show when={!loading() && !error()}>
              <Show when={truncated()}>
                <Notice tone="danger" alert>
                  Showing {hosts().length} of {total()} co-hosts. Contact support — some seats on
                  this wedding aren&apos;t listed here and can&apos;t be removed from this screen.
                </Notice>
              </Show>
              <Show when={hosts().length > 0}>
                <ul class="auto-grid [--auto-grid-gap:0.5rem] [--auto-grid-min:28rem]">
                  <For each={hosts()}>
                    {(host) => (
                      <li
                        class={[
                          HOST_ROW_CLASS,
                          { "border-gold-mark/40 bg-gold/5": host.role === "owner" },
                        ]}
                      >
                        <span class="font-body text-text text-ui-base flex max-w-full min-w-0 flex-wrap items-center gap-3">
                          {host.handle ? (
                            <span class="text-gold-ink min-w-0 wrap-anywhere">@{host.handle}</span>
                          ) : (
                            <span class="text-text-muted text-ui-sm min-w-0 wrap-anywhere">
                              Musubi profile id{" "}
                              <span class="tracking-ui-wide font-ui-mono">{host.osnProfileId}</span>
                            </span>
                          )}
                          <Show when={isMe(host)}>
                            <span class="font-body text-text-muted text-ui-xs tracking-ui-wide">
                              you
                            </span>
                          </Show>
                          <TipNote text={ROLE_COPY[host.role].summary}>
                            <Chip
                              variant={host.role === "owner" ? "filled" : "outline"}
                              tone="accent"
                            >
                              {ROLE_COPY[host.role].label}
                            </Chip>
                          </TipNote>
                          <Show
                            when={
                              canManage() &&
                              host.addedByOsnProfileId &&
                              host.addedByOsnProfileId !== host.osnProfileId &&
                              (host.addedByHandle ?? host.addedByOsnProfileId)
                            }
                          >
                            {(addedBy) => (
                              <span class="font-body text-text-muted text-ui-xs tracking-ui-wide">
                                added by {host.addedByHandle ? `@${host.addedByHandle}` : addedBy()}
                              </span>
                            )}
                          </Show>
                        </span>
                        <Show when={canManage()}>
                          <span class="flex items-center gap-3">
                            <Select
                              size="form-compact"
                              value={pendingRoleFor(host) ?? host.role}
                              disabled={roleBusyId() === host.osnProfileId}
                              aria-describedby={host.payoutHolder ? holderNoteId(host) : undefined}
                              aria-label={
                                isMe(host)
                                  ? "Your role on this wedding"
                                  : `Role for ${nameOf(host)}`
                              }
                              onChange={(e) =>
                                selectRole(host, e.currentTarget.value as AssignableRole)
                              }
                            >
                              <For each={grantable()}>
                                {(option) => (
                                  <option value={option}>
                                    {roleOption(option, helperNeedsGold())}
                                  </option>
                                )}
                              </For>
                            </Select>
                            <Show when={!isMe(host)}>
                              <Button
                                variant="subtle"
                                size="sm"
                                type="button"
                                onClick={() => void remove(host)}
                                aria-describedby={
                                  host.payoutHolder ? holderNoteId(host) : undefined
                                }
                                aria-label={`Remove ${host.handle ? `@${host.handle}` : "host"}`}
                              >
                                Remove
                              </Button>
                            </Show>
                          </span>
                        </Show>
                        <Show when={canManage() && host.payoutHolder}>
                          <PayoutHolderNote
                            id={holderNoteId(host)}
                            name={isMe(host) ? null : nameOf(host)}
                            moneyGifts={props.moneyGifts}
                            class="basis-full"
                          />
                        </Show>
                        <Show when={host.role === "helper"}>
                          <Show
                            when={canManage()}
                            fallback={
                              <span class="font-body text-text-muted text-ui-xs tracking-ui-wide basis-full">
                                Sees: {RUN_SHEET_SCOPE_COPY[scopeOf(host)].phrase}
                              </span>
                            }
                          >
                            <label class="font-body text-text-muted text-ui-xs tracking-ui-wide flex basis-full items-center gap-2">
                              Sees:
                              <Select
                                size="form-compact"
                                class="w-auto"
                                value={scopeShownFor(host)}
                                aria-busy={
                                  scopeWrites().has(host.osnProfileId) ? "true" : undefined
                                }
                                aria-label={`What ${nameOf(host)} sees on the run sheet`}
                                onChange={(e) => selectScope(host, e.currentTarget)}
                              >
                                <For each={RUN_SHEET_SCOPES}>
                                  {(scope) => (
                                    <option value={scope}>
                                      {RUN_SHEET_SCOPE_COPY[scope].option}
                                    </option>
                                  )}
                                </For>
                              </Select>
                            </label>
                          </Show>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <Show when={!hasCohosts()}>
                <EmptyState
                  title="No co-hosts yet"
                  description={
                    canManage()
                      ? "Add one above to share this wedding."
                      : "Only the owners manage this wedding for now."
                  }
                />
              </Show>
            </Show>
          </div>

          <Show when={props.canLeave}>
            <LeaveWedding
              weddingId={props.weddingId}
              onLeft={props.onLeft}
              payoutHolder={canManage() && hosts().some((h) => isMe(h) && h.payoutHolder === true)}
              moneyGifts={props.moneyGifts}
              onHoldsPayoutAccount={() => {
                const me = activeProfileId();
                if (me) markPayoutHolder(me);
              }}
            />
          </Show>
        </div>
      </BenchPage>

      <Modal
        open={pending() !== null}
        onClose={() => setPending(null)}
        label="Confirm this role change"
        class="w-full max-w-md"
      >
        <Show when={shownPromotion()}>
          {(promotion) => (
            <div class="flex flex-col gap-4">
              <Show
                when={promotion().ownSeat}
                fallback={
                  <>
                    <p class="font-display text-text text-ui-md font-light">
                      Make {nameOf(promotion().host)} {anArticleFor(promotion().to)}{" "}
                      {ROLE_COPY[promotion().to].label.toLowerCase()}?
                    </p>
                    <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
                      {ROLE_COPY[promotion().to].summary} You can change it back while you are an
                      owner.
                    </p>
                  </>
                }
              >
                <p class="font-display text-text text-ui-md font-light">
                  Step down to {ROLE_COPY[promotion().to].label.toLowerCase()}?
                </p>
                <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
                  You will stop being an owner of this wedding. {ROLE_COPY[promotion().to].summary}{" "}
                  Only another owner can make you an owner again.
                </p>
              </Show>
              <div class="flex flex-wrap justify-end gap-2">
                <Button variant="quiet" type="button" onClick={() => setPending(null)}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  type="button"
                  onClick={() => {
                    const confirmed = pending();
                    setPending(null);
                    if (confirmed) void changeRole(confirmed.host, confirmed.to);
                  }}
                >
                  {promotion().ownSeat
                    ? "Yes, step down"
                    : `Yes, make them ${ROLE_COPY[promotion().to].label.toLowerCase()}`}
                </Button>
              </div>
            </div>
          )}
        </Show>
      </Modal>

      <Modal
        open={pendingScope() !== null}
        onClose={() => setPendingScope(null)}
        label="Confirm showing the whole run sheet"
        class="w-full max-w-md"
      >
        <Show when={shownScope()}>
          {(helper) => (
            <div class="flex flex-col gap-4">
              <p class="font-display text-text text-ui-md font-light">
                Show {nameOf(helper())} the whole run sheet?
              </p>
              <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
                They will see every task for the day and who is doing each one, not only their own.
                They still won't see the guest list, the budget or the replies. You can change it
                back at any time.
              </p>
              <div class="flex flex-wrap justify-end gap-2">
                <Button variant="quiet" type="button" onClick={() => setPendingScope(null)}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  type="button"
                  onClick={() => {
                    const confirmed = pendingScope();
                    setPendingScope(null);
                    if (confirmed) void changeScope(confirmed, "full");
                  }}
                >
                  Yes, show the whole run sheet
                </Button>
              </div>
            </div>
          )}
        </Show>
      </Modal>

      <ConfirmOwner
        handle={pendingOwnerAdd()}
        onCancel={() => setPendingOwnerAdd(null)}
        onConfirm={(confirmed) => {
          setPendingOwnerAdd(null);
          void submitAdd(confirmed, "owner");
        }}
      />

      <Show when={offer()}>
        {(tier) => (
          <UpgradeDialog
            open
            weddingId={props.weddingId}
            tier={tier()}
            module="settings"
            title={TIER_LABEL[tier()]}
            blurb={`Room for more people on this wedding, and everything else ${TIER_LABEL[tier()]} includes.`}
            onClose={() => setOffer(null)}
          />
        )}
      </Show>
    </>
  );
}

function RolesCard(props: { needsGold: boolean }) {
  const headingId = createUniqueId();
  return (
    <section aria-labelledby={headingId} class={cardClass()}>
      <h3 id={headingId} class={sideHeadingClass}>
        What each role can do
      </h3>
      <dl class="flex flex-col">
        <For each={ASSIGNABLE_ROLES}>
          {(role) => (
            <div class="border-border/60 flex flex-col gap-0.5 border-t py-3 first:border-t-0 first:pt-0 last:pb-0">
              <dt class="font-body text-text text-ui-base">{roleOption(role, props.needsGold)}</dt>
              <dd class="font-body text-text-muted text-ui-sm leading-ui-snug">
                {ROLE_COPY[role].summary}
                {role === "helper" && props.needsGold ? " The run sheet comes with Gold." : ""}
              </dd>
            </div>
          )}
        </For>
      </dl>
    </section>
  );
}

const roleOption = (role: AssignableRole, needsGold: boolean) =>
  role === "helper" && needsGold ? `${ROLE_COPY.helper.label} (needs Gold)` : ROLE_COPY[role].label;

const anArticleFor = (role: AssignableRole) =>
  /^[aeiou]/i.test(ROLE_COPY[role].label) ? "an" : "a";
