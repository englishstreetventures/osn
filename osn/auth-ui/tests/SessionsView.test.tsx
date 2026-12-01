// @vitest-environment happy-dom
import type { SessionsClient, SessionSummary } from "@osn/client";
import { render, cleanup, screen, fireEvent, waitFor, within } from "@solidjs/testing-library";
import { createSignal, Suspense } from "solid-js";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { SessionsView } from "../src/SessionsView";
import type { SettingsRead, WriteEnd } from "../src/settings-read";
import { dialogDescription } from "./helpers/dialog";
import { SERVER, WAIT, alertsText, apiError } from "./helpers/errors";
import { withoutAnimations } from "./helpers/motion";

// A closed sheet unmounts at once, as under reduced motion (`helpers/motion.ts`).
withoutAnimations();

/**
 * Settings → Security's session list. One case per way it can fail, as the
 * branch's plan lists them: the current device's row and its place, the
 * confirm sheet in place of the browser's dialog, the sheet's busy and failed
 * ends, a row's sign-out and what it tells the read, a press while the list is
 * read again, and the loading and failed reads.
 */

interface ClientStub {
  list: ReturnType<typeof vi.fn>;
  revoke: ReturnType<typeof vi.fn>;
  revokeAllOther: ReturnType<typeof vi.fn>;
}

function makeStub(): ClientStub {
  return {
    list: vi.fn(),
    revoke: vi.fn(),
    revokeAllOther: vi.fn(),
  };
}

const asClient = (s: ClientStub): SessionsClient => s as unknown as SessionsClient;

const row = (id: string, uaLabel: string | null, isCurrent: boolean): SessionSummary => ({
  id,
  uaLabel,
  signedInAt: 1_700_000_000,
  lastUsedAt: 1_700_000_100,
  expiresAt: 1_702_592_000,
  isCurrent,
});

// The server orders by last use, so this device is not always first.
const sessions = [
  row("deadbeef87654321", "Safari on iOS", false),
  row("cafebabe12345678", "Firefox on macOS", true),
];

const THIS_DEVICE = "This device";
const SHEET = "Sign out every other device?";
const otherRowsSignOut = () =>
  screen.queryAllByRole("button", { name: /^Sign out (?!everywhere)/ });
const everywhereElse = () =>
  screen.getByRole("button", { name: "Sign out everywhere else" }) as HTMLButtonElement;

let stub: ClientStub;
let confirmSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  stub = makeStub();
  // The browser's own dialog is never the question: a call fails the test.
  confirmSpy = vi.fn(() => {
    throw new Error("window.confirm was called");
  });
  window.confirm = confirmSpy as unknown as typeof window.confirm;
});

afterEach(() => cleanup());

/** The list, landed, through the view's own read. */
async function landed(list: SessionSummary[] = sessions) {
  stub.list.mockResolvedValueOnce({ sessions: list });
  render(() => <SessionsView client={asClient(stub)} />);
  await screen.findByText("Firefox on macOS");
}

/**
 * A read the test drives, as a host's cache hands one in: `write` records each
 * end it is told, `setRows` stands for a read landing, and `readOut` for one
 * still out.
 */
function hostRead(rows: SessionSummary[]) {
  const [value, setValue] = createSignal<SessionSummary[] | undefined>(rows);
  const ends: { steppedUp: boolean | undefined; end?: WriteEnd<SessionSummary[]> }[] = [];
  let out: Promise<void> | null = null;
  const read: SettingsRead<SessionSummary[]> = {
    value,
    state: () => "ready",
    failure: () => null,
    async settled() {
      await out;
      return value();
    },
    retry: () => {},
    write(options) {
      const entry: (typeof ends)[number] = { steppedUp: options?.steppedUp };
      ends.push(entry);
      return (end) => {
        entry.end = end;
      };
    },
  };
  return {
    read,
    ends,
    setRows: (next: SessionSummary[]) => setValue(() => next),
    /** A read that never lands, behind the rows on screen. */
    readOut() {
      out = new Promise(() => {});
    },
  };
}

describe("the current device's row", () => {
  it("carries the This device tag and no Sign out; every other row has one named by its device", async () => {
    await landed();

    const current = screen.getByText("Firefox on macOS").closest("li")!;
    expect(within(current).getByText(THIS_DEVICE)).toBeTruthy();
    expect(within(current).queryByRole("button")).toBeNull();

    const other = screen.getByText("Safari on iOS").closest("li")!;
    expect(within(other).queryByText(THIS_DEVICE)).toBeNull();
    expect(within(other).getByRole("button", { name: "Sign out Safari on iOS" })).toBeTruthy();
    expect(otherRowsSignOut()).toHaveLength(1);
  });

  it("comes first, whatever order the server lists it in", async () => {
    await landed();
    const items = screen.getAllByRole("listitem");
    expect(items[0]!.textContent).toContain("Firefox on macOS");
    expect(items[1]!.textContent).toContain("Safari on iOS");
  });
});

describe("signing out every other device", () => {
  it("asks in a sheet, never the browser's dialog, opening on Cancel described by the warning", async () => {
    await landed();
    fireEvent.click(everywhereElse());

    const sheet = await screen.findByRole("dialog", { name: SHEET });
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(stub.revokeAllOther).not.toHaveBeenCalled();
    const cancel = within(sheet).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(cancel.getAttribute("aria-describedby")).toBeTruthy();
    expect(await dialogDescription(SHEET)).toMatch(/This device stays signed in/);
  });

  it("does nothing when the sheet is cancelled, and gives focus back to its opener", async () => {
    await landed();
    everywhereElse().focus();
    fireEvent.click(everywhereElse());
    const sheet = await screen.findByRole("dialog", { name: SHEET });
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(stub.revokeAllOther).not.toHaveBeenCalled();
    expect(screen.getByText("Safari on iOS")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(everywhereElse()));
  });

  it("is busy while it runs, with Cancel held, then closes and leaves only this device", async () => {
    let finish!: () => void;
    stub.revokeAllOther.mockReturnValue(
      new Promise((resolve) => (finish = () => resolve({ success: true }))),
    );
    await landed();
    stub.list.mockReturnValue(new Promise(() => {}));
    fireEvent.click(everywhereElse());
    const sheet = await screen.findByRole("dialog", { name: SHEET });
    fireEvent.click(within(sheet).getByRole("button", { name: "Sign out everywhere else" }));

    const busy = within(sheet).getByRole("button", { name: "Signing out…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(
      (within(sheet).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(busy);
    expect(stub.revokeAllOther).toHaveBeenCalledTimes(1);
    // Escape does not leave it while the call runs either.
    fireEvent.keyDown(sheet, { key: "Escape" });
    await Promise.resolve();
    expect(screen.getByRole("dialog", { name: SHEET })).toBeTruthy();

    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The outcome is written at once; the read again behind it never lands here.
    expect(screen.queryByText("Safari on iOS")).toBeNull();
    expect(screen.getByText("Firefox on macOS")).toBeTruthy();
    expect(screen.getByText(THIS_DEVICE)).toBeTruthy();
  });

  it("tells the read the outcome, with no step-up, so only this device is kept", async () => {
    stub.revokeAllOther.mockResolvedValue({ success: true });
    const host = hostRead(sessions);
    render(() => <SessionsView client={asClient(stub)} read={host.read} />);
    fireEvent.click(everywhereElse());
    const sheet = await screen.findByRole("dialog", { name: SHEET });
    fireEvent.click(within(sheet).getByRole("button", { name: "Sign out everywhere else" }));
    await waitFor(() => expect(host.ends[0]?.end).toBeDefined());

    expect(host.ends).toHaveLength(1);
    expect(host.ends[0]!.steppedUp).toBe(false);
    const end = host.ends[0]!.end as { outcome: (rows: SessionSummary[]) => SessionSummary[] };
    expect(end.outcome(sessions).map((s) => s.id)).toEqual(["cafebabe12345678"]);
  });

  // osn-api spares the cookie's device, or the token's with no cookie: a list
  // that marks no row as this device cannot say which row stays.
  it("tells the read it cannot know the rows when none is marked as this device", async () => {
    stub.revokeAllOther.mockResolvedValue({ success: true });
    const host = hostRead(sessions.map((s) => ({ ...s, isCurrent: false })));
    render(() => <SessionsView client={asClient(stub)} read={host.read} />);
    fireEvent.click(everywhereElse());
    const sheet = await screen.findByRole("dialog", { name: SHEET });
    fireEvent.click(within(sheet).getByRole("button", { name: "Sign out everywhere else" }));
    await waitFor(() => expect(host.ends[0]?.end).toBe("unknown"));
  });

  it.each([
    ["a refusal", apiError("PLANTED-revoke-all", 429, "rate_limited"), WAIT],
    ["a server failure", apiError("PLANTED-revoke-all", 503, "temporarily_unavailable"), SERVER],
  ])(
    "closes on %s and says why in the panel, never the error's text",
    async (_, error, sentence) => {
      stub.revokeAllOther.mockRejectedValue(error);
      await landed();
      stub.list.mockResolvedValue({ sessions });
      fireEvent.click(everywhereElse());
      const sheet = await screen.findByRole("dialog", { name: SHEET });
      fireEvent.click(within(sheet).getByRole("button", { name: "Sign out everywhere else" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(sentence);
      expect(alertsText()).not.toContain("PLANTED");
    },
  );
});

describe("signing out one other device", () => {
  it("takes its row off at once and tells the read, with no step-up", async () => {
    stub.revoke.mockResolvedValue({ revokedSelf: false });
    const host = hostRead(sessions);
    render(() => <SessionsView client={asClient(stub)} read={host.read} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out Safari on iOS" }));

    await waitFor(() => expect(stub.revoke).toHaveBeenCalledWith({ id: "deadbeef87654321" }));
    await waitFor(() => expect(host.ends[0]?.end).toBeDefined());
    expect(host.ends[0]!.steppedUp).toBe(false);
    const end = host.ends[0]!.end as { outcome: (rows: SessionSummary[]) => SessionSummary[] };
    expect(end.outcome(sessions).map((s) => s.id)).toEqual(["cafebabe12345678"]);
  });

  it("removes the row from its own read at once, and puts focus on the panel's heading", async () => {
    stub.revoke.mockResolvedValue({ revokedSelf: false });
    await landed();
    stub.list.mockReturnValue(new Promise(() => {}));
    const press = screen.getByRole("button", { name: "Sign out Safari on iOS" });
    press.focus();
    fireEvent.click(press);
    await waitFor(() => expect(screen.queryByText("Safari on iOS")).toBeNull());
    expect(screen.getByText("Firefox on macOS")).toBeTruthy();
    // The pressed button went with its row; focus never falls to the page.
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Active sessions" }));
  });

  // Session ids change with every renewal, and osn-api finds a device by one
  // it has moved on from: the handle pressed is the one to send, at once.
  it("signs out at once while the list is read again, busy as Signing out…", async () => {
    let answer!: (v: { revokedSelf: boolean }) => void;
    stub.revoke.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const host = hostRead(sessions);
    host.readOut();
    render(() => <SessionsView client={asClient(stub)} read={host.read} />);

    const press = await screen.findByRole("button", { name: "Sign out Safari on iOS" });
    fireEvent.click(press);
    expect(stub.revoke).toHaveBeenCalledWith({ id: "deadbeef87654321" });
    await waitFor(() => expect(press.getAttribute("aria-busy")).toBe("true"));
    expect(press.textContent).toBe("Signing out…");
    expect(everywhereElse().disabled).toBe(true);
    answer({ revokedSelf: false });
    await waitFor(() => expect(host.ends[0]?.end).toBeDefined());
  });

  it("tells the read it cannot know the rows when a read replaced them while the call ran", async () => {
    let answer!: (v: { revokedSelf: boolean }) => void;
    stub.revoke.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const host = hostRead(sessions);
    render(() => <SessionsView client={asClient(stub)} read={host.read} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out Safari on iOS" }));

    // The device renewed meanwhile: the read that landed lists it under a new id.
    host.setRows([row("0123456789abcdef", "Safari on iOS", false), sessions[1]!]);
    answer({ revokedSelf: false });
    await waitFor(() => expect(host.ends[0]?.end).toBe("unknown"));
  });

  // The cookie can be one osn-api no longer ties to this device's row, which
  // then carries a Sign out; pressing it signs this page out.
  it("hands the host the end of this page's session when the device signed out was this one", async () => {
    stub.revoke.mockResolvedValue({ revokedSelf: true });
    const signedOutHere = vi.fn();
    stub.list.mockResolvedValueOnce({
      sessions: sessions.map((s) => ({ ...s, isCurrent: false })),
    });
    render(() => <SessionsView client={asClient(stub)} onSignedOutHere={signedOutHere} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out Firefox on macOS" }));
    await waitFor(() => expect(signedOutHere).toHaveBeenCalledTimes(1));
  });

  it("hands the host nothing when another device was signed out", async () => {
    stub.revoke.mockResolvedValue({ revokedSelf: false });
    const signedOutHere = vi.fn();
    stub.list.mockResolvedValueOnce({ sessions });
    render(() => <SessionsView client={asClient(stub)} onSignedOutHere={signedOutHere} />);
    stub.list.mockReturnValue(new Promise(() => {}));
    fireEvent.click(await screen.findByRole("button", { name: "Sign out Safari on iOS" }));
    await waitFor(() => expect(screen.queryByText("Safari on iOS")).toBeNull());
    expect(signedOutHere).not.toHaveBeenCalled();
  });

  it("reads a failed sign-out as the map's sentence, and tells the read how it ended", async () => {
    stub.revoke.mockRejectedValue(apiError("PLANTED-revoke", 503, "temporarily_unavailable"));
    const host = hostRead(sessions);
    render(() => <SessionsView client={asClient(stub)} read={host.read} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out Safari on iOS" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(SERVER);
    expect(alertsText()).not.toContain("PLANTED");
    expect(host.ends[0]!.end).toBe("unknown");
  });
});

describe("the dates on a row", () => {
  // Noon, so a day either side never crosses midnight.
  const NOW = new Date(2026, 10, 30, 12, 0, 0);
  const at = (daysAgo: number, hour = 12, minute = 0) =>
    Math.floor(new Date(2026, 10, 30 - daysAgo, hour, minute).getTime() / 1000);
  /** The time as the row writes it: the reader's own clock, no seconds. */
  const time = (unixSeconds: number) =>
    new Date(unixSeconds * 1000).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  const dated = (
    id: string,
    uaLabel: string,
    signedInAt: number,
    lastUsedAt: number | null,
  ): SessionSummary => ({ ...row(id, uaLabel, false), signedInAt, lastUsedAt });
  /** A row's words, found by its Sign out, which carries the device's name. */
  const wordsOf = (device: string) =>
    screen.getByRole("button", { name: `Sign out ${device}` }).closest("li")!.textContent ?? "";

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says when each device signed in and was last used, with the time while the days name one day", async () => {
    await landed([
      row("cafebabe12345678", "Firefox on macOS", true),
      dated("0000000000000001", "Phone", at(3, 9, 12), at(0, 11, 4)),
      dated("0000000000000002", "Laptop", at(6, 18, 30), at(1, 23, 59)),
      dated("0000000000000003", "Tablet", at(20), at(7, 8, 0)),
      dated("0000000000000004", "Desktop", at(0, 10, 0), null),
    ]);

    expect(wordsOf("Phone")).toContain(`Signed in 3 days ago at ${time(at(3, 9, 12))}`);
    expect(wordsOf("Phone")).toContain(`Last used today at ${time(at(0, 11, 4))}`);
    expect(wordsOf("Laptop")).toContain(`Signed in 6 days ago at ${time(at(6, 18, 30))}`);
    expect(wordsOf("Laptop")).toContain(`Last used yesterday at ${time(at(1, 23, 59))}`);
    // From a week back the days name no one day, so no time follows them.
    expect(wordsOf("Tablet")).toContain("Signed in 2 weeks ago");
    expect(wordsOf("Tablet")).toContain("Last used 1 week ago");
    expect(wordsOf("Tablet")).not.toContain(" at ");
    expect(wordsOf("Desktop")).toContain(`Signed in today at ${time(at(0, 10, 0))}`);
    expect(wordsOf("Desktop")).toContain("Never used");

    const list = screen.getByRole("list").textContent ?? "";
    expect(list).not.toMatch(/Last used never/i);
    expect(list).not.toContain("Created");
    // A time of day, never its seconds.
    expect(list).not.toMatch(/\d:\d{2}:\d{2}/);
  });

  // An osn-api older than the sign-in time sends none: the row says only what
  // it knows.
  it("draws only the last use when the list carries no sign-in time", async () => {
    const { signedInAt: _, ...older } = dated("0000000000000005", "Phone", at(2), at(0, 9, 30));
    await landed([row("cafebabe12345678", "Firefox on macOS", true), older as SessionSummary]);

    expect(wordsOf("Phone")).toContain(`Last used today at ${time(at(0, 9, 30))}`);
    expect(wordsOf("Phone")).not.toContain("Signed in");
    expect(wordsOf("Phone")).not.toContain("Invalid");
  });
});

describe("the list's read", () => {
  /** The list's place, marked busy while a read is out. */
  const busyRegion = () => document.querySelector('[aria-busy="true"]');

  it("holds one row's placeholder in a busy region until the first read lands", async () => {
    let land!: (v: { sessions: SessionSummary[] }) => void;
    stub.list.mockReturnValue(new Promise((resolve) => (land = resolve)));
    render(() => <SessionsView client={asClient(stub)} />);

    await waitFor(() => expect(stub.list).toHaveBeenCalled());
    expect(busyRegion()?.querySelector('[aria-hidden="true"]')).toBeTruthy();

    land({ sessions });
    await waitFor(() => screen.getByText(/Firefox on macOS/));
    expect(busyRegion()).toBeNull();
  });

  // A read under a host's Suspense boundary would hand the whole boundary to
  // the host's fallback; the view shows its own placeholder instead.
  it("holds its place under a host's Suspense while the list loads", async () => {
    stub.list.mockReturnValue(new Promise(() => {}));
    render(() => (
      <Suspense fallback={<p>HOST FALLBACK</p>}>
        <SessionsView client={asClient(stub)} />
      </Suspense>
    ));
    await waitFor(() => expect(stub.list).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByText("HOST FALLBACK")).toBeNull();
    expect(screen.getByRole("heading", { name: "Active sessions" })).toBeTruthy();
    expect(busyRegion()?.querySelector('[aria-hidden="true"]')).toBeTruthy();
  });

  it("names a device with no label Unknown device, on the row and its Sign out", async () => {
    await landed([...sessions, row("f00dfeed00112233", null, false)]);
    const nameless = screen.getByRole("button", { name: "Sign out Unknown device" });
    // The name carries the device; the words on the button stay the action.
    expect(nameless.textContent).toBe("Sign out");
  });

  it("says a list that failed to load didn't, with a Try again that reloads it", async () => {
    stub.list
      .mockRejectedValueOnce(apiError("PLANTED-list", 500, "internal_error"))
      .mockResolvedValueOnce({ sessions });
    render(() => <SessionsView client={asClient(stub)} />);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Your sessions didn't load.");
    expect(alertsText()).not.toContain("PLANTED");
    expect(screen.getByRole("heading", { name: "Active sessions" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => screen.getByText(/Firefox on macOS/));
    expect(stub.list).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
