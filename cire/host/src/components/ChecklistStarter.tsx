import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js";

import { apiUrl, redirectToLogin, weddingPath } from "../lib/api";
import { TIMEFRAME_BUCKETS } from "../lib/checklist-buckets";
import { toLocalDateKey } from "../lib/overview-agenda";
import { invalidateSettings, settingsAccessor, type WeddingSettings } from "../lib/settings-store";
import {
  ensureStarterPreviewLoaded,
  hasStarterPreview,
  invalidateStarterPreview,
  type StarterPreview as Preview,
  type StarterPreviewItem as PreviewItem,
  starterPreviewAccessor,
  starterPreviewFrom,
  type StarterPreviewWire,
} from "../lib/starter-store";
import { readTaskRow, setFreshTasks, type TaskWire } from "../lib/tasks-store";
import { haptic } from "../lib/touch-feedback";
import { monthOf } from "../lib/wedding-month";
import { needsSignIn, readWeddingJson } from "../lib/wedding-read";

const PREVIEW_PATH = "/tasks/templates/starter";
const TITLE_ID = "checklist-starter-title";

const NEW_DATES = "The wedding date has changed, so these dates are new. Check them, then add.";
const NO_DATES =
  "The wedding date has been removed, so these tasks have no due dates. Check them, then add.";
const MOVED_WHILE_CLOSED =
  "The wedding date changed, so nothing was added. Open the list again to see the new dates.";
const NOT_READ = "Couldn't load the list. Try again in a moment.";
const ALL_REMOVED = "Those tasks were removed while this was open, so nothing was added.";

function removedSince(before: Preview | null, now: Preview): string[] {
  const listed = new Set(before?.items.filter((i) => i.state !== "removed").map((i) => i.key));
  return now.items.filter((i) => i.state === "removed" && listed.has(i.key)).map((i) => i.key);
}

interface StarterProps {
  weddingId: string;
  /** Owner? Only an owner can set the wedding month the due dates count from. */
  canManage?: boolean;
}

/** The starter list, shared by the link that opens it and the dialog it opens. */
export type Starter = ReturnType<typeof createStarter>;

/**
 * The starter list: a preview of suggested tasks, each due a set time before
 * the first event in or after the wedding's month (or the month's 1st until
 * there is one), or with no month before the first event of any kind, from
 * which the couple picks what to add.
 *
 * {@link StarterLink} opens it from the Add task form, and
 * {@link ChecklistStarter} draws it. It opens only once its tasks have been
 * read, so it never changes size as they come.
 *
 * Ticked at first: every item not yet on the checklist whose date is still
 * ahead (or that has no date yet). Left for the couple to tick: an item whose
 * date has already passed, and an item they deleted earlier — ticking that one
 * is how they ask for it back. Every item whose date has passed leads the
 * dialog in one group, a deleted one among them, and is added with no due date.
 *
 * Add reads the preview again before it sends anything. When the day the dates
 * count from has moved since the dialog was drawn, it draws the new dates, keeps
 * the ticks changed by hand and adds nothing until the next press. A ticked task
 * that somebody removed since is left out, and stays off until it is ticked
 * again. Add keeps keyboard focus through all of it.
 */
export function createStarter(props: StarterProps) {
  const { authFetch } = useAuth();
  const [open, setOpen] = createSignal(false);
  const [preview, setPreview] = createSignal<Preview | null>(null);
  const [applyError, setApplyError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [picked, setPicked] = createSignal<ReadonlySet<string>>(new Set());
  const [past, setPast] = createSignal<ReadonlySet<string>>(new Set());
  const [told, setTold] = createSignal<string | null>(null);
  const [outdated, setOutdated] = createSignal<WeddingSettings | null>(null);
  const byHand = new Set<string>();

  const path = () => apiUrl(weddingPath(props.weddingId, PREVIEW_PATH));

  const isPast = (item: PreviewItem) => past().has(item.key);

  async function fetchPreview(): Promise<Preview> {
    const { preview: wire } = await readWeddingJson<{ preview: StarterPreviewWire }>(
      authFetch,
      props.weddingId,
      PREVIEW_PATH,
    );
    return starterPreviewFrom(wire);
  }

  function choose(loaded: Preview) {
    const today = toLocalDateKey(epochMilliseconds())!;
    const pastKeys = new Set(
      loaded.items.filter((i) => i.dueAt !== null && i.dueAt < today).map((i) => i.key),
    );
    setPast(pastKeys);
    for (const key of removedSince(preview(), loaded)) byHand.delete(key);
    const ticked = ({ key, state }: PreviewItem) =>
      state !== "added" &&
      (byHand.has(key) ? picked().has(key) : state === "new" && !pastKeys.has(key));
    setPicked(new Set(loaded.items.filter(ticked).map((i) => i.key)));
    setPreview(loaded);
  }

  const cached = starterPreviewAccessor(untrack(() => props.weddingId));
  const read = () => ensureStarterPreviewLoaded(props.weddingId, fetchPreview);

  function show(loaded: Preview) {
    setPreview(null);
    setPicked(new Set<string>());
    byHand.clear();
    setTold(null);
    setApplyError(null);
    choose(loaded);
    setOpen(true);
  }

  async function openWhenRead(gone: () => boolean): Promise<string | null> {
    try {
      const isRead =
        hasStarterPreview(props.weddingId) || (await read()) || (!gone() && (await read()));
      if (gone()) return null;
      const value = cached();
      if (!isRead || value === null) return NOT_READ;
      show(value);
      return null;
    } catch (err) {
      if (!needsSignIn(err)) return NOT_READ;
      redirectToLogin();
      return null;
    }
  }

  function readAhead() {
    read().catch((err: unknown) => {
      if (needsSignIn(err)) redirectToLogin();
    });
  }

  function close() {
    setOpen(false);
  }

  function toggle(key: string) {
    const next = new Set(picked());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    byHand.add(key);
    setPicked(next);
  }

  const settings = settingsAccessor(props.weddingId);
  const dueRule = () => {
    if (preview()?.countsFrom === null) {
      return "Due dates count back from the first event in or after your wedding month.";
    }
    const profile = settings();
    if (!profile || profile === outdated()) return "Due dates count back from your wedding.";
    if (monthOf(profile) !== null) {
      return "Due dates count back from the first event in or after your wedding month. Until you add one, they count from the 1st.";
    }
    return props.canManage
      ? "Due dates count back from your first event. Set your wedding month in Settings to count from the first event in or after it instead."
      : "Due dates count back from your first event. Once an owner chooses the wedding month, they count from the first event in or after it.";
  };

  const items = () => preview()?.items ?? [];
  const late = createMemo(() => {
    const pastItems = items().filter(isPast);
    return [
      ...pastItems.filter((i) => i.state === "new"),
      ...pastItems.filter((i) => i.state === "removed"),
    ];
  });
  const upcoming = (state: PreviewItem["state"]) =>
    items().filter((i) => i.state === state && !isPast(i));
  const groups = createMemo(() =>
    TIMEFRAME_BUCKETS.map((bucket) => ({
      label: bucket.label,
      items: upcoming("new").filter((i) => i.timeframeBucket === bucket.key),
    })).filter((group) => group.items.length > 0),
  );
  const removed = createMemo(() => upcoming("removed"));
  const addedCount = createMemo(() => items().filter((i) => i.state === "added").length);
  const count = () => picked().size;

  function redraw(latest: Preview, message: string, whenClosed: string) {
    invalidateStarterPreview(props.weddingId);
    haptic("reject");
    if (!open()) {
      toast.error(whenClosed);
      return;
    }
    choose(latest);
    setTold(message);
  }

  let adding = false;

  async function apply() {
    const drawn = preview();
    if (adding || !drawn || count() === 0) return;
    adding = true;
    setBusy(true);
    setApplyError(null);
    setTold(null);
    const keys = [...picked()];
    const passed = past();
    try {
      const latest = await fetchPreview();
      if (latest.countsFrom !== drawn.countsFrom) {
        const held = settings();
        setOutdated(held);
        if (held) invalidateSettings(props.weddingId);
        return redraw(
          latest,
          latest.countsFrom === null ? NO_DATES : NEW_DATES,
          MOVED_WHILE_CLOSED,
        );
      }
      const gone = new Set(removedSince(drawn, latest));
      const kept = keys.filter((key) => !gone.has(key));
      if (kept.length === 0) return redraw(latest, ALL_REMOVED, ALL_REMOVED);
      const undated = kept.filter((key) => passed.has(key));
      const res = await authFetch(path(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: kept.filter((key) => !passed.has(key)),
          undated,
        }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`apply ${res.status}`);
      const { added, tasks } = (await res.json()) as { added: number; tasks: TaskWire[] };
      setFreshTasks(props.weddingId, tasks.map(readTaskRow));
      setOpen(false);
      const left = undated.filter((key) => !tasks.some((t) => t.templateItem === key)).length;
      if (left > 0) {
        haptic("reject");
        toast.error(`Couldn't add ${left} of those tasks. Try again in a few minutes.`);
        return;
      }
      haptic("commit");
      toast.success(
        added === 0
          ? "Those tasks are already on your checklist."
          : `Added ${added} ${added === 1 ? "task" : "tasks"} to your checklist.`,
      );
    } catch (err) {
      if (needsSignIn(err)) return redirectToLogin();
      haptic("reject");
      const message = "Couldn't add those tasks. Try again in a moment.";
      if (open()) setApplyError(message);
      else toast.error(message);
    } finally {
      adding = false;
      setBusy(false);
    }
  }

  return {
    open,
    close,
    openWhenRead,
    readAhead,
    preview,
    canManage: () => props.canManage === true,
    dueRule,
    items,
    isPast,
    late,
    groups,
    removed,
    addedCount,
    picked,
    count,
    toggle,
    told,
    applyError,
    busy,
    apply,
  };
}

/**
 * The way in to the starter list, under the Add task form's button. The form
 * opening reads the list, and a press before it has come waits for it here.
 */
export function StarterLink(props: { starter: Starter }) {
  const starter = untrack(() => props.starter);
  const [waiting, setWaiting] = createSignal(false);
  const [unread, setUnread] = createSignal<string | null>(null);
  let gone = false;
  onSettled(starter.readAhead);
  onCleanup(() => (gone = true));

  const press = async () => {
    if (waiting()) return;
    setUnread(null);
    setWaiting(true);
    const why = await starter.openWhenRead(() => gone);
    if (gone) return;
    setWaiting(false);
    setUnread(why);
  };

  return (
    <div class="flex flex-col items-start gap-2">
      <Button
        variant="link"
        size="form"
        type="button"
        aria-disabled={waiting() ? "true" : undefined}
        onClick={() => void press()}
      >
        {waiting() ? "Opening…" : "Start from a list"}
      </Button>
      <Show when={unread()}>
        {(why) => (
          <Notice size="inline" tone="danger" alert>
            {why()}
          </Notice>
        )}
      </Show>
    </div>
  );
}

/**
 * The starter list's dialog. The page draws it outside the Add task form, which
 * moves in the document as the page changes shape: a dialog that moves closes.
 */
export default function ChecklistStarter(props: { starter: Starter }) {
  const starter = untrack(() => props.starter);
  const { preview, items, isPast, late, groups, removed, addedCount, count, busy, told } = starter;

  const row = (item: PreviewItem) => (
    <li class="py-1">
      <Checkbox
        box="native"
        checked={starter.picked().has(item.key)}
        onChange={() => starter.toggle(item.key)}
        label={
          <span class="flex flex-col">
            <span>{item.title}</span>
            <Show when={item.dueAt}>
              {(due) => (
                <span class="text-text-muted text-ui-xs" data-numeric>
                  {`${isPast(item) ? "usual date" : "due"} ${due()}${isPast(item) && item.state === "removed" ? " · you removed this earlier" : ""}`}
                </span>
              )}
            </Show>
          </span>
        }
      />
    </li>
  );

  return (
    <Modal
      open={starter.open()}
      onClose={starter.close}
      labelledBy={TITLE_ID}
      frame
      class="w-full max-w-lg"
    >
      <h2 id={TITLE_ID} class="font-display text-text text-ui-md px-6 pt-6 pb-1 font-light">
        Start from a list
      </h2>
      <div class="flex min-h-0 flex-col gap-4 overflow-y-auto px-6 pb-4">
        <p class="text-text-muted text-ui-sm leading-ui-snug -mb-1">
          {starter.dueRule()} Tick only what fits; you can change or delete any task later.
        </p>
        <Show when={preview()}>
          {(shown) => (
            <>
              <Show when={shown().countsFrom === null}>
                <Notice tone="info">
                  {starter.canManage()
                    ? "Set your wedding month in Settings, or add your first event, and the tasks still ahead get due dates. Until then they are added without one."
                    : "When the wedding month or a first event is added, the tasks still ahead get due dates. Until then they are added without one."}
                </Notice>
              </Show>
              <Show when={items().every((i) => i.state === "added")}>
                <p class="text-text-muted text-ui-sm">
                  Everything in the list is already on your checklist.
                </p>
              </Show>
              <Show when={late().length > 0}>
                <section class="flex flex-col gap-1">
                  <Eyebrow as="h3" tone="muted">
                    Check these first
                  </Eyebrow>
                  <p class="text-text-muted text-ui-sm leading-ui-snug">
                    Their usual dates have passed. Tick any you still need to do; they are added
                    with no due date.
                  </p>
                  <ul class="flex flex-col">
                    <For each={late()}>{row}</For>
                  </ul>
                </section>
              </Show>
              <For each={groups()}>
                {(group) => (
                  <section class="flex flex-col gap-1">
                    <Eyebrow as="h3" tone="muted">
                      {group.label}
                    </Eyebrow>
                    <ul class="flex flex-col">
                      <For each={group.items}>{row}</For>
                    </ul>
                  </section>
                )}
              </For>
              <Show when={removed().length > 0}>
                <section class="flex flex-col gap-1">
                  <Eyebrow as="h3" tone="muted">
                    You removed these earlier
                  </Eyebrow>
                  <ul class="flex flex-col">
                    <For each={removed()}>{row}</For>
                  </ul>
                </section>
              </Show>
              <Show when={addedCount() > 0}>
                <p class="text-text-muted text-ui-sm" data-numeric>
                  {addedCount()} already on your checklist.
                </p>
              </Show>
            </>
          )}
        </Show>
      </div>
      <div class="border-border flex flex-col gap-3 border-t px-6 py-4">
        <Show when={starter.applyError()}>
          <Notice tone="danger" alert>
            {starter.applyError()}
          </Notice>
        </Show>
        <Show when={told()}>
          <Notice tone="warn" alert>
            {told()}
          </Notice>
        </Show>
        <div class="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={starter.close} disabled={busy()}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void starter.apply()}
            disabled={count() === 0 && !told()}
            aria-disabled={busy() || count() === 0 ? "true" : undefined}
          >
            {busy() ? "Adding…" : `Add ${count()} ${count() === 1 ? "task" : "tasks"}`}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
