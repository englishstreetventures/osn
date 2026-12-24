import { useAuth } from "@shared/rp-auth/solid";
import { Chip } from "@shared/ui/ui/chip";
import { Field } from "@shared/ui/ui/field";
import { menuLabelClass, menuPanelClass } from "@shared/ui/ui/menu-classes";
import { ProfileHandleInput } from "@shared/ui/ui/profile-handle-input";
import type { JSX } from "@solidjs/web";
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from "@ui-sdk/solid/autocomplete";
import {
  createEffect,
  createSignal,
  flush,
  For,
  omit,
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
  "flex cursor-pointer flex-col justify-center gap-0.5 rounded-sm px-3 py-2 text-left outline-none " +
  "data-highlighted:bg-gold/10 [@media(max-width:40rem),(pointer:coarse)]:min-h-11 " +
  "forced-colors:data-highlighted:outline-2 forced-colors:data-highlighted:-outline-offset-2 forced-colors:data-highlighted:outline-solid";
const UNDER_POINTER = "transition-ui-colors duration-(--dur-fast) ease-(--ease-out)";
const UNDER_KEYS =
  "data-highlighted:outline-ui-focus data-highlighted:outline-2 data-highlighted:-outline-offset-2 data-highlighted:outline-solid";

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
  let input!: HTMLInputElement;
  let place!: HTMLDivElement;
  let sent = untrack(() => props.value);
  const [suggestions, setSuggestions] = createSignal<HandleSuggestion[]>([]);
  const [open, setOpen] = createSignal(false);
  const listShown = () => open() && suggestions().length > 0;
  const [pointerActive, setPointerActive] = createSignal(false);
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
      setOpen(false);
    };
    form?.addEventListener("submit", onSubmit);
    return () => form?.removeEventListener("submit", onSubmit);
  });

  function show(list: HandleSuggestion[], browsing: boolean) {
    setSuggestions(list);
    setBrowsingConnections(browsing);
    if (hasLeft) return;
    setOpen(list.length > 0);
    setSaid(foundWords(list.length, browsing));
  }

  function showNothing() {
    setSuggestions([]);
    setOpen(false);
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

  const turnTo = (pointer: boolean) => {
    if (pointer === pointerActive()) return;
    setPointerActive(pointer);
    flush();
  };

  return (
    <Field label={props.label} errors={props.errors}>
      {(field) => (
        <div class="flex flex-wrap items-center gap-3">
          <div ref={place} class="relative min-w-48 flex-1">
            <Autocomplete
              value={props.value}
              onValueChange={(value, { reason }) =>
                reason === "item-press" ? pick(value) : onHandleInput(value)
              }
              open={listShown()}
              onOpenChange={(wanted) => setOpen(wanted)}
              items={suggestions().map(({ handle }) => ({ value: handle, label: handle }))}
              filter={false}
              announcement={() => null}
              disabled={props.disabled}
            >
              <AutocompleteInput
                {...field}
                ref={input}
                name="osnHandle"
                maxlength={64}
                placeholder="alice"
                onKeyDown={(event) => {
                  if (event.key.startsWith("Arrow")) turnTo(false);
                }}
                onFocus={() => void onHandleFocus()}
                onBlur={() => {
                  hasLeft = true;
                }}
                render={(attrs) => <ProfileHandleInput {...attrs} size="form" />}
              />
              <AutocompleteContent
                anchor={place}
                sideOffset={4}
                collisionPadding={8}
                class={`${menuPanelClass("accent")} w-(--anchor-width) animate-none!`}
                onMouseLeave={() => turnTo(false)}
              >
                <Show when={browsingConnections()}>
                  <p class={menuLabelClass("accent", "eyebrow")}>From your Musubi connections</p>
                </Show>
                <AutocompleteList
                  aria-label={
                    browsingConnections() ? "Your Musubi connections" : "Matching Musubi profiles"
                  }
                  class="max-h-60 overflow-auto"
                  render={(attrs) => <div {...omit(attrs, "aria-labelledby")} />}
                >
                  <For each={suggestions()}>
                    {(person) => (
                      <AutocompleteItem
                        value={person.handle}
                        label={person.handle}
                        class={`${ROW} ${pointerActive() ? UNDER_POINTER : UNDER_KEYS}`}
                        onPointerMove={() => turnTo(true)}
                      >
                        <span class="flex flex-wrap items-center gap-2">
                          <span class="font-body text-gold-ink text-ui-base">@{person.handle}</span>
                          <Show when={person.connected && !browsingConnections()}>
                            <Chip variant="outline" tone="accent">
                              Connected
                            </Chip>
                          </Show>
                        </span>
                        <Show when={person.displayName}>
                          <span class="font-body text-text-muted text-ui-sm">
                            {person.displayName}
                          </span>
                        </Show>
                      </AutocompleteItem>
                    )}
                  </For>
                </AutocompleteList>
              </AutocompleteContent>
            </Autocomplete>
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
