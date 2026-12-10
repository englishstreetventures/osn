import { useAuth } from "@shared/rp-auth/solid";
import { Show } from "solid-js";

import { CalendarTimeline } from "../calendar/CalendarTimeline";
import { fetchMyCalendar } from "../lib/calendar";
import { createRead } from "../lib/read";

import "../calendar/calendar.css";

function CalendarPage() {
  const { session } = useAuth();
  const signedIn = () => session() != null;

  const calendar = createRead(
    () => (signedIn() ? session()!.osnProfileId : null),
    () => fetchMyCalendar(),
  );

  const view = () => {
    if (calendar.state() === "errored") return "failed";
    if (calendar() === undefined) return calendar.loading() ? "loading" : "none";
    return "shown";
  };

  function handleChanged() {
    void calendar.reread();
  }

  return (
    <div class="mx-auto max-w-2xl px-6 pt-8 pb-24">
      <div
        class="text-muted-foreground mb-2 text-xs tracking-wider uppercase"
        style={{ "font-family": "var(--font-mono)" }}
      >
        Your calendar
      </div>
      <h1
        class="m-0 mb-6 font-normal"
        style={{
          "font-family": "var(--font-serif)",
          "font-size": "clamp(28px, 4vw, 42px)",
          "letter-spacing": "-0.025em",
        }}
      >
        What's coming up
      </h1>

      <Show
        when={signedIn()}
        fallback={
          <p class="text-muted-foreground py-16 text-center">
            Sign in to see the events you're going to.
          </p>
        }
      >
        <Show when={view() === "loading"}>
          <p class="text-muted-foreground py-16 text-center">Loading your calendar…</p>
        </Show>

        <Show when={view() === "failed"}>
          <p class="text-destructive py-16 text-center">Couldn't load your calendar.</p>
        </Show>

        <Show when={view() === "shown"}>
          <div aria-busy={calendar.loading() ? "true" : "false"}>
            <Show
              when={(calendar()?.length ?? 0) > 0}
              fallback={
                <div class="text-muted-foreground py-16 text-center">
                  <div class="text-ui-xl mb-1.5" style={{ "font-family": "var(--font-serif)" }}>
                    Nothing on your calendar yet.
                  </div>
                  <div>RSVP to an event and it'll show up here.</div>
                </div>
              }
            >
              <CalendarTimeline entries={calendar()!} onChanged={handleChanged} />
            </Show>
          </div>
        </Show>
      </Show>
    </div>
  );
}

export default CalendarPage;
