import Button from "@cire/ui/button";
import Disclosure from "@cire/ui/disclosure";
import { eyebrowClass } from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, For, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { invalidateEvents } from "../lib/events-store";
import { guestListChanged } from "../lib/guest-list-changed";
import { invalidateGuests } from "../lib/guests-store";
import { invalidateHouseholds } from "../lib/households-store";
import { scheduleChanged } from "../lib/schedule-changed";

/**
 * A row's label, drawn once per row: the eyebrow's classes on a plain element,
 * without `Eyebrow`'s run-time choice of tag.
 */
const ROW_LABEL_CLASS = eyebrowClass();

/**
 * One row of the change list as returned by
 * `GET /api/organiser/weddings/:weddingId/changes/list` (the E4 endpoint).
 * `summary` mirrors the counts stored at preview time; an older row whose
 * summary failed to parse comes back as `{}`, so every count field is optional
 * and defaulted to 0 when rendered.
 */
interface ChangeSummaryCounts {
  eventCreates?: number;
  eventUpdates?: number;
  eventRemoves?: number;
  familyCreates?: number;
  /** Id-matched household renames. Absent on rows persisted before the field
   *  existed — defaulted to 0 like every other count. */
  familyUpdates?: number;
  familyRemoves?: number;
  guestCreates?: number;
  guestUpdates?: number;
  guestRemoves?: number;
  /** Checklist tasks linked to an event the change removed: kept (unlinked)
   *  and removed with it. Absent when it met none, and from an older API. */
  linkedTasksKept?: number;
  linkedTasksRemoved?: number;
}

type ChangeStatus = "preview" | "applied" | "reverted";
type ChangeKind = "import" | "editor";
/** The halves of the wedding a change saved, and so the halves its revert restores. */
type ChangeScope = "both" | "events" | "guests";

interface ChangeEntry {
  id: string;
  uploadedAt: number;
  format: string;
  status: ChangeStatus;
  /** `'import'` = spreadsheet upload, `'editor'` = in-app edit (E3/E4). */
  kind: ChangeKind;
  appliedAt: number | null;
  revertedAt: number | null;
  /** True when the change still has a usable before-image (E3). A row whose
   *  before-image aged out (prune-beyond-10) comes back false and is shown as
   *  non-revertable with a note. Legacy `undefined` ⇒ treated as false. */
  revertable?: boolean;
  /** The halves a revert restores, decoded server-side. A row from an older
   *  API without the field is treated as `both`, the server's own default. */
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

/** The change kind, labelled for the organiser — "Spreadsheet import" vs
 *  "In-app edit" (§8). */
const KIND_LABEL = {
  import: "Spreadsheet import",
  editor: "In-app edit",
} satisfies Record<ChangeKind, string>;

/**
 * The revert confirm, naming only the halves the revert restores (the server
 * decides them from the change's scope: `revertImport` in cire-api).
 */
const REVERT_CONFIRM = {
  both: "Revert this change? Guests, households and events are restored to exactly the state before it was applied. RSVPs and seating-chart seats discarded by the change are not restored.",
  events:
    "Revert this change? Events are restored to exactly the state before it was applied: events added since are removed, with their invitations, RSVPs and seating tables, and guests who were invited to an event it brings back are invited again. No household or guest is added, removed or changed. RSVPs and seating-chart seats discarded by the change are not restored.",
  guests:
    "Revert this change? Households, guests and their invitations are restored to exactly the state before it was applied. Events are not changed: invitations to an event deleted since are not restored, and invitations to an event added since are kept. RSVPs and seating-chart seats discarded by the change are not restored.",
} satisfies Record<ChangeScope, string>;

/**
 * What reverting a change does NOT undo for the checklist: the tasks linked to
 * an event it removed stay unlinked, and those removed with it stay removed.
 * Empty when the change met no linked task.
 */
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

/**
 * A compact human summary of a diff, e.g. "+12 guests, −2, 3 events updated".
 * Only non-zero buckets are mentioned; an empty diff reads "No changes".
 */
function summarise(s: ChangeSummaryCounts): string {
  const parts: string[] = [];
  const guestAdds = s.guestCreates ?? 0;
  const guestRemoves = s.guestRemoves ?? 0;
  const guestUpdates = s.guestUpdates ?? 0;
  const eventAdds = s.eventCreates ?? 0;
  const eventUpdates = s.eventUpdates ?? 0;
  const eventRemoves = s.eventRemoves ?? 0;
  const familyAdds = s.familyCreates ?? 0;
  const familyUpdates = s.familyUpdates ?? 0;
  const familyRemoves = s.familyRemoves ?? 0;

  if (guestAdds) parts.push(`+${guestAdds} guests`);
  if (guestRemoves) parts.push(`−${guestRemoves} guests`);
  if (guestUpdates) parts.push(`${guestUpdates} guests updated`);
  if (familyAdds) parts.push(`+${familyAdds} families`);
  if (familyUpdates) parts.push(`${familyUpdates} families renamed`);
  if (familyRemoves) parts.push(`−${familyRemoves} families`);
  if (eventAdds) parts.push(`+${eventAdds} events`);
  if (eventUpdates) parts.push(`${eventUpdates} events updated`);
  if (eventRemoves) parts.push(`−${eventRemoves} events`);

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

  // Held plainly beside `loading`: a toggle read in the same task as the one
  // that started the read sees it at once, where a signal shows it on the
  // next flush.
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
    // Lazy-load the first time the disclosure is opened.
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
      // Revert restores the before-image, so this wedding's caches are stale —
      // drop both, then a full reload re-pulls every module fresh. We refresh
      // the list first so the row flips to "Reverted" even if the reload no-ops.
      invalidateEvents(props.weddingId);
      // A revert moves or removes events, and with them linked tasks' times.
      // The reload below reads the wedding list again.
      scheduleChanged(props.weddingId, { reloading: true });
      invalidateGuests(props.weddingId);
      // Same three-cache consistency unit as the import apply — a revert can
      // resurrect or remove households, so the household cache is as stale as
      // the other two.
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

  return (
    <Disclosure summary="Change history" onToggle={onToggle}>
      {/* The notice, the loading line and the list keep a 16px rhythm. */}
      <div class="flex flex-col gap-4">
        <Show when={error()}>
          <Notice tone="danger">{error()}</Notice>
        </Show>

        <Show when={loading() && entries() === null}>
          <p class="text-text-muted text-ui-sm" aria-busy="true">
            Loading…
          </p>
        </Show>

        <Show when={loaded() && (entries()?.length ?? 0) === 0}>
          <p class="text-text-muted text-ui-sm">No changes yet.</p>
        </Show>

        <Show when={(entries()?.length ?? 0) > 0}>
          <ul class="flex flex-col gap-3">
            <For each={entries() ?? []}>
              {(entry) => {
                const reverting = () => revertingId() === entry.id;
                // An applied change that can no longer be reverted (before-image
                // pruned) shows an explanatory note instead of the button.
                const agedOut = () => entry.status === "applied" && !entry.revertable;
                return (
                  <li class="border-border bg-surface/30 flex flex-col gap-2 rounded-sm border p-4 @lg/panel:flex-row @lg/panel:items-center @lg/panel:justify-between">
                    <div class="flex flex-col gap-1">
                      <span class={ROW_LABEL_CLASS}>{KIND_LABEL[entry.kind] ?? "Change"}</span>
                      <span class="font-body text-text text-ui-base">
                        {formatDate(entry.uploadedAt)}
                      </span>
                      <span class="text-text-muted text-ui-sm">{summarise(entry.summary)}</span>
                      <span
                        class={[
                          "font-body text-ui-xs tracking-ui-widest uppercase",
                          {
                            "text-gold-ink": entry.status === "applied",
                            "text-text-muted": entry.status !== "applied",
                          },
                        ]}
                      >
                        {STATUS_LABEL[entry.status]}
                      </span>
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
                      <span
                        class="font-body text-text-muted text-ui-xs shrink-0 self-start italic @lg/panel:max-w-48 @lg/panel:self-auto @lg/panel:text-right"
                        title="Only the ten most recent changes keep a restore point."
                      >
                        Restore point no longer available
                      </span>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
      </div>
    </Disclosure>
  );
}
