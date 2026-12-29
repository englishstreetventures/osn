import Button from "@cire/ui/button";
import { cardBoxClass } from "@cire/ui/card";
import Disclosure from "@cire/ui/disclosure";
import { eyebrowClass } from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import { Chip } from "@shared/ui/ui/chip";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, For, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { invalidateEvents } from "../lib/events-store";
import { guestListChanged } from "../lib/guest-list-changed";
import { invalidateGuests } from "../lib/guests-store";
import { invalidateHouseholds } from "../lib/households-store";
import { scheduleChanged } from "../lib/schedule-changed";
import { TipNote } from "./ActionTip";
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
}

type ChangeStatus = "preview" | "applied" | "reverted";
type ChangeKind = "import" | "editor";
type ChangeScope = "both" | "events" | "guests";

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

const KIND_LABEL = {
  import: "Spreadsheet import",
  editor: "In-app edit",
} satisfies Record<ChangeKind, string>;

const sampleEntry = (id: string, summary: ChangeSummaryCounts): ChangeEntry => ({
  id,
  uploadedAt: Date.UTC(2027, 0, 8, 9, 30),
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

const REVERT_CONFIRM = {
  both: "Revert this change? Guests, households and events are restored to exactly the state before it was applied. RSVPs and seating-chart seats discarded by the change are not restored.",
  events:
    "Revert this change? Events are restored to exactly the state before it was applied: events added since are removed, with their invitations, RSVPs and seating tables, and guests who were invited to an event it brings back are invited again. No household or guest is added, removed or changed. RSVPs and seating-chart seats discarded by the change are not restored.",
  guests:
    "Revert this change? Households, guests and their invitations are restored to exactly the state before it was applied. Events are not changed: invitations to an event deleted since are not restored, and invitations to an event added since are kept. RSVPs and seating-chart seats discarded by the change are not restored.",
} satisfies Record<ChangeScope, string>;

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

function formatDate(ms: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

function summarise(s: ChangeSummaryCounts): string {
  const parts: string[] = [];
  const add = (n: number | undefined, one: string, { sign = "", verb = "" } = {}) => {
    if (n) parts.push(`${sign}${n} ${one}${n === 1 ? "" : "s"}${verb}`);
  };
  add(s.guestCreates, "guest", { sign: "+" });
  add(s.guestRemoves, "guest", { sign: "−" });
  add(s.guestUpdates, "guest", { verb: " updated" });
  add(s.guestMoves, "guest", { verb: " moved" });
  add(s.familyCreates, "household", { sign: "+" });
  add(s.familyUpdates, "household", { verb: " renamed" });
  add(s.familyRemoves, "household", { sign: "−" });
  add(s.eventCreates, "event", { sign: "+" });
  add(s.eventUpdates, "event", { verb: " updated" });
  add(s.eventRemoves, "event", { sign: "−" });

  return parts.length > 0 ? parts.join(", ") : "No changes";
}

/**
 * The change-history list (E6 rebrand of the old ImportHistory) with a per-entry
 * one-click revert. Lists BOTH spreadsheet imports and in-app edits (labelled by
 * `kind`) behind a native <details> that lazy-loads the list the first time it's
 * opened (and on demand after a revert). Revert is offered only for `applied`
 * entries that still have a usable before-image (`revertable`); an applied entry
 * whose before-image aged out (prune-beyond-10) is shown non-revertable with a
 * note. A successful revert restores the before-image server-side, so we drop
 * the events + guests caches, reload, and re-fetch the list so the row flips to
 * "Reverted".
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
    if (entry.status !== "applied" || !entry.revertable) return;
    const ok = window.confirm(
      (REVERT_CONFIRM[entry.scope ?? "both"] ?? REVERT_CONFIRM.both) +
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
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Revert failed (${res.status})`);
      }
      invalidateEvents(props.weddingId);
      scheduleChanged(props.weddingId, { reloading: true });
      invalidateGuests(props.weddingId);
      invalidateHouseholds(props.weddingId);
      guestListChanged(props.weddingId);
      await loadList();
      window.location.reload();
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      setError(err instanceof Error ? err.message : "Revert failed.");
    } finally {
      setRevertingId(null);
    }
  }

  const row = (entry: ChangeEntry) => {
    const reverting = () => revertingId() === entry.id;
    const agedOut = () => entry.status === "applied" && !entry.revertable;
    return (
      <li
        class={`${cardBoxClass({ nested: true })} flex flex-col gap-2 p-4 @lg/panel:flex-row @lg/panel:items-center @lg/panel:justify-between`}
      >
        <div class="flex flex-col gap-1">
          <span class={ROW_LABEL_CLASS}>{KIND_LABEL[entry.kind] ?? "Change"}</span>
          <span class="font-body text-text text-ui-base">{formatDate(entry.uploadedAt)}</span>
          <span class="text-text-muted text-ui-sm">{summarise(entry.summary)}</span>
          <Chip
            variant="outline"
            tone={entry.status === "applied" ? "accent" : "neutral"}
            class="mt-1 self-start"
          >
            {STATUS_LABEL[entry.status]}
          </Chip>
        </div>

        <Show when={entry.status === "applied" && entry.revertable}>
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
          <div class="font-body text-text-muted text-ui-xs shrink-0 self-start italic @lg/panel:max-w-48 @lg/panel:self-auto @lg/panel:text-right">
            <TipNote text="Only the ten most recent changes keep a restore point.">
              <span>Restore point no longer available</span>
            </TipNote>
          </div>
        </Show>
      </li>
    );
  };

  return (
    <Disclosure summary="Change history" onToggle={onToggle}>
      <div class="flex flex-col gap-4">
        <Show when={error()}>
          <Notice tone="danger">{error()}</Notice>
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
          <ul class="flex flex-col gap-3">
            <For each={entries() ?? []}>{row}</For>
          </ul>
        </Show>
      </div>
    </Disclosure>
  );
}
