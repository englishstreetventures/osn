import { useAuth } from "@shared/rp-auth/solid";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { Badge } from "@shared/ui/ui/badge";
import { Card } from "@shared/ui/ui/card";
import { useParams } from "@solidjs/router";
import { createSignal, For, latest, Show } from "solid-js";

import { localClock, timeLabel } from "../../lib/local-time";
import { createRead } from "../../lib/read";
import { fetchSeries, fetchSeriesInstances } from "../../lib/series";
import type { SeriesInstance, SeriesSummary } from "../../lib/series";
import { formatTime } from "../../lib/utils";

function summariseRRule(rrule: string): string {
  const parts: Record<string, string> = {};
  for (const seg of rrule.split(";")) {
    const [k, v] = seg.split("=");
    if (k && v != null) parts[k.toUpperCase()] = v;
  }
  const freq = parts.FREQ;
  const interval = parts.INTERVAL ? Number(parts.INTERVAL) : 1;
  const count = parts.COUNT ? Number(parts.COUNT) : null;
  const byday = parts.BYDAY?.split(",");

  let base = "";
  if (freq === "WEEKLY") {
    base = interval === 1 ? "Every week" : `Every ${interval} weeks`;
    if (byday && byday.length > 0) {
      interface WeekdayNames {
        readonly [code: string]: string;
      }
      const names: WeekdayNames = {
        SU: "Sunday",
        MO: "Monday",
        TU: "Tuesday",
        WE: "Wednesday",
        TH: "Thursday",
        FR: "Friday",
        SA: "Saturday",
      };
      base += " on " + byday.map((d) => names[d] ?? d).join(", ");
    }
  } else if (freq === "MONTHLY") {
    base = interval === 1 ? "Every month" : `Every ${interval} months`;
  } else {
    return rrule;
  }
  if (count != null) base += ` · ${count} occurrences`;
  return base;
}

function statusColour(status: SeriesInstance["status"]): string {
  if (status === "ongoing") return "font-semibold text-success";
  if (status === "cancelled") return "text-destructive";
  return "text-muted-foreground";
}

function InstanceRow(props: { instance: SeriesInstance }) {
  const i = props.instance;
  return (
    <a
      href={`/events/${i.id}`}
      class="hover:bg-muted/40 border-border/50 flex items-center gap-4 rounded-lg border p-3 transition"
    >
      <div class="flex min-w-14 flex-col items-center">
        <span
          class="text-ui-xs font-medium tracking-wider uppercase"
          style="color: var(--pulse-accent-strong, currentColor)"
        >
          {timeLabel(isoToEpochMilliseconds(i.startTime), { month: "short" })}
        </span>
        <span class="text-xl leading-none font-semibold">
          {localClock(isoToEpochMilliseconds(i.startTime))?.dayOfMonth}
        </span>
      </div>
      <div class="min-w-0 flex-1">
        <div class="mb-1 flex items-center gap-2">
          <span class={`text-xs ${statusColour(i.status)}`}>{i.status}</span>
          <Show when={i.instanceOverride}>
            <Badge variant="outline" treatment="eyebrow">
              Modified
            </Badge>
          </Show>
        </div>
        <h3 class="text-foreground truncate text-sm font-semibold">{i.title}</h3>
        <p class="text-muted-foreground truncate text-xs">
          {formatTime(i.startTime)}
          <Show when={i.venue}> · {i.venue}</Show>
        </p>
      </div>
    </a>
  );
}

function SeriesDetailPage() {
  const params = useParams<{ id: string }>();
  const { session } = useAuth();
  const viewer = () => session()?.osnProfileId ?? null;
  const [scope, setScope] = createSignal<"upcoming" | "past">("upcoming");

  const series = createRead(
    () => ({ id: params.id, viewer: viewer() }),
    ({ id }): Promise<SeriesSummary | null> => fetchSeries(id),
  );
  const instances = createRead(
    () => ({ id: params.id, viewer: viewer(), s: scope() }),
    async ({ id, s }) => ({ scope: s, rows: await fetchSeriesInstances(id, s) }),
  );
  const tab = () => latest(scope);

  const shown = () => {
    const found = series();
    return found && found.id === latest(() => params.id) ? found : undefined;
  };
  const view = () => {
    if (series.state() === "errored") return "failed";
    if (shown()) return "shown";
    if (series.loading()) return "loading";
    return series() === null ? "missing" : "none";
  };
  const article = () => (view() === "shown" ? shown() : undefined);

  const rows = () => {
    const answer = instances();
    return answer && answer.scope === tab() ? answer.rows : undefined;
  };
  const nights = () => {
    if (instances.state() === "errored") return "failed";
    const found = rows();
    if (found) return found.length === 0 ? "empty" : "shown";
    return instances.loading() ? "loading" : "none";
  };

  return (
    <main class="mx-auto max-w-2xl px-4 py-6">
      <div class="mb-4">
        <a href="/" class="text-primary text-sm hover:underline">
          ← Back to events
        </a>
      </div>

      <Show when={view() === "loading"}>
        <p class="text-muted-foreground py-16 text-center">Loading…</p>
      </Show>

      <Show when={view() === "failed"}>
        <p class="text-destructive py-16 text-center">Couldn't load this series.</p>
      </Show>

      <Show when={view() === "missing"}>
        <p class="text-destructive py-16 text-center">Series not found.</p>
      </Show>

      <Show when={article()} keyed>
        {(s) => (
          <article class="flex flex-col gap-6">
            <Card padding="md">
              <div class="mb-2 flex items-center gap-2">
                <Badge variant="secondary" treatment="eyebrow">
                  Recurring
                </Badge>
                <Show when={s.status === "cancelled"}>
                  <span class="text-destructive text-xs">Cancelled</span>
                </Show>
              </div>
              <h1
                class="text-foreground mb-2 text-3xl leading-tight"
                style='font-family: "Instrument Serif", serif; font-weight: 400;'
              >
                {s.title}
              </h1>
              <p
                class="text-muted-foreground mb-3 text-xs tracking-wide uppercase"
                style='font-family: "Geist Mono", ui-monospace, monospace;'
              >
                {summariseRRule(s.rrule)} · {s.timezone}
              </p>
              <Show when={s.createdByName}>
                {(name) => <p class="text-muted-foreground mb-3 text-xs">Hosted by {name()}</p>}
              </Show>
              <Show when={s.description}>
                <p class="text-foreground text-sm whitespace-pre-wrap">{s.description}</p>
              </Show>
              <Show when={s.venue || s.location}>
                <p class="text-muted-foreground mt-3 text-xs">
                  {[s.venue, s.location].filter(Boolean).join(", ")}
                </p>
              </Show>
            </Card>

            <div role="tablist" class="border-border/50 flex gap-2 border-b">
              <button
                role="tab"
                aria-selected={tab() === "upcoming" ? "true" : "false"}
                onClick={() => setScope("upcoming")}
                class={`-mb-px border-b-2 px-3 py-2 text-sm transition ${
                  tab() === "upcoming"
                    ? "border-primary text-foreground font-medium"
                    : "text-muted-foreground border-transparent"
                }`}
              >
                Upcoming
              </button>
              <button
                role="tab"
                aria-selected={tab() === "past" ? "true" : "false"}
                onClick={() => setScope("past")}
                class={`-mb-px border-b-2 px-3 py-2 text-sm transition ${
                  tab() === "past"
                    ? "border-primary text-foreground font-medium"
                    : "text-muted-foreground border-transparent"
                }`}
              >
                Past
              </button>
            </div>

            <Show when={nights() === "loading"}>
              <p class="text-muted-foreground py-8 text-center text-sm">Loading…</p>
            </Show>
            <Show when={nights() === "failed"}>
              <p class="text-destructive py-8 text-center text-sm">
                Couldn't load {tab()} instances.
              </p>
            </Show>
            <Show when={nights() === "empty"}>
              <p class="text-muted-foreground py-8 text-center text-sm">No {tab()} instances.</p>
            </Show>
            <Show when={nights() === "shown"}>
              <div class="flex flex-col gap-2">
                <For each={rows() ?? []}>{(i) => <InstanceRow instance={i} />}</For>
              </div>
            </Show>
          </article>
        )}
      </Show>
    </main>
  );
}

export default SeriesDetailPage;
