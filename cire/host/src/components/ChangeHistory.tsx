import Button from "@cire/ui/button";
import { cardBoxClass } from "@cire/ui/card";
import Disclosure from "@cire/ui/disclosure";
import { eyebrowClass } from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import {
  epochMillisecondsToIso,
  epochMillisecondsToLocalIso,
  isoToEpochMilliseconds,
} from "@shared/temporal/iso";
import { Chip } from "@shared/ui/ui/chip";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, createSignal, For, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { TOO_MANY_CHANGES } from "../lib/change-limit";
import { counted } from "../lib/counted";
import { invalidateEvents } from "../lib/events-store";
import { guestListChanged } from "../lib/guest-list-changed";
import { invalidateGuests } from "../lib/guests-store";
import { invalidateHouseholds } from "../lib/households-store";
import { type ChangeScope, revertReach, undoneByAnother } from "../lib/revert-reach";
import { scheduleChanged } from "../lib/schedule-changed";
import HollowWait from "./HollowWait";

const ROW_LABEL_CLASS = eyebrowClass();

interface ChangeSummaryCounts {
  eventCreates?: number;
  eventUpdates?: number;
  eventRemoves?: number;
  familyCreates?: number;
  familyUpdates?: number;
  familyRemoves?: number;
  guestCreates?: number;
  guestUpdates?: number;
  guestRemoves?: number;
  guestMoves?: number;
  linkedTasksKept?: number;
  linkedTasksRemoved?: number;
  events?: { name: string; change: EventChange }[];
}

type EventChange = "added" | "changed" | "removed";
type ChangeStatus = "preview" | "applied" | "reverted";
type ChangeKind = "import" | "editor";

interface ChangeEntry {
  id: string;
  uploadedAt: number;
  format: string;
  status: ChangeStatus;
  kind: ChangeKind;
  appliedAt: number | null;
  revertedAt: number | null;
  revertable?: boolean;
  scope?: ChangeScope;
  summary: ChangeSummaryCounts;
}

interface ListResponse {
  imports: ChangeEntry[];
  nextCursor: number | null;
}

const STATUS_LABEL = {
  preview: "Preview only",
  applied: "Applied",
  reverted: "Reverted",
} satisfies Record<ChangeStatus, string>;

const UNDONE_LABEL = {
  all: "Undone by a later revert",
  part: "Partly undone by a later revert",
} as const;

const KIND_LABEL = {
  import: "Spreadsheet import",
  editor: "In-app edit",
} satisfies Record<ChangeKind, string>;

const EVENT_CHANGE = {
  added: "added",
  changed: "updated",
  removed: "removed",
} satisfies Record<EventChange, string>;

const sampleEntry = (id: string, summary: ChangeSummaryCounts): ChangeEntry => ({
  id,
  uploadedAt: isoToEpochMilliseconds("2027-01-08T09:30:00Z"),
  format: "csv",
  status: "applied",
  kind: "import",
  appliedAt: null,
  revertedAt: null,
  revertable: true,
  summary,
});

const SAMPLE_ENTRIES: readonly ChangeEntry[] = [
  sampleEntry("sample-1", { guestCreates: 48, familyCreates: 20 }),
  sampleEntry("sample-2", { guestUpdates: 6 }),
  sampleEntry("sample-3", { eventCreates: 3 }),
];

const CODES_BACK =
  " A household it brings back keeps its invite code where we still have it, and gets a new one for you to send where we don't. One that keeps its code stays deactivated if it was.";

const REVERT_CONFIRM = {
  both:
    "Guests, households and events are restored to exactly the state before it was applied. RSVPs and seating-chart seats discarded by the change are not restored." +
    CODES_BACK,
  events:
    "Events are restored to exactly the state before it was applied: events added since are removed, with their invitations, RSVPs and seating tables, and guests who were invited to an event it brings back are invited again. No household or guest is added, removed or changed. RSVPs and seating-chart seats discarded by the change are not restored.",
  guests:
    "Households, guests and their invitations are restored to exactly the state before it was applied. Events are not changed: invitations to an event deleted since are not restored, and invitations to an event added since are kept. RSVPs and seating-chart seats discarded by the change are not restored." +
    CODES_BACK,
} satisfies Record<ChangeScope, string>;

const PART_OF = {
  both: "",
  events: " to your events",
  guests: " to your guest list",
} satisfies Record<ChangeScope, string>;

const NO_RESTORE_POINT =
  "This change can no longer be reverted, because its restore point is gone. Nothing was changed.";

const scopeOf = (entry: ChangeEntry): ChangeScope => {
  const { scope } = entry;
  return scope === "events" || scope === "guests" ? scope : "both";
};

const scoped = (newestFirst: readonly ChangeEntry[]) =>
  newestFirst.map((entry) => ({ ...entry, scope: scopeOf(entry) }));

function reachWords(id: string, newestFirst: readonly ChangeEntry[]): string {
  const past = scoped(newestFirst);
  const entry = past.find((change) => change.id === id);
  if (!entry) return "";
  const { undoes, allLater, bringsBack } = revertReach(entry, past);
  const changes = (n: number) => `${n === 1 ? "change" : "changes"}${PART_OF[entry.scope]}`;
  const out =
    undoes > 0
      ? ` This also undoes ${undoes} ${allLater ? "later" : "other"} ${changes(undoes)}.`
      : "";
  const back =
    bringsBack > 0
      ? ` This also brings back ${bringsBack} ${changes(bringsBack)} that ${bringsBack === 1 ? "was" : "were"} undone.`
      : "";
  return out + back;
}

function linkedTasksRevertNote(summary: ChangeSummaryCounts): string {
  const kept = summary.linkedTasksKept ?? 0;
  const removed = summary.linkedTasksRemoved ?? 0;
  const tasks = (n: number) => `${n} checklist ${n === 1 ? "task" : "tasks"}`;
  const parts: string[] = [];
  if (kept > 0) {
    parts.push(
      `${tasks(kept)} linked to an event this change removed ${kept === 1 ? "stays" : "stay"} unlinked`,
    );
  }
  if (removed > 0) {
    parts.push(
      `${tasks(removed)} removed with ${removed === 1 ? "its event is" : "their events are"} not restored`,
    );
  }
  return parts.length > 0 ? ` ${parts.join(", and ")}.` : "";
}

let dateAndTime: Intl.DateTimeFormat | undefined;

function formatDate(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  try {
    dateAndTime ??= new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    });
    return dateAndTime.format(isoToEpochMilliseconds(`${epochMillisecondsToLocalIso(ms)}Z`));
  } catch {
    return epochMillisecondsToIso(ms);
  }
}

function countsOf(s: ChangeSummaryCounts): string[] {
  const parts: string[] = [];
  const add = (n: number | undefined, one: string, { sign = "", verb = "" } = {}) => {
    if (n) parts.push(`${sign}${counted(n, one)}${verb}`);
  };
  add(s.guestCreates, "guest", { sign: "+" });
  add(s.guestRemoves, "guest", { sign: "−" });
  add(s.guestUpdates, "guest", { verb: " updated" });
  add(s.guestMoves, "guest", { verb: " moved" });
  add(s.familyCreates, "household", { sign: "+" });
  add(s.familyUpdates, "household", { verb: " renamed" });
  add(s.familyRemoves, "household", { sign: "−" });
  if (s.events) return parts;
  add(s.eventCreates, "event", { sign: "+" });
  add(s.eventUpdates, "event", { verb: " updated" });
  add(s.eventRemoves, "event", { sign: "−" });
  return parts;
}

function ChangeWords(props: { summary: ChangeSummaryCounts }) {
  const counts = () => countsOf(props.summary);
  const events = () => props.summary.events ?? [];
  return (
    <span class="text-text-muted text-ui-sm">
      {counts().length + events().length > 0 ? counts().join(", ") : "No changes"}
      <For each={events()}>
        {(event, index) => (
          <>
            {counts().length + index() > 0 ? ", " : ""}
            <bdi class="inline-block max-w-full truncate align-bottom">
              {event.name.trim() || "Untitled event"}
            </bdi>{" "}
            {EVENT_CHANGE[event.change]}
          </>
        )}
      </For>
    </span>
  );
}

/**
 * The change-history list (E6 rebrand of the old ImportHistory) with a per-entry
 * one-click revert. Lists BOTH spreadsheet imports and in-app edits (labelled by
 * `kind`) behind a native <details> that lazy-loads the list the first time it's
 * opened (and on demand after a revert). A row names the events its change
 * touched where the API lists them (`summary.events`, three at most), and counts
 * them otherwise.
 *
 * Revert is offered only for `applied` entries that still have a usable
 * before-image (`revertable`); an applied entry whose before-image aged out is
 * shown non-revertable with a note. The API keeps those of the last ten changes
 * to events, and of the last ten of all others, which the list says once at its
 * head. An applied entry that a revert of another one took with it says so where
 * "Applied" would stand ({@link undoneByAnother}). A revert puts a whole half of
 * the wedding back, so it undoes every later change to that half too, and
 * brings back those an earlier revert had undone since; its question counts both
 * ({@link revertReach}). A refused revert reads the list again, except one
 * refused for too many in a minute, which changed nothing. A row whose restore
 * point the API says is gone stays so here, since a list read straight after a
 * save can still offer it. A successful revert restores the before-image
 * server-side, so we drop the events + guests caches, reload, and re-fetch the
 * list so the row flips to "Reverted".
 *
 * Authorised exactly like the rest of the changes surface (OSN access JWT +
 * wedding editor role) — the backend gates `changes/*` with `weddingEditor()`.
 */
export default function ChangeHistory(props: { weddingId: string }) {
  const { authFetch } = useAuth();
  const listUrl = () => apiUrl(weddingPath(props.weddingId, "/changes/list"));
  const revertUrl = () => apiUrl(weddingPath(props.weddingId, "/changes/revert"));

  const [entries, setEntries] = createSignal<ChangeEntry[] | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [revertingId, setRevertingId] = createSignal<string | null>(null);
  const [loaded, setLoaded] = createSignal(false);
  const [spent, setSpent] = createSignal<ReadonlySet<string>>(new Set());
  const canRevert = (entry: ChangeEntry) =>
    entry.status === "applied" && entry.revertable === true && !spent().has(entry.id);

  const undone = createMemo(
    () =>
      new Map([...undoneByAnother(scoped(entries() ?? []))].map(([{ id }, much]) => [id, much])),
  );

  let reading = false;

  async function loadList() {
    reading = true;
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(listUrl());
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Could not load change history (${res.status})`);
      }
      const data = (await res.json()) as ListResponse;
      setEntries(data.imports);
      setLoaded(true);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      setError(err instanceof Error ? err.message : "Could not load change history.");
    } finally {
      reading = false;
      setLoading(false);
    }
  }

  function onToggle(open: boolean) {
    if (open && !loaded() && !reading) {
      void loadList();
    }
  }

  async function handleRevert(entry: ChangeEntry) {
    if (!canRevert(entry)) return;
    const ok = window.confirm(
      `Revert this change?${reachWords(entry.id, entries() ?? [])} ` +
        REVERT_CONFIRM[scopeOf(entry)] +
        linkedTasksRevertNote(entry.summary),
    );
    if (!ok) return;

    setRevertingId(entry.id);
    setError(null);
    try {
      const res = await authFetch(revertUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changeId: entry.id }),
      });
      if (res.status === 429) return void setError(TOO_MANY_CHANGES);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; reason?: string };
        if (body.reason === "restore_point_gone") {
          setSpent((ids) => new Set([...ids, entry.id]));
          throw new Error(NO_RESTORE_POINT);
        }
        throw new Error(body.error ?? `Revert failed (${res.status})`);
      }
      invalidateEvents(props.weddingId);
      scheduleChanged(props.weddingId);
      invalidateGuests(props.weddingId);
      invalidateHouseholds(props.weddingId);
      guestListChanged(props.weddingId);
      await loadList();
      window.location.reload();
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      await loadList();
      setError(err instanceof Error ? err.message : "Revert failed.");
    } finally {
      setRevertingId(null);
    }
  }

  const row = (entry: ChangeEntry) => {
    const reverting = () => revertingId() === entry.id;
    const agedOut = () => entry.status === "applied" && !canRevert(entry);
    const gone = () => undone().get(entry.id);
    const stands = () => entry.status === "applied" && gone() === undefined;
    return (
      <li
        class={`${cardBoxClass({ nested: true })} flex flex-col gap-2 p-4 @lg/panel:flex-row @lg/panel:items-center @lg/panel:justify-between`}
      >
        <div class="flex min-w-0 flex-col gap-1">
          <span class={ROW_LABEL_CLASS}>{KIND_LABEL[entry.kind] ?? "Change"}</span>
          <Show when={formatDate(entry.uploadedAt)}>
            {(date) => <span class="font-body text-text text-ui-base">{date()}</span>}
          </Show>
          <ChangeWords summary={entry.summary} />
          <Chip variant="outline" tone={stands() ? "accent" : "neutral"} class="mt-1 self-start">
            {gone() ? UNDONE_LABEL[gone()!] : STATUS_LABEL[entry.status]}
          </Chip>
        </div>

        <Show when={canRevert(entry)}>
          <Button
            variant="outline"
            type="button"
            onClick={() => void handleRevert(entry)}
            disabled={revertingId() !== null}
            aria-busy={reverting() ? "true" : "false"}
            class="shrink-0 self-start @lg/panel:self-auto"
          >
            {reverting() ? "Reverting…" : "Revert"}
          </Button>
        </Show>

        <Show when={agedOut()}>
          <span class="font-body text-text-muted text-ui-xs shrink-0 self-start italic @lg/panel:max-w-48 @lg/panel:self-auto @lg/panel:text-right">
            Restore point no longer available
          </span>
        </Show>
      </li>
    );
  };

  return (
    <Disclosure summary="Change history" onToggle={onToggle}>
      <div class="flex flex-col gap-4">
        <Show when={error()}>
          <Notice tone="danger" alert>
            {error()}
          </Notice>
        </Show>

        <Show when={loading() && entries() === null}>
          <HollowWait says="Loading…">
            <ul class="flex flex-col gap-3">
              <For each={SAMPLE_ENTRIES}>{row}</For>
            </ul>
          </HollowWait>
        </Show>

        <Show when={loaded() && (entries()?.length ?? 0) === 0}>
          <p class="text-text-muted text-ui-sm">No changes yet.</p>
        </Show>

        <Show when={(entries()?.length ?? 0) > 0}>
          <p class="text-text-muted text-ui-sm max-w-prose">
            You can revert the last ten changes to your events, and the last ten of everything else.
          </p>
          <ul class="flex flex-col gap-3">
            <For each={entries() ?? []}>{row}</For>
          </ul>
        </Show>
      </div>
    </Disclosure>
  );
}
