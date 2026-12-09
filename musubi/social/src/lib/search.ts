import type { SearchConnectionState, SearchResults } from "@osn/client";
import { createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js";

import { recommendationClient } from "./api";

const SEARCH_DEBOUNCE_MS = 250;

const MIN_QUERY_LENGTH = 1;

function normaliseQuery(raw: string): string {
  return raw.trim().replace(/^@+/, "");
}

const EMPTY: SearchResults = { people: [], organisations: [] };

export interface SearchController {
  query: () => string;
  setQuery: (value: string) => void;
  /** The query the current results correspond to, already normalised. */
  submitted: () => string;
  people: () => SearchResults["people"];
  organisations: () => SearchResults["organisations"];
  /** Flat list in render order — what arrow-key navigation indexes into. */
  flat: () => SearchRow[];
  loading: () => boolean;
  /** Set when the last request failed, so a surface can say so. */
  failed: () => boolean;
  tooShort: () => boolean;
  /** Local, optimistic overrides so a row can flip without a refetch. */
  connectionStatus: (handle: string, fallback: SearchConnectionState) => SearchConnectionState;
  setConnectionStatus: (handle: string, status: SearchConnectionState) => void;
}

export type SearchRow =
  | { kind: "person"; person: SearchResults["people"][number] }
  | { kind: "organisation"; organisation: SearchResults["organisations"][number] };

/**
 * The search state machine shared by the desktop rail combobox and the mobile
 * `/search` page: debounce, min-length gate, request abort, and the optimistic
 * connection-status overrides that let a row flip to "Requested" without a
 * refetch that would reorder the list under the user's cursor.
 *
 * `enabled` says whether a search may go out at all — false while signed
 * out. The client supplies and renews the access token itself, so nothing here
 * ever sees one.
 */
export function createSearchController(
  enabled: () => boolean,
  options: { limit?: number; orgLimit?: number } = {},
): SearchController {
  const [query, setQuery] = createSignal("");
  const [debounced, setDebounced] = createSignal("");
  const [overrides, setOverrides] = createSignal<Record<string, SearchConnectionState>>({});

  createEffect(() => {
    const next = query();
    const timer = setTimeout(() => setDebounced(next), SEARCH_DEBOUNCE_MS);
    onCleanup(() => clearTimeout(timer));
  });

  let inFlight: AbortController | null = null;
  onCleanup(() => inFlight?.abort());

  const [results] = createResource(
    () => {
      const q = normaliseQuery(debounced());
      return enabled() && q.length >= MIN_QUERY_LENGTH ? q : undefined;
    },
    async (q) => {
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;
      return await recommendationClient.search(q, {
        limit: options.limit,
        orgLimit: options.orgLimit,
        signal: controller.signal,
      });
    },
  );

  const current = (): SearchResults => {
    if (results.error !== undefined) return EMPTY;
    return results.latest ?? EMPTY;
  };
  const people = () => current().people;
  const organisations = () => current().organisations;

  const flat = createMemo((): SearchRow[] => [
    ...people().map((person): SearchRow => ({ kind: "person", person })),
    ...organisations().map((organisation): SearchRow => ({ kind: "organisation", organisation })),
  ]);

  return {
    query,
    setQuery,
    submitted: () => normaliseQuery(debounced()),
    people,
    organisations,
    flat,
    loading: () => results.loading,
    failed: () => results.error !== undefined,
    tooShort: () => normaliseQuery(query()).length < MIN_QUERY_LENGTH,
    connectionStatus: (handle, fallback) => overrides()[handle] ?? fallback,
    setConnectionStatus: (handle, status) =>
      setOverrides((prev) => ({ ...prev, [handle]: status })),
  };
}
