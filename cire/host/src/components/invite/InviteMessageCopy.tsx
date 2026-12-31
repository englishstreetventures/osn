import Button from "@cire/ui/button";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Select } from "@shared/ui/ui/select";
import {
  createEffect,
  createSignal,
  createUniqueId,
  For,
  Show,
  createStore,
  reconcile,
} from "solid-js";

import { isAuthExpired, redirectToLogin } from "../../lib/api";
import {
  areHouseholdsHeld,
  canReceive,
  ensureHouseholds,
  hasCachedHouseholds,
  householdsAccessor,
  invalidateHouseholds,
  type OrganiserHouseholdRow,
} from "../../lib/households-store";
import { buildInviteMessage, copyToClipboard } from "../../lib/invite-message";
import { CODE_CHANGED_MESSAGE, markHouseholdShared } from "../../lib/mark-shared";
import { Copy } from "../icons";

const CODE_PLACEHOLDER = "[household code]";

const NOTE_CLASS = "font-body text-text-muted text-ui-xs italic";

interface InviteMessageCopyProps {
  weddingId: string;
  weddingName: string;
  weddingSlug: string;
  /** Owner or editor: a copy also marks the household sent, which a viewer
   *  may not. */
  canEdit: boolean;
  /** The first line as saved — what a copy sends. `null` sends the default. */
  savedLine: string | null;
  /** The first line as typed — what the preview shows. */
  draftLine: string;
  /** Counts the owner's re-mints on this view: a change reads the households
   *  again, since their codes changed, or may have. */
  codesRevision?: number;
  /** Told whether the line for a list that could not be read shows here. */
  onUnread?: (isUnread: boolean) => void;
}

const asSent = (line: string | null) => line?.trim() || null;

/**
 * Copy a household's invite message from beside the line that opens it, so an
 * organiser writing that line need not leave the Invite module to send it.
 * Guests → Households keeps its copy on every row; this one takes a household
 * from a picker.
 *
 * With no household chosen the message carries a placeholder where the code
 * goes, and the button says it copies a template. That is the default, so a
 * first tap never marks a household sent that the organiser did not pick.
 *
 * The preview follows the line being typed; a copy always sends the saved one,
 * and waits while the two would differ — the copy is built on the client, and
 * a message a guest receives has to match what the builder has saved.
 *
 * The households come from the portal's cached list, which a change in Guests
 * marks stale, and are read again after each re-mint above it on Codes
 * (`codesRevision`), since the codes changed, or may have. The picker follows that
 * list, which `RemintPanel` reads again each time an owner opens Codes and
 * counts from. The household chosen stays chosen. A read that fails here empties
 * the picker, since the codes it held may be dead, until the list is read. So
 * does a list that is held, while a re-mint nobody answered may still be running.
 */
export default function InviteMessageCopy(props: InviteMessageCopyProps) {
  const { authFetch } = useAuth();
  const [households, setHouseholds] = createStore<OrganiserHouseholdRow[]>([]);
  const [status, setStatus] = createSignal<"loading" | "ready" | "failed" | "checking">("loading");
  const [chosenId, setChosenId] = createSignal("");
  const [sentNow, setSentNow] = createSignal<ReadonlySet<string>>(new Set());
  const pickerId = createUniqueId();
  const pickerNoteId = createUniqueId();
  const copyNoteId = createUniqueId();

  let readSeq = 0;

  function offerNone(why: "failed" | "checking") {
    setStatus(why);
    setChosenId("");
    setHouseholds(reconcile([], "familyId"));
  }

  async function loadHouseholds(): Promise<void> {
    const mine = ++readSeq;
    try {
      const loaded = await ensureHouseholds(authFetch, props.weddingId);
      if (mine !== readSeq) return;
      if (!loaded) throw new Error("households unavailable");
      setStatus("ready");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      if (mine !== readSeq) return;
      offerNone("failed");
    }
  }
  createEffect(
    () => areHouseholdsHeld(props.weddingId),
    (areHeld) => {
      if (!areHeld) return;
      readSeq += 1;
      offerNone("checking");
    },
  );
  createEffect(
    () => status() === "failed",
    (isUnread) => void props.onUnread?.(isUnread),
  );
  createEffect(
    () => props.codesRevision,
    (_revision, before) => {
      if (before !== undefined) invalidateHouseholds(props.weddingId);
      void loadHouseholds();
    },
  );
  createEffect(
    () => {
      const rows = householdsAccessor(props.weddingId)();
      const isRead = status() === "ready" || hasCachedHouseholds(props.weddingId);
      return status() !== "loading" && isRead ? rows : null;
    },
    (rows) => {
      if (rows === null) return;
      setStatus("ready");
      setHouseholds(reconcile(structuredClone(rows.filter(canReceive)), "familyId"));
    },
  );

  const pickerNote = () =>
    status() === "failed"
      ? "Couldn't load your households. Refresh to try again."
      : status() === "checking"
        ? "Checking the codes…"
        : status() === "ready" && households.length === 0
          ? "No households to choose yet."
          : null;
  const chosen = () => households.find((row) => row.familyId === chosenId()) ?? null;
  const isSent = (row: OrganiserHouseholdRow) =>
    row.codeSharedAt !== null || sentNow().has(row.publicId);
  const unsaved = () => asSent(props.draftLine) !== asSent(props.savedLine);
  const message = (line: string | null) =>
    buildInviteMessage(
      props.weddingName,
      chosen()?.publicId ?? CODE_PLACEHOLDER,
      props.weddingSlug,
      line,
    );

  async function copy() {
    if (unsaved()) return;
    const household = chosen();
    if (!(await copyToClipboard(message(props.savedLine)))) {
      toast.error("Couldn't copy automatically. Select the message above and copy it by hand.");
      return;
    }
    if (!household) {
      toast.success("Copied the message with a placeholder for the code");
      return;
    }
    toast.success(`Copied ${household.familyName}'s invite message`);
    if (!props.canEdit) return;
    const { publicId } = household;
    const outcome = await markHouseholdShared(authFetch, props.weddingId, household);
    if (outcome === "marked") setSentNow((prev) => new Set(prev).add(publicId));
    if (outcome === "code_changed") {
      toast.error(CODE_CHANGED_MESSAGE);
      await loadHouseholds();
    }
  }

  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-col gap-1.5">
        <label for={pickerId} class="font-body text-text-muted text-ui-sm">
          Household
        </label>
        <Select
          size="form"
          class="grid-cols-1"
          id={pickerId}
          value={chosenId()}
          aria-describedby={pickerNote() ? pickerNoteId : undefined}
          onChange={(e) => setChosenId(e.currentTarget.value)}
        >
          <option value="">No household (placeholder code)</option>
          <For each={households}>
            {(row) => (
              <option value={row.familyId}>
                {`${row.familyName} · ${row.publicId}${isSent(row) ? " · sent" : ""}`}
              </option>
            )}
          </For>
        </Select>
        <Show when={pickerNote()}>
          {(note) => (
            <span id={pickerNoteId} class={NOTE_CLASS}>
              {note()}
            </span>
          )}
        </Show>
      </div>
      <p
        data-testid="invite-message-preview"
        class="border-border font-body text-text text-ui-sm rounded-ui-field border p-3 wrap-break-word whitespace-pre-wrap select-all"
      >
        {message(props.draftLine)}
      </p>
      <div class="flex flex-wrap items-center gap-3">
        <Button
          variant="quiet"
          size="sm"
          aria-disabled={unsaved() ? "true" : undefined}
          aria-describedby={unsaved() ? copyNoteId : undefined}
          onClick={() => void copy()}
        >
          <Copy aria-hidden="true" strokeWidth={1.75} class="size-3.5 shrink-0" />
          {chosen() ? "Copy message" : "Copy template"}
        </Button>
        <Show when={unsaved()}>
          <span id={copyNoteId} class={NOTE_CLASS}>
            Save the invite to copy the new first line.
          </span>
        </Show>
      </div>
    </div>
  );
}
