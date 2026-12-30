import type { EventRow } from "../../src/lib/events-store";
import type { DesiredStateWire } from "../../src/lib/guest-event-draft";

export const WEDDING = "wed_a";

/** One stored event, as `GET …/events` gives it. */
export function eventRow(given: Partial<EventRow> & { id: string }): EventRow {
  const name = given.name ?? "Ceremony";
  return {
    name,
    slug: name.toLowerCase().replaceAll(" ", "-"),
    sortOrder: 0,
    startAt: "2026-11-14T15:00:00+11:00",
    endAt: "2026-11-14T17:00:00+11:00",
    timezone: "Australia/Sydney",
    venueName: null,
    address: null,
    description: "",
    runOfShow: [],
    gettingThere: null,
    childrenPolicy: null,
    plusOnePolicy: null,
    guestPolicyNote: null,
    dressCodeDescription: null,
    dressCodePalette: null,
    pinterestUrl: null,
    mapsUrl: null,
    imageUrl: null,
    imageCrop: null,
    ...given,
  };
}

export const CEREMONY = eventRow({ id: "evt_1", name: "Ceremony", address: "St Mary's" });
export const RECEPTION = eventRow({
  id: "evt_2",
  name: "Reception",
  sortOrder: 1,
  startAt: "2026-11-14T18:00:00+11:00",
  endAt: "",
  address: "The Grounds",
});

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** What a preview of nothing says. */
export const EMPTY_PLAN = {
  eventCreates: [] as unknown[],
  eventUpdates: [] as unknown[],
  eventRemoves: [] as unknown[],
  familyCreates: [],
  familyUpdates: [],
  familyRemoves: [],
  guestCreates: [],
  guestUpdates: [],
  guestRemoves: [],
  eventLinkCreates: [],
  eventLinkRemoves: [],
  warnings: [] as string[],
};

export interface PreviewBody {
  desiredState: DesiredStateWire;
  scope: string;
  removeManual: boolean;
  baseRevision: string;
}

export interface CropBody {
  crop: EventRow["imageCrop"];
  imageVersion?: string;
}

interface Call {
  method: string;
  path: string;
  body: unknown;
}

type Answer = Response | Promise<Response> | undefined;

/**
 * The events half of cire-api, as far as the Events page calls it: the head, the
 * rows, a preview, an apply and an event's photo. A test overrides one answer
 * with `on.<call>`; one that answers nothing leaves the call to the server.
 * `state.preview` puts fields over what the server works out for a preview, and
 * `coHost` lands another person's change, which moves the head. `coHostPhoto`
 * puts another photo on an event, which does not. The rows come
 * with no head of their own, as an older API sends them, until
 * `state.namesHead`.
 */
export function createEventServer(rows: EventRow[] = [CEREMONY, RECEPTION]) {
  const state = {
    events: rows.map((row) => ({ ...row })),
    revision: 1,
    preview: {} as Record<string, unknown>,
    namesHead: false,
  };
  const calls: Call[] = [];
  const on: {
    head?: () => Answer;
    events?: () => Answer;
    preview?: (body: PreviewBody) => Answer;
    apply?: (body: Record<string, unknown>) => Answer;
    photo?: (eventId: string, init: RequestInit) => Answer;
    crop?: (eventId: string, body: CropBody) => Answer;
  } = {};
  let pending: DesiredStateWire | null = null;
  let made = 0;

  const head = () => `rev_${state.revision}`;

  function listing(): Response {
    const answer = json(state.events);
    if (state.namesHead) answer.headers.set("Change-Revision", head());
    return answer;
  }

  function preview(body: PreviewBody): Response {
    if (body.baseRevision !== head()) {
      return json({ error: "State changed — reload the editor", reason: "stale_draft" }, 409);
    }
    pending = body.desiredState;
    const sent = new Set(pending.events.map((event) => event.id));
    const eventRemoves = state.events
      .filter(({ id }) => !sent.has(id))
      .map(({ id, name }) => ({ id, name }));
    const eventCreates = pending.events
      .filter((event) => event.id === undefined)
      .map((event, i) => ({ id: `preview_${i}`, event }));
    return json({
      changeId: `chg_${calls.length}`,
      baseRevision: head(),
      warnings: [],
      clears:
        eventRemoves.length > 0 && pending.events.length === 0
          ? { events: eventRemoves.length, households: 0 }
          : null,
      loses: eventRemoves.length > 0,
      eventsChanged: 1,
      invitationRemoves: 0,
      replyRemoves: 0,
      budgetLinesLost: 0,
      plan: { ...EMPTY_PLAN, eventCreates, eventRemoves },
      ...state.preview,
    });
  }

  function apply(): Response {
    const createdEventIds: string[] = [];
    state.events = (pending?.events ?? [])
      .map((event) => {
        const { location: _location, id, ...sent } = event;
        const stored = state.events.find((row) => row.id === id);
        if (stored) return Object.assign({}, stored, sent, { id: stored.id });
        made += 1;
        createdEventIds.push(`evt_made_${made}`);
        return eventRow({ ...sent, id: `evt_made_${made}` });
      })
      .toSorted((a, b) => (a.startAt < b.startAt ? -1 : a.startAt > b.startAt ? 1 : 0));
    state.revision += 1;
    return json({ summary: { changeId: "chg" }, revision: head(), createdEventIds });
  }

  function photo(eventId: string, init: RequestInit): Response {
    const imageUrl = init.method === "DELETE" ? null : `/api/photos/${eventId}?v=${calls.length}`;
    state.events = state.events.map((row) =>
      row.id === eventId ? { ...row, imageUrl, imageCrop: null } : row,
    );
    return json({ eventId, imageUrl });
  }

  function crop(eventId: string, { crop: drawn, imageVersion }: CropBody): Response {
    const row = state.events.find(({ id }) => id === eventId);
    if (!row) return json({ error: "Not found" }, 404);
    const { imageUrl, imageCrop } = row;
    const stored = imageUrl ? new URL(imageUrl, "https://api.test").searchParams.get("v") : null;
    if (stored === null || stored !== imageVersion) {
      const error = "The photo changed while it was being cropped, so nothing was saved.";
      return json({ error, reason: "image_changed", imageUrl, imageCrop }, 409);
    }
    coHostPhoto(eventId, { imageUrl, imageCrop: drawn });
    return json({ eventId, crop: drawn });
  }

  function coHostPhoto(eventId: string, theirs: Pick<EventRow, "imageUrl" | "imageCrop">): void {
    state.events = state.events.map((row) => (row.id === eventId ? { ...row, ...theirs } : row));
  }

  async function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const { pathname } = new URL(url, "https://api.test");
    const path = pathname.replace(/^\/api\/organiser\/weddings\/[^/]+/, "");
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ method: init.method ?? "GET", path, body });
    if (path === "/changes/head") return (await on.head?.()) ?? json({ revision: head() });
    if (path === "/events") return (await on.events?.()) ?? listing();
    if (path === "/changes/preview") {
      return (await on.preview?.(body as PreviewBody)) ?? preview(body as PreviewBody);
    }
    if (path === "/changes/apply") {
      return (await on.apply?.(body as Record<string, unknown>)) ?? apply();
    }
    const image = /^\/events\/([^/]+)\/image$/.exec(path);
    if (image) return (await on.photo?.(image[1]!, init)) ?? photo(image[1]!, init);
    const cropped = /^\/events\/([^/]+)\/image\/crop$/.exec(path);
    if (cropped) {
      const eventId = cropped[1]!;
      return (await on.crop?.(eventId, body as CropBody)) ?? crop(eventId, body as CropBody);
    }
    return json({});
  }

  const sentTo = (path: string) => calls.filter((call) => call.path === path);
  return {
    authFetch,
    state,
    head,
    calls,
    on,
    sentTo,
    previews: () => sentTo("/changes/preview").map(({ body }) => body as PreviewBody),
    applies: () => sentTo("/changes/apply").map(({ body }) => body as Record<string, unknown>),
    photos: () => calls.filter(({ path }) => path.endsWith("/image")),
    coHostPhoto,
    coHost(change: (events: EventRow[]) => EventRow[]) {
      state.events = change(state.events);
      state.revision += 1;
    },
  };
}

/** A promise a test settles by hand, to hold an answer back. */
export function heldBack<T = void>() {
  let release!: (value: T) => void;
  const wait = new Promise<T>((resolve) => (release = resolve));
  return { wait, release };
}
