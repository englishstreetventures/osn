import { useAuth } from "@shared/rp-auth/solid";
import { Chip } from "@shared/ui/ui/chip";
import { Field } from "@shared/ui/ui/field";
import { menuLabelClass, menuPanelClass } from "@shared/ui/ui/menu-classes";
import { ProfileHandleInput } from "@shared/ui/ui/profile-handle-input";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin } from "../lib/api";

interface HandleSuggestion {
  profileId: string;
  handle: string;
  displayName: string | null;
  connected?: boolean;
}

const SEARCH_DEBOUNCE_MS = 280;

const ROW =
  "flex cursor-pointer flex-col justify-center gap-0.5 rounded-sm px-3 py-2 text-left " +
  "[@media(max-width:40rem),(pointer:coarse)]:min-h-11";
const LIT =
  "bg-gold/10 forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid";

const foundWords = (count: number, browsing: boolean) => {
  if (browsing) return count === 0 ? "" : `${count} of your Musubi connections`;
  if (count === 0) return "Nobody found";
  return count === 1 ? "1 person found" : `${count} people found`;
};

interface HandleSearchProps {
  label: string;
  /** The handle in the field, which carries no "@". */
  value: string;
  /** Called with each change. `picked` is true when it came from a row of the
   *  list, and false when it was typed. */
  onValue: (value: string, picked: boolean) => void;
  /** What is wrong with the handle, drawn under the field and read aloud. */
  errors?: readonly string[];
  disabled?: boolean;
  /** Drawn beside the field: the button that sends the handle. */
  children?: JSX.Element;
}

/**
 * A field for a Musubi handle that searches as it is typed in, and offers the
 * organiser's own connections before a letter is. It says how many people it
 * found, or that it found nobody. Submitting the form it stands in closes the
 * list and drops a search still out. Setting `value` from
 * outside, as a caller does to empty the field once somebody is added, drops
 * the rows it holds, so the next focus reads the connections again.
 */
export default function HandleSearch(props: HandleSearchProps) {
  const { authFetch } = useAuth();
  const listId = createUniqueId();
  const optionId = (i: number) => `${listId}-${i}`;
  let input!: HTMLInputElement;
  let sent = untrack(() => props.value);
  const [suggestions, setSuggestions] = createSignal<HandleSuggestion[]>([]);
  const [open, setOpen] = createSignal(false);
  const listShown = () => open() && suggestions().length > 0;
  const [pointerActive, setPointerActive] = createSignal(false);
  const [activeIdx, setActiveIdx] = createSignal(-1);
  const [said, setSaid] = createSignal("");
  const [browsingConnections, setBrowsingConnections] = createSignal(false);
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let searchSeq = 0;
  let inFlight: AbortController | undefined;
  let connectionsFetched = false;
  let hasLeft = false;
  let cachedConnections: HandleSuggestion[] = [];

  function dropSearch() {
    clearTimeout(debounceTimer);
    searchSeq++;
    inFlight?.abort();
  }

  onCleanup(dropSearch);

  function send(value: string, picked: boolean) {
    sent = value;
    props.onValue(value, picked);
  }

  createEffect(
    () => props.value,
    (value) => {
      if (value === sent) return;
      sent = value;
      setSuggestions([]);
      connectionsFetched = false;
      cachedConnections = [];
    },
  );

  onSettled(() => {
    const form = input.form;
    const onSubmit = () => {
      if (!props.value.trim()) return;
      dropSearch();
      closeSuggestions();
    };
    form?.addEventListener("submit", onSubmit);
    return () => form?.removeEventListener("submit", onSubmit);
  });

  function closeSuggestions() {
    setOpen(false);
    setActiveIdx(-1);
  }

  function show(list: HandleSuggestion[], browsing: boolean) {
    setSuggestions(list);
    setActiveIdx(-1);
    setBrowsingConnections(browsing);
    if (hasLeft) return;
    setOpen(list.length > 0);
    setSaid(foundWords(list.length, browsing));
  }

  function showNothing() {
    setSuggestions([]);
    closeSuggestions();
  }

  async function runSearch(raw: string) {
    const q = raw.trim();
    if (q.length === 0) {
      if (connectionsFetched && cachedConnections.length > 0) return show(cachedConnections, true);
      connectionsFetched = true;
    }
    const seq = ++searchSeq;
    inFlight?.abort();
    const controller = new AbortController();
    inFlight = controller;
    try {
      const res = await authFetch(
        apiUrl(`/api/organiser/handle-search?q=${encodeURIComponent(q)}`),
        { signal: controller.signal },
      );
      if (seq !== searchSeq) return;
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) return showNothing();
      const body = (await res.json()) as { profiles?: HandleSuggestion[] };
      const list = Array.isArray(body.profiles) ? body.profiles : [];
      if (q.length === 0) cachedConnections = list;
      show(list, q.length === 0);
    } catch (err) {
      if (seq !== searchSeq) return;
      if (controller.signal.aborted) return;
      if (isAuthExpired(err)) return redirectToLogin();
      showNothing();
    }
  }

  function onHandleInput(raw: string) {
    const value = raw.replace(/^@+/, "");
    hasLeft = false;
    setSaid("");
    send(value, false);
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => void runSearch(value), SEARCH_DEBOUNCE_MS);
  }

  async function onHandleFocus() {
    hasLeft = false;
    if (suggestions().length > 0) {
      setOpen(true);
      return;
    }
    if (props.value.trim().length > 0 || connectionsFetched) return;
    await runSearch("");
  }

  function pick(handle: string) {
    send(handle, true);
    setSaid("");
    showNothing();
  }

  function moveTo(i: number) {
    setActiveIdx(i);
    document.getElementById(optionId(i))?.scrollIntoView({ block: "nearest" });
  }

  function onHandleKeyDown(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setPointerActive(false);
    if (!listShown()) {
      if (e.key === "ArrowDown" && suggestions().length > 0) {
        e.preventDefault();
        setOpen(true);
        setActiveIdx(0);
      }
      return;
    }
    const last = suggestions().length - 1;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        moveTo(activeIdx() >= last ? 0 : activeIdx() + 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        moveTo(activeIdx() <= 0 ? last : activeIdx() - 1);
        break;
      case "Enter": {
        const i = activeIdx();
        if (i >= 0 && i <= last) {
          e.preventDefault();
          pick(suggestions()[i]!.handle);
        }
        break;
      }
      case "Escape":
        e.preventDefault();
        closeSuggestions();
        break;
    }
  }

  return (
    <Field label={props.label} errors={props.errors}>
      {(field) => (
        <div class="flex flex-wrap items-center gap-3">
          <div class="relative min-w-48 flex-1 max-[20rem]:min-w-[min(100%,12rem)]">
            <ProfileHandleInput
              {...field}
              ref={input}
              size="form"
              name="musubiHandle"
              value={props.value}
              maxlength={64}
              placeholder="alice"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- the input is the combobox: ARIA 1.2 puts the role on it
              role="combobox"
              aria-expanded={listShown() ? "true" : "false"}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={
                listShown() && activeIdx() >= 0 ? optionId(activeIdx()) : undefined
              }
              onInput={(e) => onHandleInput(e.currentTarget.value)}
              onKeyDown={onHandleKeyDown}
              onBlur={() => {
                hasLeft = true;
                closeSuggestions();
              }}
              onFocus={() => void onHandleFocus()}
              disabled={props.disabled}
            />
            <Show when={listShown()}>
              <div
                class={`${menuPanelClass("accent")} absolute top-full right-0 left-0 z-11 mt-1`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseLeave={() => setPointerActive(false)}
              >
                <Show when={browsingConnections()}>
                  <p class={menuLabelClass("accent", "eyebrow")}>From your Musubi connections</p>
                </Show>
                <ul
                  id={listId}
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/no-noninteractive-element-to-interactive-role -- a `<select>` cannot draw these rows; this is the ARIA listbox pattern
                  role="listbox"
                  aria-label={
                    browsingConnections() ? "Your Musubi connections" : "Matching Musubi profiles"
                  }
                  class="max-h-60 overflow-auto"
                >
                  <For each={suggestions()}>
                    {(s, i) => (
                      <li
                        id={optionId(i())}
                        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/no-noninteractive-element-to-interactive-role -- a `<select>` cannot draw these rows; this is the ARIA listbox pattern
                        role="option"
                        aria-selected={activeIdx() === i() ? "true" : "false"}
                        onClick={() => pick(s.handle)}
                        onPointerMove={() => {
                          setPointerActive(true);
                          setActiveIdx(i());
                        }}
                        class={[
                          ROW,
                          {
                            "transition-ui-colors duration-(--dur-fast) ease-(--ease-out)":
                              pointerActive(),
                            [LIT]: activeIdx() === i(),
                            "outline-ui-focus outline-2 -outline-offset-2 outline-solid":
                              activeIdx() === i() && !pointerActive(),
                          },
                        ]}
                      >
                        <span class="flex flex-wrap items-center gap-2">
                          <span class="font-body text-gold-ink text-ui-base">@{s.handle}</span>
                          <Show when={s.connected && !browsingConnections()}>
                            <Chip variant="outline" tone="accent">
                              Connected
                            </Chip>
                          </Show>
                        </span>
                        <Show when={s.displayName}>
                          <span class="font-body text-text-muted text-ui-sm">{s.displayName}</span>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>
            <span aria-live="polite" class="sr-only">
              {said()}
            </span>
          </div>
          {props.children}
        </div>
      )}
    </Field>
  );
}
