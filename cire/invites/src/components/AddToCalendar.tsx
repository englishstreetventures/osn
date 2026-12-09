import { createMemo, createSignal, onCleanup } from "solid-js";

import { googleCalendarUrl, icsObjectUrl } from "./calendar";
import { LinkMenu } from "./LinkMenu";
import type { EventSummary } from "./types";

interface AddToCalendarProps {
  event: EventSummary;
  siteUrl: string;
}

function sanitiseFilename(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9-_]/g, "_");
  return cleaned.length > 0 ? cleaned : "event";
}

function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * "Add to calendar" on the date row of the details panel's key facts, and its
 * menu of two calendars: Google Calendar, and an `.ics` file for Apple and
 * Outlook. The menu, its keys and where it paints are {@link LinkMenu}'s.
 */
export function AddToCalendar(props: AddToCalendarProps) {
  const googleHref = createMemo(() => {
    const url = googleCalendarUrl(props.event, props.siteUrl);
    return isHttpUrl(url) ? url : "#";
  });

  const [icsHref, setIcsHref] = createSignal<string | null>(null);
  const allocated = new Set<string>();

  function ensureIcsHref(): string {
    const existing = icsHref();
    if (existing) return existing;
    const url = icsObjectUrl(props.event, props.siteUrl);
    allocated.add(url);
    setIcsHref(url);
    return url;
  }

  onCleanup(() => {
    for (const url of allocated) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }
    allocated.clear();
  });

  const filename = () => `${sanitiseFilename(props.event.name)}.ics`;

  return (
    <LinkMenu
      label="Add to calendar"
      menuLabel="Add to calendar options"
      onOpen={ensureIcsHref}
      items={[
        { label: "Google Calendar", href: googleHref() },
        { label: "Apple / Outlook (.ics)", href: icsHref() ?? "#", download: filename() },
      ]}
    />
  );
}
