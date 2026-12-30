import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});
vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});
vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});
const { downloadBlob } = vi.hoisted(() => ({ downloadBlob: vi.fn() }));
vi.mock("../../src/lib/download", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/download")>()),
  downloadBlob,
}));

import RunSheetView, { type RunSheetViewProps } from "../../src/components/RunSheetView";
import { __resetRunSheetCache } from "../../src/lib/run-sheet-store";
import { TasksChangedContext } from "../../src/lib/tasks-changed";
import { __resetTasksCache } from "../../src/lib/tasks-store";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastError,
  toastSuccess,
} from "../test-support/mocks";

const SYDNEY = "Australia/Sydney";
const READ_AT = "2099-06-20T00:05:00.000Z";
const PRINTED = isoToEpochMilliseconds("2099-06-20T04:00:00Z");

const task = (over: { id: string; [field: string]: unknown }) => ({
  kind: "task",
  title: `Title ${over.id}`,
  notes: null,
  status: "open",
  runAt: "2099-06-20T13:30:00+10:00",
  runTimezone: SYDNEY,
  eventId: null,
  runOffsetMinutes: null,
  anchored: false,
  eventRemoved: false,
  assigneeHostIds: [] as string[],
  ...over,
});
const event = (over: { id: string; [field: string]: unknown }) => ({
  kind: "event",
  name: `Event ${over.id}`,
  startAt: "2099-06-20T14:30:00+10:00",
  endAt: "",
  timezone: SYDNEY,
  venueName: null,
  address: null,
  runOfShow: [] as { time: string; label: string }[],
  ...over,
});

const DAY = {
  scope: "full",
  viewerHostId: "whost_me",
  readAt: READ_AT,
  items: [
    task({
      id: "programmes",
      title: "Hand out programmes",
      notes: "Ask @[whost_gus] and @[whost_me], not @[whost_gone]",
      eventId: "evt_arrival",
      runOffsetMinutes: -60,
      anchored: true,
      assigneeHostIds: ["whost_me", "whost_gus"],
    }),
    event({
      id: "evt_arrival",
      name: "Guest arrival",
      endAt: "2099-06-20T15:00:00+10:00",
      venueName: "The Hall",
      address: "1 Hall St",
      runOfShow: [
        { time: "00:15", label: "Last dance" },
        { time: "14:45", label: "Welcome drinks" },
      ],
    }),
    task({ id: "cake", title: "Set up the cake", eventRemoved: true }),
    task({ id: "cars", title: "Book the cars", status: "done" }),
    task({
      id: "kit",
      title: "Pack the kit",
      runAt: null,
      runTimezone: null,
      assigneeHostIds: ["whost_x", "whost_gus", "whost_y"],
    }),
    task({ id: "one", title: "Hold the ring", assigneeHostIds: ["whost_x"] }),
  ],
  people: [
    { hostId: "whost_me", displayName: "Me Myself", avatarUrl: "https://photos.test/me.png" },
    { hostId: "whost_gus", handle: "gus" },
    { hostId: "whost_x" },
    { hostId: "whost_y" },
  ],
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function view(props: Partial<RunSheetViewProps> = {}) {
  const [tasksChanged, setTasksChanged] = createSignal(0);
  const { unmount } = render(() => (
    <TasksChangedContext value={tasksChanged}>
      <RunSheetView
        weddingId="wed_1"
        weddingName="Sam & Alex"
        weddingSlug="sam-and-alex"
        tier="gold"
        callerRole="owner"
        canEdit
        onOpenChecklist={() => {}}
        {...props}
      />
    </TasksChangedContext>
  ));
  return { unmount, tasksChanged: () => setTasksChanged((n) => n + 1) };
}

const HELPER = { callerRole: "helper", canEdit: false, onOpenChecklist: undefined } as const;

async function shown(body: unknown = DAY, props: Partial<RunSheetViewProps> = {}) {
  authFetchMock.mockImplementation(async () => json(body));
  const mounted = view(props);
  await screen.findByRole("button", { name: "Print" });
  return mounted;
}

const sheet = () => document.querySelector<HTMLElement>("body > [data-print-sheet]");
const marked = () => document.documentElement.hasAttribute("data-print-sheet");
const beforePrint = () => fireEvent(window, new Event("beforeprint"));
const afterPrint = () => fireEvent(window, new Event("afterprint"));
const words = (el: Element | null) =>
  (el?.textContent ?? "").replaceAll(/\s+/g, " ").replaceAll("\u202f", " ").trim();
const row = (id: string) => sheet()!.querySelector(`[data-print-row="${id}"]`);

beforeEach(() => {
  __resetWeddingScope();
  __resetTasksCache();
  __resetRunSheetCache();
  vi.useFakeTimers({ toFake: ["Date", "Temporal"], now: PRINTED });
});

afterEach(() => {
  afterPrint();
  cleanup();
  resetOrganiserMocks();
  downloadBlob.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the printed run sheet: when it exists", () => {
  it("is on the page, and the page marked, from beforeprint to afterprint only, every time", async () => {
    await shown();
    expect(sheet()).toBeNull();
    expect(marked()).toBe(false);
    for (const _ of [1, 2]) {
      beforePrint();
      expect(sheet()).not.toBeNull();
      expect(marked()).toBe(true);
      afterPrint();
      expect(sheet()).toBeNull();
      expect(marked()).toBe(false);
    }
  });

  it("leaves the page to print as it looks while there is no run sheet to print", async () => {
    let release!: (res: Response) => void;
    authFetchMock.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    view();
    beforePrint();
    expect([sheet(), marked()]).toEqual([null, false]);
    afterPrint();
    release(json({ error: "x" }, 500));
    await screen.findByText("Couldn't load the run sheet.");
    beforePrint();
    expect([sheet(), marked()]).toEqual([null, false]);
  });

  it("is there the moment beforeprint returns, when the browser takes the page, and gone as afterprint does", async () => {
    await shown();
    window.dispatchEvent(new Event("beforeprint"));
    const during = sheet() !== null;
    window.dispatchEvent(new Event("afterprint"));
    expect([during, sheet()]).toEqual([true, null]);
  });

  it("prints no sheet for an empty day or below Gold, and offers neither button", async () => {
    authFetchMock.mockImplementation(async () => json({ ...DAY, items: [], people: [] }));
    const empty = view();
    await screen.findByText("Nothing is timed for the day yet.");
    beforePrint();
    expect([sheet(), marked()]).toEqual([null, false]);
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Download run sheet CSV" })).toBeNull();
    afterPrint();
    empty.unmount();
    view({ tier: "ivory" });
    beforePrint();
    expect([sheet(), marked()]).toEqual([null, false]);
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
  });

  it("prints no sheet once the wedding is below Gold, with a full day already read", async () => {
    const { unmount } = await shown();
    unmount();
    view({ tier: "ivory" });
    await screen.findByText("The run sheet isn't available for this wedding.");
    beforePrint();
    expect([sheet(), marked()]).toEqual([null, false]);
  });

  it("goes with the view when it closes mid-print, and never comes back", async () => {
    const { unmount } = await shown();
    beforePrint();
    unmount();
    expect([sheet(), marked()]).toEqual([null, false]);
    beforePrint();
    expect([sheet(), marked()]).toEqual([null, false]);
  });
});

describe("the printed run sheet: what it says", () => {
  it("names the wedding, says when it was read and when it was printed, and that it goes out of date", async () => {
    await shown();
    beforePrint();
    expect(words(sheet()!.querySelector("h1"))).toBe("Sam & Alex");
    const said = words(sheet());
    expect(said).toContain("Run sheet");
    expect(said).toMatch(/As it stood at 10:05 am AEST on Sat 20 Jun 2099\./);
    expect(said).toMatch(/Printed at 2:00 pm AEST on Sat 20 Jun 2099\./);
    expect(said).toContain("This is a snapshot: later changes are not on it.");
    expect(said).not.toContain("not the whole day");
  });

  it("puts both times on the day's one clock, and on the reader's own when the day has two or one nobody can read", async () => {
    const said = async (items: unknown[]) => {
      const { unmount } = await shown({ ...DAY, items });
      beforePrint();
      const text = words(sheet());
      afterPrint();
      unmount();
      __resetRunSheetCache();
      return text;
    };
    const at = (id: string, runTimezone: string) =>
      task({ id, runAt: "2099-06-20T12:00:00+05:30", runTimezone });
    expect(await said([at("a", "Asia/Kolkata")])).toMatch(/As it stood at 5:35 am \S+ on Sat 20/);
    expect(await said([at("a", "Asia/Kolkata"), at("b", "Europe/London")])).toMatch(
      /As it stood at 10:05 am AEST/,
    );
    expect(await said([at("a", "Mars/Base")])).toMatch(/As it stood at 10:05 am AEST/);
  });

  it.each([undefined, "not a time"])(
    "says only when it was printed when the API gives no read time (%s)",
    async (readAt) => {
      await shown({ ...DAY, readAt });
      beforePrint();
      expect(words(sheet())).not.toContain("As it stood");
      expect(words(sheet())).toMatch(/Printed at 2:00 pm AEST/);
    },
  );

  it("prints the run sheet as it now is after a change, with the new read's time", async () => {
    const { tasksChanged } = await shown();
    authFetchMock.mockImplementation(async () =>
      json({
        ...DAY,
        readAt: "2099-06-20T01:20:00.000Z",
        items: [task({ id: "new", title: "Cut the cake" })],
      }),
    );
    tasksChanged();
    await screen.findByText("Cut the cake");
    beforePrint();
    expect(words(sheet())).toContain("Cut the cake");
    expect(words(sheet())).not.toContain("Hand out programmes");
    expect(words(sheet())).toMatch(/As it stood at 11:20 am AEST/);
  });

  it("puts each day in a table under its heading, untimed tasks last, with what the screen shows", async () => {
    await shown();
    beforePrint();
    const headings = [...sheet()!.querySelectorAll("h2")].map(words);
    expect(headings).toHaveLength(2);
    expect(headings[0]).toMatch(/Saturday,? 20 June/);
    expect(headings[1]).toBe("Any time on the day");
    const tables = [...sheet()!.querySelectorAll("table")];
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      expect([...table.querySelectorAll("thead th")].map(words)).toEqual(["Time", "What", "Who"]);
    }
    expect(words(row("evt_arrival"))).toMatch(/2:30 pm.*3:00 pm/);
    expect(words(row("evt_arrival"))).toContain("Guest arrival");
    expect(words(row("evt_arrival"))).toContain("The Hall · 1 Hall St");
    expect(words(row("evt_arrival"))).toMatch(
      /2:45 ?pm Welcome drinks.*12:15 ?am Last dance \(after midnight\)/,
    );
    expect(words(row("programmes"))).toMatch(/1:30 pm/);
    expect(words(row("programmes"))).toContain("1 hr before Guest arrival");
    expect(tables[1]!.contains(row("kit"))).toBe(true);
  });

  it("names who holds each task and who the notes mention, never as you, a token or a photo", async () => {
    await shown();
    beforePrint();
    expect(words(row("programmes"))).toContain("Me Myself, @gus");
    expect(words(row("programmes"))).toContain("Ask @gus and Me Myself, not a co-host");
    expect(words(row("kit"))).toContain("@gus, 2 co-hosts");
    expect(words(row("one"))).toContain("a co-host");
    expect(words(sheet())).not.toMatch(/\byou\b/i);
    expect(words(sheet())).not.toContain("@[");
    expect(sheet()!.querySelector("img")).toBeNull();
  });

  it("says Done, Event removed and Nobody yet in words, and nothing about what is coming up", async () => {
    vi.setSystemTime(isoToEpochMilliseconds("2099-06-20T03:20:00Z"));
    await shown();
    expect(screen.getAllByText("Coming up").length).toBeGreaterThan(0);
    beforePrint();
    expect(words(row("cars"))).toContain("Done");
    expect(words(row("cars"))).not.toContain("Nobody yet");
    expect(words(row("cake"))).toContain("Event removed");
    expect(words(row("cake"))).toContain("Nobody yet");
    expect(words(row("programmes"))).not.toMatch(/Done|Nobody yet/);
    expect(words(sheet())).not.toContain("Coming up");
  });

  it("names the zone beside each time when a day has more than one", async () => {
    await shown({
      ...DAY,
      items: [
        task({ id: "a" }),
        task({ id: "b", runAt: "2099-06-20T12:00:00+05:30", runTimezone: "Asia/Kolkata" }),
      ],
    });
    beforePrint();
    expect(words(row("a"))).toContain("AEST");
    expect(words(row("b"))).toMatch(/12:00 pm (GMT\+5:30|IST)/);
  });

  it("tells whoever holds an own-scope page whose tasks it is, and that it is not the whole day", async () => {
    await shown({ ...DAY, scope: "own" }, HELPER);
    beforePrint();
    expect(words(sheet())).toContain(
      "Only the tasks given to Me Myself and their events, not the whole day.",
    );
  });

  it("says so for a reader with no name too", async () => {
    await shown({ ...DAY, scope: "own", people: [{ hostId: "whost_me" }] }, HELPER);
    beforePrint();
    expect(words(sheet())).toContain("Only the tasks given to one co-host and their events");
  });
});

describe("the printed run sheet: each page's foot", () => {
  const foot = () => document.documentElement.style.getPropertyValue("--run-sheet-foot");

  it("names the wedding and when the sheet was read, while the page prints only", async () => {
    await shown();
    expect(foot()).toBe("");
    beforePrint();
    expect(foot()).toBe('"Sam & Alex · Run sheet as it stood at 10:05 am AEST on Sat 20 Jun 2099"');
    afterPrint();
    expect(foot()).toBe("");
  });

  it("says an own-scope page is not the whole day, and when it was printed if no read time is known", async () => {
    await shown({ ...DAY, scope: "own", readAt: undefined }, HELPER);
    beforePrint();
    expect(foot()).toBe(
      '"Sam & Alex · Run sheet printed at 2:00 pm AEST on Sat 20 Jun 2099 · not the whole day"',
    );
  });

  it("keeps a wedding's name one string, whatever is typed in it", async () => {
    await shown(DAY, { weddingName: 'Sam "S"\n  \\ Alex; } body { display: none' });
    beforePrint();
    expect(foot()).toBe(
      String.raw`"Sam \"S\" \\ Alex; } body { display: none · Run sheet as it stood at 10:05 am AEST on Sat 20 Jun 2099"`,
    );
  });
});

describe("the printed run sheet: cell by cell", () => {
  const cells = (id: string) => [...row(id)!.querySelectorAll("td")].map(words);

  it("prints nothing a row does not have", async () => {
    await shown({
      ...DAY,
      items: [
        event({ id: "bare", name: "Toast" }),
        task({ id: "both", title: "Fold it", status: "done", eventRemoved: true }),
        task({ id: "held", title: "Carry it", assigneeHostIds: ["whost_me", "whost_gus"] }),
        task({ id: "any", title: "Pack it", runAt: null, runTimezone: null }),
      ],
    });
    beforePrint();
    expect(cells("bare")).toEqual(["2:30 pm", "Toast"]);
    expect(row("bare")!.querySelector("ol")).toBeNull();
    expect(cells("both")).toEqual(["1:30 pm", "Fold itDone · Event removed", ""]);
    expect(cells("held")).toEqual(["1:30 pm", "Carry it", "Me Myself, @gus"]);
    expect(cells("any")).toEqual(["", "Pack it", "Nobody yet"]);
  });

  it("says once which clock a day is on, and nothing over the untimed tasks", async () => {
    await shown();
    beforePrint();
    const [day, any] = [...sheet()!.querySelectorAll("section")];
    expect(words(day!).match(/AEST/g)).toEqual(["AEST"]);
    expect(words(day!)).toContain("Times in AEST");
    expect(words(any!)).not.toMatch(/Times in|own clock/);
  });

  it("names an event and a task still to do on their marks, for a reader who hears the file", async () => {
    await shown();
    beforePrint();
    const mark = (id: string) => row(id)!.querySelector("svg")!;
    expect(mark("evt_arrival").getAttribute("role")).toBe("img");
    expect(mark("evt_arrival").getAttribute("aria-label")).toBe("Event");
    expect(mark("programmes").getAttribute("role")).toBe("img");
    expect(mark("programmes").getAttribute("aria-label")).toBe("To do");
    expect(mark("cars").getAttribute("aria-hidden")).toBe("true");
  });

  it("puts the day and its clock in the table's head, which is what a later page repeats", async () => {
    await shown();
    beforePrint();
    const heads = [...sheet()!.querySelectorAll("thead")].map(words);
    expect(heads[0]).toMatch(/^Saturday 20 June.*Times in AEST.*TimeWhatWho$/);
    expect(heads[1]).toBe("Any time on the dayTimeWhatWho");
  });

  it("says each time is on its own clock when a day has more than one", async () => {
    await shown({
      ...DAY,
      items: [
        task({ id: "a" }),
        task({ id: "b", runAt: "2099-06-20T12:00:00+05:30", runTimezone: "Asia/Kolkata" }),
      ],
    });
    beforePrint();
    expect(words(sheet())).toContain("Each time on its own clock");
    expect(words(sheet())).not.toContain("Times in");
  });

  it("ticks the box of a done task, and leaves an open one empty for the pen", async () => {
    await shown();
    beforePrint();
    const marks = (id: string) =>
      [...row(id)!.querySelectorAll("svg > *")].map((mark) => mark.tagName.toLowerCase());
    expect(marks("cars")).toEqual(["rect", "path"]);
    expect(marks("cake")).toEqual(["rect"]);
  });

  it("names the day an event ends on when it is not the day it starts", async () => {
    await shown({ ...DAY, items: [event({ id: "late", endAt: "2099-06-21T00:30:00+10:00" })] });
    beforePrint();
    expect(cells("late")[0]).toBe("2:30 pm to 12:30 am Sun");
  });

  it("names the new day when the end moves under a row already drawn", async () => {
    const warned = vi.spyOn(console, "warn");
    onTestFinished(() => warned.mockRestore());
    const ending = (endAt: string) => ({ ...DAY, items: [event({ id: "late", endAt })] });
    const { tasksChanged } = await shown(ending("2099-06-21T00:30:00+10:00"));
    beforePrint();
    expect(cells("late")[0]).toBe("2:30 pm to 12:30 am Sun");
    authFetchMock.mockImplementation(async () => json(ending("2099-06-22T00:30:00+10:00")));
    tasksChanged();
    await waitFor(() => expect(cells("late")[0]).toBe("2:30 pm to 12:30 am Mon"));
    const untracked = warned.mock.calls.filter(([text]) =>
      String(text).includes("[STRICT_READ_UNTRACKED]"),
    );
    expect(untracked).toEqual([]);
  });

  it("counts the clocks of timed rows alone, an event's among them", async () => {
    await shown({
      ...DAY,
      items: [
        event({ id: "a", startAt: "2099-06-20T12:00:00+05:30", timezone: "Asia/Kolkata" }),
        task({ id: "b", runAt: null, runTimezone: null }),
      ],
    });
    beforePrint();
    expect(words(sheet())).toMatch(/As it stood at 5:35 am \S+ on Sat 20 Jun 2099/);
  });
});

describe("the run sheet's buttons", () => {
  it.each(["owner", "editor", "viewer", "helper"] as const)(
    "offers %s both, and Print opens the browser's own dialog",
    async (callerRole) => {
      const print = vi.fn();
      vi.stubGlobal("print", print);
      await shown(DAY, callerRole === "owner" ? {} : { ...HELPER, callerRole });
      fireEvent.click(screen.getByRole("button", { name: "Print" }));
      expect(print).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: "Download run sheet CSV" })).toBeTruthy();
    },
  );

  it("saves the file the API builds for this reader, under the wedding's name", async () => {
    await shown(DAY, HELPER);
    authFetchMock.mockImplementation(async () => new Response("Starts\r\n"));
    fireEvent.click(screen.getByRole("button", { name: "Download run sheet CSV" }));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
    expect(String(authFetchMock.mock.calls.at(-1)![0])).toMatch(
      /\/weddings\/wed_1\/run-sheet\.csv$/,
    );
    expect(downloadBlob.mock.calls[0]![0]).toBe("cire-run-sheet-sam-and-alex.csv");
    expect(toastSuccess.mock.calls).toEqual([["Run sheet export downloaded"]]);
  });

  it("sends a reader whose session ended to sign in, and saves nothing", async () => {
    await shown(DAY, HELPER);
    authFetchMock.mockImplementation(async () => json({ error: "unauthorised" }, 401));
    fireEvent.click(screen.getByRole("button", { name: "Download run sheet CSV" }));
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("says so when the download fails, and saves nothing", async () => {
    await shown(DAY, HELPER);
    authFetchMock.mockImplementation(async () => json({ error: "Internal error" }, 500));
    fireEvent.click(screen.getByRole("button", { name: "Download run sheet CSV" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls).toEqual([["Run sheet export failed. Try again."]]);
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it("keeps the buttons off the printed page", async () => {
    await shown();
    beforePrint();
    expect(within(sheet()!).queryAllByRole("button")).toEqual([]);
  });
});
