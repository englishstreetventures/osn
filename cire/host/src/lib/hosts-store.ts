import { type Accessor, type Setter } from "solid-js";

import type { PeopleLimit } from "./people-limit";
import { createSharedSignal } from "./shared-signal";
import { CACHE_MAX_AGE_MS, createWeddingCache } from "./wedding-cache";
import type { WeddingRole } from "./wedding-roles";
import { isWeddingClosed } from "./wedding-scope";

/** One seat as `GET …/hosts` returns it, reduced to what the checklist reads. */
export interface HostSeat {
  /** The seat id — what a task's `assigneeHostIds` name. */
  hostId: string;
  osnProfileId: string;
  /** Absent when OSN could not resolve the profile. */
  handle?: string;
  displayName?: string;
  /** The person's OSN photo, an https URL; absent when they have none. */
  avatarUrl?: string;
  role: WeddingRole;
}

/** A seat as a face and a name: everything but the role. The run sheet gives
 *  a reader no profile id for the people holding its tasks, and draws a face
 *  with a name only for a person OSN named. */
export type SeatFace = Omit<HostSeat, "role" | "osnProfileId"> & { osnProfileId?: string };

/** What a seat is called on screen: the person's name, then their handle, and
 *  the profile id only when OSN could resolve neither. */
export function seatName(seat: SeatFace): string {
  if (seat.displayName) return seat.displayName;
  if (seat.handle) return `@${seat.handle}`;
  return seat.osnProfileId ?? "";
}

const UNSEEN = /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu;
const asRead = (name: string) =>
  name.replaceAll(UNSEEN, "").normalize("NFKC").replaceAll(UNSEEN, "").toLowerCase();

/** The seats, by id, whose name reads the same as another seat's on the
 *  wedding. Case, spacing and characters nobody sees are left out of it; a
 *  letter of another alphabet that looks the same is not caught. */
export function sharedNames(seats: readonly HostSeat[]): ReadonlySet<string> {
  const first = new Map<string, string>();
  const shared = new Set<string>();
  for (const seat of seats) {
    const name = asRead(seatName(seat));
    const other = first.get(name);
    if (other === undefined) first.set(name, seat.hostId);
    else shared.add(other).add(seat.hostId);
  }
  return shared;
}

/** The handle to show after a seat's name where a person is chosen, or `null`
 *  when the name does alone. A person picks their own name and no two share a
 *  handle, so one is shown for a shared name, and always for a helper, who
 *  reads what is put on them. */
export function tellingHandle(seat: HostSeat, shared: ReadonlySet<string>): string | null {
  const tells = seat.role === "helper" || shared.has(seat.hostId);
  return tells && seat.displayName && seat.handle ? `@${seat.handle}` : null;
}

interface CacheEntry {
  hosts: Accessor<HostSeat[] | null>;
  setHosts: Setter<HostSeat[] | null>;
  held: () => HostSeat[] | null;
}

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<boolean>>();
const generation = new Map<string, number>();
const generationOf = (weddingId: string) => generation.get(weddingId) ?? 0;
const stale = new Set<string>();

function entryFor(weddingId: string): CacheEntry {
  let entry = cache.get(weddingId);
  if (!entry) {
    const [hosts, setHosts, held] = createSharedSignal<HostSeat[] | null>(null);
    entry = { hosts, setHosts, held };
    cache.set(weddingId, entry);
  }
  return entry;
}

/** The subscribing read: `null` until the seats have loaded. */
export function hostsAccessor(weddingId: string): Accessor<HostSeat[] | null> {
  return entryFor(weddingId).hosts;
}

/** Are the cached seats fresh? `false` before the first load and while stale —
 *  the refetch trigger, not a render gate. */
export function hasCachedHosts(weddingId: string): boolean {
  return !stale.has(weddingId) && cache.get(weddingId)?.held() != null;
}

/** Mark the seats stale. They stay on screen; the next `ensureHostsLoaded`
 *  fetches, and a load already in flight discards what it gets. */
export function invalidateHosts(weddingId: string): void {
  panel.invalidate(weddingId);
  stale.add(weddingId);
  inflight.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/**
 * Replace the seats with a list just read from `GET …/hosts` by someone else —
 * the co-host panel. It is the newest read there is, so the wedding is fresh
 * again, and the generation moves on so a load already in flight discards
 * what it fetches instead of landing on top.
 */
export function setFreshHosts(weddingId: string, hosts: HostSeat[]): void {
  if (isWeddingClosed(weddingId)) return;
  generation.set(weddingId, generationOf(weddingId) + 1);
  entryFor(weddingId).setHosts(hosts);
  stale.delete(weddingId);
}

/**
 * Fetch the seats unless they are fresh; concurrent callers share one request.
 * A refused or failed fetch blanks the seats and rethrows: names read under an
 * authorisation the request could not confirm stop being shown.
 */
export function ensureHostsLoaded(
  weddingId: string,
  fetcher: () => Promise<HostSeat[]>,
): Promise<boolean> {
  if (isWeddingClosed(weddingId)) return Promise.resolve(false);
  if (hasCachedHosts(weddingId)) return Promise.resolve(true);
  let pending = inflight.get(weddingId);
  if (!pending) {
    const startedAt = generationOf(weddingId);
    const load = fetcher()
      .then(
        (hosts) => {
          if (generationOf(weddingId) !== startedAt || isWeddingClosed(weddingId)) return false;
          entryFor(weddingId).setHosts(hosts);
          stale.delete(weddingId);
          return true;
        },
        (err: unknown) => {
          if (generationOf(weddingId) === startedAt) {
            entryFor(weddingId).setHosts(null);
            stale.delete(weddingId);
          }
          throw err;
        },
      )
      .finally(() => {
        if (inflight.get(weddingId) === load) inflight.delete(weddingId);
      });
    pending = load;
    inflight.set(weddingId, pending);
  }
  return pending;
}

/** Forget a wedding's seats. A view still holding the old accessor reads
 *  `null` from then on. */
export function dropHosts(weddingId: string): void {
  panel.drop(weddingId);
  cache.get(weddingId)?.setHosts(null);
  cache.delete(weddingId);
  inflight.delete(weddingId);
  stale.delete(weddingId);
  generation.set(weddingId, generationOf(weddingId) + 1);
}

/** Test-only: clear the whole cache so each test starts cold. */
export function __resetHostsCache(): void {
  panel.reset();
  cache.clear();
  inflight.clear();
  generation.clear();
  stale.clear();
}

/** One seat as the co-host panel reads it from `GET …/hosts`. */
export interface HostPanelRow {
  /** The seat id a checklist task's `assigneeHostIds` name. Absent on the add
   *  response, which does not echo it. */
  hostId?: string;
  osnProfileId: string;
  /** The person's Musubi handle: echoed by the add response, and on the list when
   *  its lookup resolved one. A row without one shows the profile id. */
  handle?: string;
  /** The person's OSN display name, when the list's lookup resolved one. */
  displayName?: string;
  /** The person's OSN photo, an https URL, when the list's lookup found one.
   *  The panel draws none; it hands it to the checklist's holder faces. */
  avatarUrl?: string;
  role: WeddingRole;
  createdAt: number;
  /** Who created this seat. Absent on the add response (it is by definition the
   *  caller) and on a mid-deploy payload from an older API. */
  addedByOsnProfileId?: string;
  /** The adder's handle when the batch lookup resolved it. */
  addedByHandle?: string;
  /** How far into the run sheet a helper sees, as the API sent it: on helper
   *  rows only. Read through `scopeOf`, which takes anything else as `own`. */
  runSheetScope?: string;
  /** This owner seat's holder holds the Stripe account the wedding's money
   *  gifts are paid into, so it cannot leave, be removed or stop being an
   *  owner until the account is handed over. Sent to an owner reading the list
   *  alone; absent on every other row. */
  payoutHolder?: boolean;
}

/** What the co-host panel opened on. */
export interface HostsPanelRead {
  rows: HostPanelRow[];
  /** How many seats the wedding has; more than `rows` when the API truncated. */
  total: number;
  peopleLimit: PeopleLimit | null;
}

const panel = createWeddingCache<HostsPanelRead>({ maxAgeMs: CACHE_MAX_AGE_MS });

/** The panel's last read, when still fresh; `null` sends the panel to read. */
export function freshHostsPanel(weddingId: string): HostsPanelRead | null {
  return panel.has(weddingId) ? panel.peek(weddingId) : null;
}

/** A read the panel just made. */
export const setFreshHostsPanel = (weddingId: string, read: HostsPanelRead) =>
  panel.setFresh(weddingId, read);

/** The panel changed a seat: its next opening reads again. */
export const invalidateHostsPanel = (weddingId: string) => panel.invalidate(weddingId);

/** The panel's read was refused: its cached read is not drawn again. */
export const refuseHostsPanel = (weddingId: string) => panel.refuse(weddingId);

/** Test-only: forget the panel's reads, leaving the seats. */
export const __resetHostsPanelCache = () => panel.reset();
