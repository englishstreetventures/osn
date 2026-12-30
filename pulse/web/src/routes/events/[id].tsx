import { useAuth } from "@shared/rp-auth/solid";
import { Badge } from "@shared/ui/ui/badge";
import { Card } from "@shared/ui/ui/card";
import { useParams, useSearchParams } from "@solidjs/router";
import { createEffect, createSignal, latest, untrack, Show } from "solid-js";

import { AddToCalendarButton } from "../../components/AddToCalendarButton";
import { CommsSummary } from "../../components/CommsSummary";
import { EventChatPlaceholder } from "../../components/EventChatPlaceholder";
import { MapPreview } from "../../components/MapPreview";
import { RsvpSection } from "../../components/RsvpSection";
import { ShareEventButton } from "../../components/ShareEventButton";
import { api } from "../../lib/api";
import { formatPrice } from "../../lib/formatPrice";
import { createRead } from "../../lib/read";
import { apiBaseUrl, recordShareExposure } from "../../lib/rsvps";
import { coerceShareSource, type ShareSource } from "../../lib/shareSource";
import { formatTime } from "../../lib/utils";

interface EventDetail {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  venue: string | null;
  latitude: number | null;
  longitude: number | null;
  category: string | null;
  startTime: string;
  endTime: string | null;
  status: "upcoming" | "ongoing" | "maybe_finished" | "finished" | "cancelled";
  imageUrl: string | null;
  visibility: "public" | "private";
  guestListVisibility: "public" | "connections" | "private";
  joinPolicy: "open" | "guest_list";
  allowInterested: boolean;
  priceAmount: number | null;
  priceCurrency: string | null;
  seriesId: string | null;
  createdByProfileId: string;
  createdByName: string | null;
}

const locationLabel = (e: EventDetail) => [e.venue, e.location].filter(Boolean).join(", ") || null;

async function fetchEvent(id: string): Promise<EventDetail | null> {
  const { data, error } = await api.events({ id }).get();
  if (error) return null;
  return (data?.event ?? null) as EventDetail | null;
}

export function EventDetailPage() {
  const params = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const { session } = useAuth();
  const currentProfileId = () => session()?.osnProfileId ?? null;

  const fetchKey = () => ({ id: params.id, viewer: currentProfileId() });
  const event = createRead(fetchKey, ({ id }) => fetchEvent(id));
  const shown = () => {
    const e = event();
    return e && e.id === latest(() => params.id) ? e : undefined;
  };
  const view = () => {
    if (event.state() === "errored") return "failed";
    if (shown()) return "shown";
    if (event.loading()) return "loading";
    return event() === null ? "missing" : "none";
  };
  const article = () => (view() === "shown" ? shown() : undefined);

  const [inboundSource, setInboundSource] = createSignal<ShareSource | null>(null);
  createEffect(
    () => params.id,
    () => {
      setInboundSource(untrack(() => coerceShareSource(searchParams.source)));
    },
  );
  createEffect(
    () => ({ source: inboundSource(), ev: event() }),
    ({ source, ev }) => {
      if (!source || !ev) return;
      void recordShareExposure(ev.id, source);
    },
  );

  return (
    <main class="mx-auto max-w-xl px-4 py-6">
      <div class="mb-4">
        <a href="/" class="text-primary text-sm hover:underline">
          ← Back to events
        </a>
      </div>

      <Show when={view() === "loading"}>
        <p class="text-muted-foreground py-16 text-center">Loading…</p>
      </Show>

      <Show when={view() === "failed"}>
        <p class="text-destructive py-16 text-center">Couldn't load this event.</p>
      </Show>

      <Show when={view() === "missing"}>
        <p class="text-destructive py-16 text-center">Event not found.</p>
      </Show>

      <Show when={article()}>
        {(e) => (
          <article class="flex flex-col gap-4">
            <Card class="overflow-hidden">
              <Show when={e().imageUrl}>
                <img class="h-56 w-full object-cover" src={e().imageUrl!} alt={e().title} />
              </Show>
              <div class="p-4">
                <div class="mb-2 flex items-center gap-2">
                  <Show when={e().category}>
                    <Badge variant="secondary" treatment="eyebrow">
                      {e().category}
                    </Badge>
                  </Show>
                  <Badge variant="outline">{formatPrice(e().priceAmount, e().priceCurrency)}</Badge>
                  <span
                    class={`text-xs ${
                      e().status === "ongoing"
                        ? "text-success font-semibold"
                        : e().status === "cancelled"
                          ? "text-destructive"
                          : "text-muted-foreground"
                    }`}
                  >
                    {e().status === "maybe_finished" ? "maybe finished" : e().status}
                  </span>
                  <Show when={e().visibility === "private"}>
                    <span class="text-muted-foreground text-xs">· Private</span>
                  </Show>
                </div>
                <h1 class="text-foreground mb-1 text-2xl font-bold">{e().title}</h1>
                <p class="text-muted-foreground mb-3 font-mono text-xs">
                  <span class="whitespace-nowrap">
                    {formatTime(e().startTime)}
                    <Show when={e().endTime}>{"\u00A0"}–</Show>
                  </span>
                  <Show when={e().endTime}>
                    {(end) => (
                      <>
                        {" "}
                        <span class="whitespace-nowrap">{formatTime(end())}</span>
                      </>
                    )}
                  </Show>
                </p>
                <Show when={e().createdByName}>
                  {(name) => <p class="text-muted-foreground mb-3 text-xs">Hosted by {name()}</p>}
                </Show>
                <Show when={e().seriesId}>
                  {(id) => (
                    <a
                      href={`/series/${id()}`}
                      class="border-border/60 hover:border-border mb-3 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs"
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M17 1l4 4-4 4" />
                        <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                        <path d="M7 23l-4-4 4-4" />
                        <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                      </svg>
                      <span>Part of a series</span>
                    </a>
                  )}
                </Show>
                <Show when={e().description}>
                  <p class="text-foreground text-sm whitespace-pre-wrap">{e().description}</p>
                </Show>
                <div class="mt-4 flex flex-wrap gap-2">
                  <AddToCalendarButton eventId={e().id} apiBaseUrl={apiBaseUrl} />
                  <ShareEventButton eventId={e().id} eventTitle={e().title} />
                </div>
              </div>
            </Card>

            <MapPreview
              latitude={e().latitude}
              longitude={e().longitude}
              label={locationLabel(e())}
            />

            <RsvpSection
              event={e()}
              currentProfileId={currentProfileId()}
              inboundSource={inboundSource()}
              onSourceConsumed={() => setInboundSource(null)}
            />

            <CommsSummary eventId={e().id} />

            <EventChatPlaceholder eventId={e().id} />
          </article>
        )}
      </Show>
    </main>
  );
}

export default EventDetailPage;
