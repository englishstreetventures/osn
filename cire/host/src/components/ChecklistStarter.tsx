import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { TIMEFRAME_BUCKETS } from "../lib/checklist-buckets";
import { toLocalDateKey } from "../lib/overview-agenda";
import { settingsAccessor } from "../lib/settings-store";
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
import LateIn from "./LateIn";

const STARTER_CLASS = `${cardClass({ padding: "sm" })} w-full items-start`;

interface ChecklistStarterProps {
  weddingId: string;
  /** Owner? Only an owner can set the wedding month the due dates count from. */
  canManage?: boolean;
  /** Tasks on the checklist, or null before they load. An empty checklist gets
   *  the full offer; a full one a quiet button. */
  taskCount: number | null;
  /** The page's own action, drawn beside this one. */
  children?: JSX.Element;
}

const TEMPLATE = "starter";
const TITLE_ID = "checklist-starter-title";

const SAMPLE_ITEMS: readonly PreviewItem[] = [
  "Choose a month",
  "Write the first guest list",
  "Visit a few places",
  "Ask friends to stand with you",
  "Find a photographer",
  "Taste some menus",
].map((title, i) => ({
  key: `sample-${i}`,
  title,
  timeframeBucket: "12m",
  dueAt: "2099-01-01",
  state: "new",
}));

/**
 * The starter checklist: a preview of suggested tasks, each due a set time
 * before the first event in or after the wedding's month (or the month's 1st
 * until there is one), or with no month before the first event of any kind,
 * from which the couple picks what to add. Rendered for an owner or editor
 * only.
 *
 * Ticked at first: every item not yet on the checklist whose date is still
 * ahead (or that has no date yet). Left for the couple to tick: an item whose
 * date has already passed, and an item they deleted earlier — ticking that one
 * is how they ask for it back. Every item whose date has passed leads the
 * dialog in one group, a deleted one among them, and is added with no due date.
 *
 * Add reads the preview again before it sends anything. When the day the dates
 * count from has moved since the dialog was drawn, it draws the new dates, keeps
 * the ticks changed by hand and adds nothing until the next press.
 */
export default function ChecklistStarter(props: ChecklistStarterProps) {
  const { authFetch } = useAuth();
  const [open, setOpen] = createSignal(false);
  const [preview, setPreview] = createSignal<Preview | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [applyError, setApplyError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [picked, setPicked] = createSignal<ReadonlySet<string>>(new Set());
  const [past, setPast] = createSignal<ReadonlySet<string>>(new Set());
  const [redrawn, setRedrawn] = createSignal(false);
  const byHand = new Set<string>();

  const path = () => apiUrl(weddingPath(props.weddingId, `/tasks/templates/${TEMPLATE}`));

  const isPast = (item: PreviewItem) => past().has(item.key);

  async function fetchPreview(): Promise<Preview> {
    const res = await authFetch(path());
    if (res.status === 401) {
      redirectToLogin();
      throw new Error("unauthenticated");
    }
    if (!res.ok) throw new Error(`preview ${res.status}`);
    return starterPreviewFrom(((await res.json()) as { preview: StarterPreviewWire }).preview);
  }

  function choose(loaded: Preview) {
    const today = toLocalDateKey(Date.now())!;
    const pastKeys = new Set(
      loaded.items.filter((i) => i.dueAt !== null && i.dueAt < today).map((i) => i.key),
    );
    setPast(pastKeys);
    const ticked = ({ key, state }: PreviewItem) =>
      state !== "added" &&
      (byHand.has(key) ? picked().has(key) : state === "new" && !pastKeys.has(key));
    setPicked(new Set(loaded.items.filter(ticked).map((i) => i.key)));
    setPreview(loaded);
  }

  let opening = 0;

  async function show(retried = false) {
    const mine = ++opening;
    setOpen(true);
    setPreview(null);
    setPicked(new Set<string>());
    byHand.clear();
    setRedrawn(false);
    setLoadError(null);
    setApplyError(null);
    const cached = starterPreviewAccessor(props.weddingId);
    const fresh = hasStarterPreview(props.weddingId) ? cached() : null;
    if (fresh) return choose(fresh);
    try {
      const loaded = await ensureStarterPreviewLoaded(props.weddingId, fetchPreview);
      if (mine !== opening || !open()) return;
      const value = cached();
      if (loaded && value) choose(value);
      else if (!loaded && !retried) await show(true);
      else if (!loaded) setLoadError("Couldn't load the starter checklist. Try again in a moment.");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      if (mine === opening) {
        setLoadError("Couldn't load the starter checklist. Try again in a moment.");
      }
    }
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
    const profile = redrawn() ? null : settings();
    if (!profile) return "Due dates count back from your wedding.";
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

  let adding = false;

  async function apply() {
    const drawn = preview();
    if (adding || !drawn || count() === 0) return;
    adding = true;
    setBusy(true);
    setApplyError(null);
    const keys = [...picked()];
    const undated = keys.filter((key) => past().has(key));
    try {
      const latest = await fetchPreview();
      if (latest.countsFrom !== drawn.countsFrom) {
        invalidateStarterPreview(props.weddingId);
        if (!open()) throw new Error("dates moved");
        choose(latest);
        setRedrawn(true);
        haptic("reject");
        return;
      }
      const res = await authFetch(path(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: keys.filter((key) => !past().has(key)),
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
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      const message = "Couldn't add those tasks. Try again in a moment.";
      if (open()) setApplyError(message);
      else toast.error(message);
    } finally {
      adding = false;
      setBusy(false);
    }
  }

  const row = (item: PreviewItem) => (
    <li class="py-1">
      <Checkbox
        box="native"
        checked={picked().has(item.key)}
        onChange={() => toggle(item.key)}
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
    <>
      <div class="flex shrink-0 items-center gap-2">
        <Show when={(props.taskCount ?? 0) > 0}>
          <Button variant="quiet" size="form" onClick={() => void show()}>
            Starter checklist
          </Button>
        </Show>
        {props.children}
      </div>
      <Show when={props.taskCount === 0}>
        <section class={STARTER_CLASS}>
          <h3 class="font-display text-text text-ui-md font-light">
            Start from a suggested checklist
          </h3>
          <p class="text-text-muted text-ui-sm leading-ui-snug max-w-prose">
            About twenty common planning tasks, each with its usual time before your wedding. Pick
            the ones that fit; they become ordinary tasks you can change or delete.
          </p>
          <Button variant="primary" onClick={() => void show()}>
            Preview the starter checklist
          </Button>
        </section>
      </Show>

      <Modal open={open()} onClose={close} labelledBy={TITLE_ID} frame class="w-full max-w-lg">
        <div class="flex flex-col gap-1 px-6 pt-6 pb-3">
          <h2 id={TITLE_ID} class="font-display text-text text-ui-md font-light">
            Starter checklist
          </h2>
          <p class="text-text-muted text-ui-sm leading-ui-snug">
            {dueRule()} Tick only what fits; you can change or delete any task later.
          </p>
        </div>
        <div
          class="flex min-h-0 flex-col gap-4 overflow-y-auto px-6 pb-4"
          aria-busy={!preview() && !loadError() ? "true" : "false"}
        >
          <Show when={loadError()}>
            <Notice tone="danger" alert>
              {loadError()}
            </Notice>
          </Show>
          <Show when={!preview() && !loadError()}>
            <output class="sr-only">Loading…</output>
            <LateIn>
              <SkeletonOutline>
                <section class="flex flex-col gap-1">
                  <Eyebrow as="h3" tone="muted">
                    A year before
                  </Eyebrow>
                  <ul class="flex flex-col">
                    <For each={SAMPLE_ITEMS}>{row}</For>
                  </ul>
                </section>
              </SkeletonOutline>
            </LateIn>
          </Show>
          <Show when={preview()}>
            {(shown) => (
              <>
                <Show when={shown().countsFrom === null}>
                  <Notice tone="info">
                    {props.canManage
                      ? "Set your wedding month in Settings, or add your first event, and the tasks still ahead get due dates. Until then they are added without one."
                      : "When the wedding month or a first event is added, the tasks still ahead get due dates. Until then they are added without one."}
                  </Notice>
                </Show>
                <Show when={items().every((i) => i.state === "added")}>
                  <p class="text-text-muted text-ui-sm">
                    Everything in the starter checklist is already on yours.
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
          <Show when={applyError()}>
            <Notice tone="danger" alert>
              {applyError()}
            </Notice>
          </Show>
          <Show when={redrawn() && !busy() && !applyError()}>
            <Notice tone="warn" alert>
              The wedding date has changed, so these dates are new. Check them, then add.
            </Notice>
          </Show>
          <div class="flex flex-wrap justify-end gap-2">
            <Button variant="quiet" onClick={close} disabled={busy()}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void apply()}
              disabled={busy() || !preview() || count() === 0}
            >
              {busy() ? "Adding…" : `Add ${count()} ${count() === 1 ? "task" : "tasks"}`}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
