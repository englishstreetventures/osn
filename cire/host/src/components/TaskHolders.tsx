import { eyebrowClass } from "@cire/ui/eyebrow";
import PersonAvatar from "@cire/ui/person-avatar";
import { Notice } from "@shared/ui/ui/notice";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@shared/ui/ui/popover";
import type { SafeProps } from "@shared/ui/ui/props";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, createUniqueId, For, Show } from "solid-js";

import { createDroplet } from "../lib/droplet";
import { type HostSeat, type SeatFace, seatName } from "../lib/hosts-store";
import { ROLE_COPY } from "../lib/wedding-roles";

/** One holder of a task, in stack order. `seat` is absent while the wedding's
 *  seats have not loaded, and there is no name or photo to give yet. A face
 *  and a name are all a holder needs, so the run sheet's people, who carry no
 *  role, are holders too. */
export interface Holder {
  hostId: string;
  seat?: SeatFace;
}

const FACES = 3;
const SEARCH_ABOVE = 5;

let conjunction: Intl.ListFormat | undefined;
const listOf = (names: string[]) =>
  (conjunction ??= new Intl.ListFormat("en-AU", { type: "conjunction" })).format(names);

interface TaskHoldersProps {
  /** The task's title, for the trigger's name. */
  title: string;
  /** The task is open, not done. */
  open: boolean;
  /** Who holds it, reader first, then in the order they were put on it. A
   *  seat that has gone is left out once the seats have loaded. */
  holders: readonly Holder[];
  /** An owner or editor: the stack is a trigger, with the + on top. */
  canAssign: boolean;
  /** Every seat on the wedding, or `null` until they load. */
  seats: readonly HostSeat[] | null;
  /** The seats could not be read. */
  seatsFailed: boolean;
  /** The reader's own seat, listed first and marked as them. */
  viewerHostId: string | null;
  /** Does the seat show as holding the task, picks still out included? */
  holds: (hostId: string) => boolean;
  /** A write of this task is out. */
  busy: boolean;
  /** The popover is opening: read the seats it offers. */
  onOpen: () => void;
  /** Put the seat on the task, or take it off. */
  onToggle: (hostId: string) => void;
}

/**
 * Who holds a checklist task, on its row: an overlapping stack of faces, the
 * reader first, three of them and then a "+N" bubble.
 *
 * An owner or editor sees the stack as one control, with a dotted circle
 * holding a + as its top-right layer — there even on a task nobody holds — and
 * it opens a popover that puts people on the task and takes them off. Anyone
 * else sees the faces alone; an open task nobody holds shows them an empty
 * dotted circle, and a done one nothing at all.
 *
 * The faces are pictures only. The names are in text beside them, for every
 * role: "Held by Sam Lee and @jo".
 */
export default function TaskHolders(props: TaskHoldersProps) {
  const faces = createMemo(() => props.holders.slice(0, FACES).map((h) => h.hostId));
  const rest = () => props.holders.slice(FACES);
  const holderById = createMemo(() => new Map(props.holders.map((h) => [h.hostId, h])));
  const nameOf = (holder: Holder | undefined) => (holder?.seat ? seatName(holder.seat) : undefined);

  const heldBy = () => {
    const holders = props.holders;
    if (holders.length === 0) return null;
    if (holders.some((h) => !h.seat)) {
      return `Held by ${holders.length} ${holders.length === 1 ? "person" : "people"}`;
    }
    return `Held by ${listOf(holders.map((h) => nameOf(h)!))}`;
  };

  const stack = (beforePlus: boolean): JSX.Element => (
    <>
      <For each={faces()}>
        {(hostId) => {
          const holder = () => holderById().get(hostId);
          return (
            <span data-holder={hostId} title={nameOf(holder())} class="rounded-full">
              <PersonAvatar fallback="blank" ring url={holder()?.seat?.avatarUrl} class="size-7" />
            </span>
          );
        }}
      </For>
      <Show when={rest().length > 0}>
        <span
          data-more
          aria-hidden="true"
          title={rest()
            .map((h) => nameOf(h))
            .filter(Boolean)
            .join(", ")}
          class={`bg-surface-raised text-text border-border-strong ring-bg font-body text-ui-xs relative flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full border ps-1 font-medium tabular-nums ring-2 ${beforePlus ? "pe-4" : "pe-1"}`}
        >
          {`+${rest().length}`}
        </span>
      </Show>
    </>
  );

  return (
    <div class="flex shrink-0 items-center">
      <Show when={heldBy()}>{(words) => <span class="sr-only">{words()}</span>}</Show>
      <Show
        when={props.canAssign}
        fallback={
          <Show
            when={props.holders.length > 0}
            fallback={
              <Show when={props.open}>
                <span
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                  role="img"
                  aria-label="Nobody assigned yet"
                  class="border-border-strong block size-7 rounded-full border-2 border-dotted"
                />
              </Show>
            }
          >
            <span aria-hidden="true" class="flex items-center -space-x-2">
              {stack(false)}
            </span>
          </Show>
        }
      >
        <AssignPopover {...props} stack={stack} />
      </Show>
    </div>
  );
}

function AssignTrigger(props: SafeProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      class="group flex items-center -space-x-2 rounded-full outline-offset-2"
    />
  );
}

function AssignHeading(props: SafeProps<"h2">) {
  return (
    <h2 {...props} class={`${eyebrowClass({ tone: "muted" })} px-4 pt-3 pb-2`}>
      {props.children}
    </h2>
  );
}

function AssignPopover(props: TaskHoldersProps & { stack: (beforePlus: boolean) => JSX.Element }) {
  const [open, setOpen] = createSignal(false);
  const droplet = createDroplet();
  let fromPanel: ((e: KeyboardEvent) => void) | undefined;

  return (
    <Popover
      open={open()}
      onOpenChange={(next, details) => {
        if (next) droplet.opening(details);
        setOpen(next);
        if (next) props.onOpen();
      }}
    >
      <PopoverTrigger
        aria-label={`Assign people to ${props.title}`}
        render={(attrs) => <AssignTrigger {...attrs} />}
      >
        {props.stack(true)}
        <span
          data-assign-plus
          aria-hidden="true"
          class="border-border-strong bg-bg text-text-muted group-hover:border-gold group-hover:text-text group-data-[open]:border-gold group-data-[open]:text-gold-ink ring-bg transition-ui-colors relative flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-dotted ring-2 duration-(--dur-fast) ease-(--ease-out)"
        >
          <svg
            viewBox="0 0 16 16"
            class="size-3.5"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
          >
            <path d="M8 3.25v9.5M3.25 8h9.5" />
          </svg>
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={6}
        initialFocus="content"
        motion="droplet-popover"
        padding="none"
        variant="accent"
        container={null}
        ref={droplet.panel}
        {...droplet.attrs()}
        class="flex w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden"
        onKeyDown={(e: KeyboardEvent) => {
          if (e.target === e.currentTarget && !(e.key === "Tab" && e.shiftKey)) {
            fromPanel?.(e);
          } else if (e.key === "Tab") {
            e.preventDefault();
            setOpen(false);
          }
        }}
      >
        <div class="droplet-popover-body flex min-h-0 flex-col">
          <PopoverTitle render={(attrs) => <AssignHeading {...attrs} />}>
            Assign people
          </PopoverTitle>
          <PeopleList {...props} answerPanel={(answer) => (fromPanel = answer)} />
        </div>
      </PopoverContent>
    </Popover>
  );
}

const NOBODY = -1;
const LIST_KEYS: ReadonlySet<string> = new Set([
  "ArrowDown",
  "ArrowUp",
  "Home",
  "End",
  "Enter",
  " ",
]);

function PeopleList(
  props: TaskHoldersProps & {
    answerPanel: (answer: (e: KeyboardEvent) => void) => void;
  },
) {
  const baseId = createUniqueId();
  const listId = `${baseId}-people`;
  const optionId = (index: number) => `${baseId}-person-${index}`;
  const [query, setQuery] = createSignal("");
  const [active, setActive] = createSignal(NOBODY);
  let listRef: HTMLUListElement | undefined;
  let searchRef: HTMLInputElement | undefined;

  const searchable = () => (props.seats?.length ?? 0) > SEARCH_ABOVE;
  const seatById = createMemo(() => new Map(props.seats?.map((s) => [s.hostId, s])));
  const people = createMemo(() => {
    const ids = (props.seats ?? []).map((s) => s.hostId);
    const me = props.viewerHostId;
    return me !== null && ids.includes(me) ? [me, ...ids.filter((id) => id !== me)] : ids;
  });
  const results = createMemo(() => {
    const q = query().trim().toLowerCase().replace(/^@/, "");
    if (!q || !searchable()) return people();
    return people().filter((id) => {
      const seat = seatById().get(id)!;
      return [seat.displayName, seat.handle, seatName(seat)].some((v) =>
        v?.toLowerCase().includes(q),
      );
    });
  });

  const toggleActive = () => {
    const id = results()[active()];
    if (id !== undefined) props.onToggle(id);
  };

  const onKeyDown = (e: KeyboardEvent, spaceToggles: boolean) => {
    const count = results().length;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActive((i) => (i + 1) % Math.max(count, 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActive((i) => (i === NOBODY ? count - 1 : (i - 1 + count) % Math.max(count, 1)));
        break;
      case "Home":
        e.preventDefault();
        setActive(0);
        break;
      case "End":
        e.preventDefault();
        setActive(Math.max(0, count - 1));
        break;
      case "Enter":
        e.preventDefault();
        toggleActive();
        break;
      case " ":
        if (!spaceToggles) break;
        e.preventDefault();
        toggleActive();
        break;
    }
  };

  createEffect(
    () => {
      const count = results().length;
      return active() >= count ? count - 1 : null;
    },
    (inRange) => {
      if (inRange !== null) setActive(inRange);
    },
  );

  const keyTarget = () => (searchable() ? searchRef : listRef);

  props.answerPanel((e) => {
    const into = keyTarget();
    if (!into) return;
    const typing = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (e.key === "Tab") {
      e.preventDefault();
      into.focus({ preventScroll: true });
    } else if (into === searchRef && typing) {
      into.focus({ preventScroll: true });
    } else if (LIST_KEYS.has(e.key)) {
      into.focus({ preventScroll: true });
      onKeyDown(e, into === listRef);
    }
  });

  createEffect(active, (index) => {
    const option = listRef?.querySelector<HTMLElement>(`[id="${optionId(index)}"]`);
    if (!listRef || !option) return;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < listRef.scrollTop) listRef.scrollTop = top;
    else if (bottom > listRef.scrollTop + listRef.clientHeight) {
      listRef.scrollTop = bottom - listRef.clientHeight;
    }
  });

  createEffect(searchable, (canSearch) => {
    if (canSearch && listRef && document.activeElement === listRef) {
      searchRef?.focus({ preventScroll: true });
    }
  });

  const activeId = () =>
    active() !== NOBODY && active() < results().length ? optionId(active()) : undefined;

  const status = () => {
    if (props.seats === null) return props.seatsFailed ? "" : "Finding the people on this wedding…";
    if (!searchable() || !query().trim()) return "";
    const count = results().length;
    if (count === 0) return `Nobody matches “${query()}”.`;
    return count === 1 ? "1 person matches" : `${count} people match`;
  };

  return (
    <>
      <Show when={props.seatsFailed && props.seats === null}>
        <div class="px-3 pb-2">
          <Notice tone="danger" alert>
            Couldn't load the people on this wedding. Close this and try again.
          </Notice>
        </div>
      </Show>
      <Show when={searchable()}>
        <div class="border-border focus-within:border-focus focus-within:ring-focus rounded-ui-field mx-3 mb-1 flex items-center gap-2 border px-2.5 focus-within:ring-1">
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            class="text-text-faint size-3.5 shrink-0"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
          >
            <circle cx="7" cy="7" r="4.25" />
            <path d="m10.25 10.25 3 3" />
          </svg>
          <input
            ref={searchRef}
            type="text"
            role="combobox"
            aria-label="Search people"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeId()}
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="Search by name or handle"
            value={query()}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setActive(e.currentTarget.value.trim() ? 0 : NOBODY);
            }}
            onKeyDown={(e) => onKeyDown(e, false)}
            class="font-body text-text placeholder:text-text-muted text-ui-sm min-w-0 flex-1 bg-transparent py-2 outline-none"
          />
        </div>
      </Show>
      <ul
        ref={listRef}
        id={listId}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/no-noninteractive-element-to-interactive-role
        role="listbox"
        aria-label="People"
        aria-multiselectable="true"
        aria-busy={props.busy ? "true" : undefined}
        aria-activedescendant={searchable() ? undefined : activeId()}
        tabindex={searchable() ? -1 : 0}
        onKeyDown={(e) => onKeyDown(e, true)}
        class={[
          "relative flex min-h-0 flex-col overscroll-contain p-1 focus-visible:-outline-offset-2",
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- no size token is this list's height
          { "max-h-[14.75rem] overflow-y-auto": searchable() },
        ]}
      >
        <For each={results()}>
          {(hostId, index) => {
            const seat = () => seatById().get(hostId)!;
            const on = () => props.holds(hostId);
            const you = () => hostId === props.viewerHostId;
            const lit = () => active() === index();
            return (
              <li
                id={optionId(index())}
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/no-noninteractive-element-to-interactive-role
                role="option"
                aria-selected={on() ? "true" : "false"}
                onMouseDown={(e) => e.preventDefault()}
                onPointerMove={() => setActive(index())}
                onClick={() => {
                  setActive(index());
                  props.onToggle(hostId);
                }}
                class={[
                  "font-body transition-ui-colors relative flex cursor-pointer items-center gap-3 rounded-sm px-3 py-2 duration-(--dur-fast) ease-(--ease-out) before:absolute before:inset-y-2 before:start-0 before:w-0.75 before:rounded-full",
                  { "bg-gold/10 before:bg-focus": lit() },
                ]}
              >
                <span
                  data-toggle
                  data-on={on() || undefined}
                  aria-hidden="true"
                  class={[
                    "transition-ui-colors flex size-5 shrink-0 items-center justify-center rounded-full border-2 duration-(--dur-fast) ease-(--ease-out)",
                    {
                      "border-border-strong": !on(),
                      "border-brand bg-brand text-on-brand": on(),
                    },
                  ]}
                >
                  <Show when={on()}>
                    <svg
                      data-tick
                      viewBox="0 0 16 16"
                      class="tick-pop size-3"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.25"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <path d="m3.5 8.25 3 3 6-6.5" />
                    </svg>
                  </Show>
                </span>
                <PersonAvatar fallback="blank" url={seat().avatarUrl} class="size-8" />
                <span class="flex min-w-0 flex-1 flex-col">
                  <span
                    data-name
                    class={["text-ui-sm truncate", { "text-gold-ink": lit(), "text-text": !lit() }]}
                  >
                    {seatName(seat())}
                  </span>
                  <span class="text-text-muted text-ui-xs truncate">
                    {you() ? `You · ${ROLE_COPY[seat().role].label}` : ROLE_COPY[seat().role].label}
                  </span>
                </span>
              </li>
            );
          }}
        </For>
      </ul>
      <output
        class={[
          "text-text-muted text-ui-sm block",
          {
            "sr-only": results().length > 0,
            "px-4 pt-3 pb-5": results().length === 0 && status() !== "",
            "text-center": props.seats !== null,
          },
        ]}
      >
        {status()}
      </output>
    </>
  );
}
