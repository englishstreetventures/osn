import { fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { type Accessor, createSignal } from "solid-js";

import EventsView from "../../src/components/EventsView";
import { basisFor } from "../../src/lib/change-basis";
import { __resetEventsCache, eventsAccessor } from "../../src/lib/events-store";
import { type createEventServer, WEDDING } from "./event-server";
import { authFetchMock, resetOrganiserMocks } from "./mocks";
import { PanelShell } from "./panel-shell";

type EventsViewProps = Parameters<typeof EventsView>[0];

/** A panel with room for the side column, and one without. */
export const ROOMY = 1024;
export const NARROW = 640;

/** Forgets what a case read and what it told the mocks. Call after `cleanup`. */
export function resetEventPage(): void {
  resetOrganiserMocks();
  __resetEventsCache();
}

/** The Events page in a panel `width` pixels wide, asking `server`. */
export function drawEvents(
  server: ReturnType<typeof createEventServer>,
  props: Partial<EventsViewProps> & { width?: Accessor<number> } = {},
) {
  authFetchMock.mockImplementation((url: string, init?: RequestInit) =>
    server.authFetch(String(url), init),
  );
  const [roomy] = createSignal(ROOMY);
  const { width = roomy, ...page } = props;
  return render(() => (
    <PanelShell width={width}>
      <EventsView weddingId={WEDDING} weddingSlug="the-day" canEdit canManage {...page} />
    </PanelShell>
  ));
}

/** The Events page with its events on it, and what reads them done. */
export async function openEvents(
  server: ReturnType<typeof createEventServer>,
  props?: Parameters<typeof drawEvents>[1],
) {
  const view = drawEvents(server, props);
  await waitFor(expectEvents);
  if (props?.canEdit !== false) await eventsRead(server);
  return view;
}

/** Settles once the page has read the events at the change head `server` is on. */
export const eventsRead = (server: ReturnType<typeof createEventServer>) =>
  waitFor(() => {
    const rows = eventsAccessor(WEDDING)();
    if (basisFor(WEDDING, { events: { rows, fresh: true } }) !== server.head()) {
      throw new Error("the events are not read yet");
    }
  });

function expectEvents() {
  if (listed().length === 0 && screen.queryByText("No events yet") === null) {
    throw new Error("the events are not on the page yet");
  }
}

/** The press that opens an event, which is its name on the card. */
export const cardButton = (name: string) => screen.getByRole("button", { name });

export const cardOf = (name: string): HTMLElement => cardButton(name).closest("li")!;

/** Opens an event's form, and answers it once its fields are there. */
export async function openForm(name: string): Promise<HTMLElement> {
  fireEvent.click(cardButton(name), { detail: 1 });
  return eventForm();
}

export async function openNewForm(): Promise<HTMLElement> {
  fireEvent.click(screen.getAllByRole("button", { name: "Add event" })[0]!, { detail: 1 });
  return eventForm();
}

export async function eventForm(): Promise<HTMLElement> {
  const name = await waitFor(() => screen.getByLabelText("Name"));
  return name.closest("form")!;
}

export function type(label: string | RegExp, value: string): void {
  fireEvent.input(screen.getByLabelText(label), { target: { value } });
}

export const pressSave = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
export const pressDelete = () => fireEvent.click(screen.getByRole("button", { name: "Delete" }));

/** Picks a day from the open form's calendar. `day` is as its cell names it. */
export async function pickDay(button: RegExp, day: RegExp): Promise<void> {
  fireEvent.click(screen.getByLabelText(button));
  const grid = await waitFor(() => screen.getAllByRole("grid")[0]!);
  fireEvent.click(within(grid).getByRole("gridcell", { name: day }));
}

export function choosePhoto(name = "tent.png"): File {
  const file = new File([new Uint8Array([0x89, 0x50])], name, { type: "image/png" });
  fireEvent.change(screen.getByLabelText("Event photo"), { target: { files: [file] } });
  return file;
}

export const formGone = () =>
  waitFor(() => {
    if (screen.queryByLabelText("Name") !== null) throw new Error("the form is still open");
  });

/** The names of the events, in the order the page lists them. */
export const listed = () =>
  [...document.querySelectorAll<HTMLElement>("li [data-pick]")].map((el) => el.textContent);

const [browserWidth, setBrowserWidth] = createSignal(ROOMY);

const twoFrames = () =>
  new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

/** In a browser: gives the window and the page's panel a width, and waits for
 *  the panel's own measure of it to arrive. */
export async function resizeEvents(width: number, height: number): Promise<void> {
  const { page } = await import("vitest/browser");
  setBrowserWidth(width);
  await page.viewport(width, height);
  await twoFrames();
  await twoFrames();
}

/** In a browser: the Events page in a window `width` pixels wide, its panel
 *  measured as the portal measures it. */
export async function openEventsAt(
  server: ReturnType<typeof createEventServer>,
  width: number,
  height: number,
  props: Partial<EventsViewProps> = {},
) {
  authFetchMock.mockImplementation((url: string, init?: RequestInit) =>
    server.authFetch(String(url), init),
  );
  await resizeEvents(width, height);
  const view = render(() => (
    <div class="bg-bg" style={{ width: `${browserWidth()}px` }}>
      <PanelShell>
        <EventsView weddingId={WEDDING} weddingSlug="the-day" canEdit canManage {...props} />
      </PanelShell>
    </div>
  ));
  await waitFor(expectEvents);
  await twoFrames();
  return view;
}
