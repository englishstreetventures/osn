import { useAuth } from "@shared/rp-auth/solid";
import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { createMemo, createSignal, For, Show } from "solid-js";

import { CreateEventForm } from "../components/CreateEventForm";
import { Icon } from "../components/Icon";
import {
  DiscoveryFilters,
  emptyFilters,
  hasActiveFilters,
  type DiscoveryFilterValues,
} from "../explore/DiscoveryFilters";
import { ExploreCard } from "../explore/ExploreCard";
import { BBOX, ExploreMap } from "../explore/ExploreMap";
import { ExploreNav } from "../explore/ExploreNav";
import { FilterRail } from "../explore/FilterRail";
import { api } from "../lib/api";
import { showCreateForm, setShowCreateForm } from "../lib/createEventSignal";
import { localMidnight } from "../lib/local-time";
import { createRead } from "../lib/read";
import type { EventItem } from "../lib/types";
import { localToIso } from "../lib/utils";
import { fetchVenuePins } from "../lib/venues";

import "../explore/explore.css";

const DEFAULT_CURRENCY = "USD";

interface DiscoveryQuery {
  category?: string;
  from?: string;
  to?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  priceMin?: number;
  priceMax?: number;
  currency?: string;
  friendsOnly?: boolean;
}

interface DiscoveryResponse {
  events: EventItem[];
  nextCursor: { startTime: string; id: string } | null;
  series: Record<string, { id: string; title: string }>;
}

function chipToQuery(chip: string): DiscoveryQuery {
  if (chip === "all") return {};
  if (chip === "tonight") {
    return { to: epochMillisecondsToIso(localMidnight(epochMilliseconds(), 1)) };
  }
  if (chip === "free") {
    return { priceMax: 0, currency: DEFAULT_CURRENCY };
  }
  return { category: chip };
}

function mergeAdvanced(base: DiscoveryQuery, v: DiscoveryFilterValues): DiscoveryQuery {
  const merged: DiscoveryQuery = { ...base };
  if (v.from) merged.from = localToIso(v.from);
  if (v.to) merged.to = localToIso(v.to);
  if (v.priceMin != null) {
    merged.priceMin = v.priceMin;
    merged.currency ??= DEFAULT_CURRENCY;
  }
  if (v.priceMax != null) {
    merged.priceMax = v.priceMax;
    merged.currency ??= DEFAULT_CURRENCY;
  }
  if (v.friendsOnly) merged.friendsOnly = true;
  if (v.radiusKm != null && v.coords) {
    merged.radiusKm = v.radiusKm;
    merged.lat = v.coords.lat;
    merged.lng = v.coords.lng;
  }
  return merged;
}

async function fetchDiscovery(q: DiscoveryQuery): Promise<DiscoveryResponse> {
  const query: Record<string, string> = {};
  if (q.category) query.category = q.category;
  if (q.from) query.from = q.from;
  if (q.to) query.to = q.to;
  if (q.priceMin != null) query.priceMin = String(q.priceMin);
  if (q.priceMax != null) query.priceMax = String(q.priceMax);
  if (q.currency) query.currency = q.currency;
  if (q.friendsOnly) query.friendsOnly = "true";
  if (q.radiusKm != null && q.lat != null && q.lng != null) {
    query.lat = String(q.lat);
    query.lng = String(q.lng);
    query.radiusKm = String(q.radiusKm);
  }
  const { data, error } = await api.events.discover.get({ query });
  if (error) throw error;
  const body = data;
  if (!body || !("events" in body) || !Array.isArray(body.events)) {
    const reason =
      body && "error" in body
        ? body.error
        : body && "message" in body
          ? body.message
          : "Unknown discovery error";
    throw new Error(String(reason));
  }
  return {
    events: body.events as EventItem[],
    nextCursor: body.nextCursor ?? null,
    series: body.series ?? {},
  };
}

export function ExplorePage() {
  const { session } = useAuth();
  const viewer = () => session()?.osnProfileId ?? null;

  const [chip, setChip] = createSignal("all");
  const [advanced, setAdvanced] = createSignal<DiscoveryFilterValues>(emptyFilters());
  const [moreFiltersOpen, setMoreFiltersOpen] = createSignal(false);

  const query = createMemo(() => mergeAdvanced(chipToQuery(chip()), advanced()));

  const fetchSource = createMemo(() => ({ viewer: viewer(), q: query() }));
  const discovery = createRead(fetchSource, ({ q }) => fetchDiscovery(q));

  const feed = () => {
    if (discovery.state() === "errored") return "failed";
    if (discovery() === undefined) return discovery.loading() ? "loading" : "none";
    return "shown";
  };

  const venues = createRead(() => BBOX, fetchVenuePins);

  const [searchQuery, setSearchQuery] = createSignal("");
  const [hoveredId, setHoveredId] = createSignal<string | null>(null);

  // DEFER: search filters only the page the server returned until englishstreetventures/osn#504 lands.
  const filtered = createMemo(() => {
    const list = discovery()?.events ?? [];
    const q = searchQuery().toLowerCase().trim();
    if (!q) return list;
    return list.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        (e.venue ?? "").toLowerCase().includes(q) ||
        (e.location ?? "").toLowerCase().includes(q) ||
        (e.createdByName ?? "").toLowerCase().includes(q),
    );
  });

  const liveEvents = createMemo(() => filtered().filter((e) => e.status === "ongoing"));
  const featured = createMemo(() => filtered().find((e) => e.status !== "ongoing") ?? null);
  const rest = createMemo(() => {
    const featId = featured()?.id;
    const liveIds = new Set(liveEvents().map((e) => e.id));
    return filtered().filter((e) => e.id !== featId && !liveIds.has(e.id));
  });
  const seriesMap = createMemo(() => discovery()?.series ?? {});

  function handleFormSuccess() {
    setShowCreateForm(false);
    void discovery.reread();
  }

  return (
    <div class="min-h-screen">
      <ExploreNav
        query={searchQuery()}
        onQueryChange={setSearchQuery}
        eventCount={filtered().length || undefined}
        liveCount={liveEvents().length || undefined}
      />

      <Show when={showCreateForm()}>
        <div class="mx-auto max-w-3xl px-4 pt-6 md:px-8">
          <CreateEventForm
            onSuccess={handleFormSuccess}
            onCancel={() => setShowCreateForm(false)}
          />
        </div>
      </Show>

      <DiscoveryFilters
        open={moreFiltersOpen()}
        onOpenChange={setMoreFiltersOpen}
        signedIn={!!session()}
        value={advanced()}
        onApply={setAdvanced}
      />

      <div
        class="explore-body grid min-h-[60vh] gap-0"
        style={{ "grid-template-columns": "minmax(0, 1fr) 44%" }}
      >
        <div class="min-w-0 px-4 pt-6 pb-20 md:px-8">
          <FilterRail
            active={chip()}
            onSelect={setChip}
            onOpenMoreFilters={() => setMoreFiltersOpen(true)}
            moreFiltersActive={hasActiveFilters(advanced())}
          />

          <Show when={feed() === "loading"}>
            <p class="text-muted-foreground py-16 text-center">Loading events…</p>
          </Show>

          <Show when={feed() === "failed"}>
            <p class="text-destructive py-16 text-center">Failed to load events.</p>
          </Show>

          <Show when={feed() === "shown"}>
            <div aria-busy={discovery.loading() ? "true" : "false"}>
              <Show when={liveEvents().length > 0}>
                <div class="mt-6 mb-2.5 flex items-baseline justify-between">
                  <h2
                    class="text-ui-lg m-0 font-normal"
                    style={{ "font-family": "var(--font-serif)", "letter-spacing": "-0.01em" }}
                  >
                    Happening now
                  </h2>
                  <span
                    class="text-muted-foreground text-xs"
                    style={{ "font-family": "var(--font-mono)" }}
                  >
                    {liveEvents().length} LIVE
                  </span>
                </div>
                <div class="flex flex-col gap-3.5">
                  <For each={liveEvents()}>
                    {(e) => (
                      <ExploreCard
                        event={e}
                        series={e.seriesId ? (seriesMap()[e.seriesId] ?? null) : null}
                        hovered={hoveredId() === e.id}
                        onMouseEnter={() => setHoveredId(e.id)}
                        onMouseLeave={() => setHoveredId(null)}
                      />
                    )}
                  </For>
                </div>
              </Show>

              <Show when={featured()}>
                {(feat) => (
                  <>
                    <div class="mt-6 mb-2.5 flex items-baseline justify-between">
                      <h2
                        class="text-ui-lg m-0 font-normal"
                        style={{ "font-family": "var(--font-serif)", "letter-spacing": "-0.01em" }}
                      >
                        On your radar
                      </h2>
                      <span class="text-muted-foreground hover:text-foreground inline-flex cursor-pointer items-center gap-1 text-xs">
                        View all <Icon name="chevron-right" size={11} />
                      </span>
                    </div>
                    <div class="flex flex-col gap-3.5">
                      <ExploreCard
                        event={feat()}
                        series={feat().seriesId ? (seriesMap()[feat().seriesId!] ?? null) : null}
                        featured
                        hovered={hoveredId() === feat().id}
                        onMouseEnter={() => setHoveredId(feat().id)}
                        onMouseLeave={() => setHoveredId(null)}
                      />
                    </div>
                  </>
                )}
              </Show>

              <Show when={rest().length > 0}>
                <div class="mt-6 mb-2.5 flex items-baseline justify-between">
                  <h2
                    class="text-ui-lg m-0 font-normal"
                    style={{ "font-family": "var(--font-serif)", "letter-spacing": "-0.01em" }}
                  >
                    More events
                  </h2>
                  <span
                    class="text-muted-foreground text-xs"
                    style={{ "font-family": "var(--font-mono)" }}
                  >
                    {rest().length} events
                  </span>
                </div>
                <div class="flex flex-col gap-3.5">
                  <For each={rest()}>
                    {(e) => (
                      <ExploreCard
                        event={e}
                        series={e.seriesId ? (seriesMap()[e.seriesId] ?? null) : null}
                        hovered={hoveredId() === e.id}
                        onMouseEnter={() => setHoveredId(e.id)}
                        onMouseLeave={() => setHoveredId(null)}
                      />
                    )}
                  </For>
                </div>
              </Show>

              <Show when={filtered().length === 0}>
                <div class="text-muted-foreground py-16 text-center">
                  <div class="text-ui-xl mb-1.5" style={{ "font-family": "var(--font-serif)" }}>
                    Nothing here yet.
                  </div>
                  <div>Try a different filter or broaden your search.</div>
                </div>
              </Show>
            </div>
          </Show>
        </div>

        <aside class="explore-map-pane border-border bg-background sticky top-0 h-screen border-l">
          <ExploreMap
            events={filtered()}
            venues={venues() ?? []}
            hoveredId={hoveredId()}
            onHoverEvent={setHoveredId}
          />
        </aside>
      </div>
    </div>
  );
}

export default ExplorePage;
