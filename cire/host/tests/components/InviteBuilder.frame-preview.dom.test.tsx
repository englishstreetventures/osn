import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import type { FramePreview } from "../../src/components/invite/frames/frame-preview";

const { catalog, previews, held, galleryAsked, gallery } = vi.hoisted(() => {
  function hold<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  }
  return {
    catalog: [{ id: "classic", name: "Classic", tier: "free" }],
    previews: {} as Record<string, () => Promise<{ default: FramePreview }>>,
    held: hold,
    galleryAsked: hold<true>(),
    gallery: { arrives: Promise.resolve(true) },
  };
});

vi.mock("@shared/rp-auth/solid", async () => {
  const { rpAuthSolidMock } = await import("../test-support/mocks");
  return rpAuthSolidMock();
});

vi.mock("@shared/toast", async () => {
  const { toastMock } = await import("../test-support/mocks");
  return toastMock();
});

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

vi.mock("@cire/waves/gilded", () => Promise.reject(new Error("the full preview opens at once")));

vi.mock("@cire/invite-frames", () => ({ FRAMES: catalog, DEFAULT_FRAME_ID: "classic" }));

vi.mock("../../src/components/invite/frames/gallery", async () => {
  galleryAsked.resolve(true);
  await gallery.arrives;
  return { FRAME_PREVIEWS: previews, FRAME_DRAWINGS: { classic: () => null } };
});

import InviteBuilder from "../../src/components/InviteBuilder";
import type { InviteView } from "../../src/lib/dashboard-route";
import { ensureInviteLoaded } from "../../src/lib/invite-store";
import { authFetchMock, resetOrganiserMocks, toastSuccess } from "../test-support/mocks";

const INVITE = {
  frameId: "classic",
  hero: { title: "The first title", subtitle: null, imageUrl: null },
  story: { eyebrow: null, heading: null, body: null, imageUrl: null },
  heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
  theme: {
    headingFont: null,
    bodyFont: null,
    palettePreset: null,
    palette: { ground: null, card: null, ink: null, gilt: null, bloom: null },
    tones: { hero: null, story: null, details: null, welcome: null },
  },
  faqs: [],
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

const inviteOn = (frameId: string) => ({ ...INVITE, frameId });

interface TestFrame {
  readonly id: string;
  readonly name: string;
  asked(): Promise<unknown>;
  timesAsked(): number;
  land(): Promise<void>;
  fail(): Promise<void>;
}

type PreviewFile = ReturnType<typeof held<{ default: FramePreview }>>;

let made = 0;
function newFrame(): TestFrame {
  made += 1;
  const id = `frame-${made}`;
  const name = `Frame number ${made}`;
  let waiting: PreviewFile[] = [];
  let heard = held<true>();
  let times = 0;
  const asked = () => heard.promise;
  const settle = async (one: (file: PreviewFile) => void) => {
    await asked();
    const files = waiting;
    waiting = [];
    heard = held<true>();
    files.forEach(one);
  };
  const preview: FramePreview = {
    hero: { box: "", panel: "", title: "", ornament: () => <i data-shape={id} /> },
    copy: `copy-${id}`,
    welcome: { card: `card-${id}`, style: () => ({}) },
    eventsRule: true,
  };
  previews[id] = () => {
    const file = held<{ default: FramePreview }>();
    waiting.push(file);
    times += 1;
    heard.resolve(true);
    return file.promise;
  };
  catalog.push({ id, name, tier: "free" });
  return {
    id,
    name,
    asked,
    timesAsked: () => times,
    land: () => settle((file) => file.resolve({ default: preview })),
    fail: () => settle((file) => file.reject(new Error("the file is gone"))),
  };
}

type Answer = (body: Record<string, unknown>) => Response | Promise<Response>;

interface Api {
  read?: () => Response | Promise<Response>;
  frame?: Answer;
  text?: Answer;
}

function api({ read, frame, text }: Api) {
  authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") return json({ ok: true });
    if (init?.method !== "PUT") return read ? read() : json(INVITE);
    const answer = url.endsWith("/invite/frame") ? frame : text;
    if (!answer) throw new Error(`no answer for ${url}`);
    return answer(JSON.parse(init.body as string));
  });
}

const savesFrame: Answer = ({ frameId }) => json(inviteOn(String(frameId)));

const [view, setViewSignal] = createSignal<InviteView>("template");
const setView = (next: InviteView) => {
  setViewSignal(next);
  flush();
};

function openBuilder() {
  return render(() => (
    <InviteBuilder
      weddingId="wed_1"
      weddingSlug="anita-ben"
      weddingName="Anita & Ben"
      view={view()}
      canEdit
      entitlements={[]}
      onView={setViewSignal}
    />
  ));
}

function builderWidth(width: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe() {
        this.callback([{ contentRect: { width } } as ResizeObserverEntry], this as never);
      }
      unobserve() {}
      disconnect() {}
    },
  );
}

const loading = () => screen.queryByText("Loading invite…") !== null;

function drawn(): readonly [shape: string, name: string] | null {
  const pane = screen.queryByLabelText("Invite preview");
  if (!pane) return null;
  const shape = pane.querySelector("[data-shape]")?.getAttribute("data-shape") ?? "classic";
  return [shape, screen.getByTestId("preview-frame").textContent!];
}

const CLASSIC = ["classic", "Classic frame"];
const as = (frame: TestFrame) => [frame.id, `${frame.name} frame`];

const card = (name: string) => screen.getByRole("radio", { name: new RegExp(`${name}\\b`) });
const chosen = (name: string) => card(name).getAttribute("aria-checked") === "true";
const choose = (frame: { name: string }) => fireEvent.click(card(frame.name));
const chooseAndSave = async (frame: { name: string }) => {
  choose(frame);
  await waitFor(() => expect(chosen(frame.name)).toBe(true));
  await waitFor(() => expect(card(frame.name).getAttribute("aria-disabled")).toBeNull());
};
const nextTurn = () => new Promise((done) => setTimeout(done, 0));

async function saveTitle(title: string) {
  const allSaved = () => screen.queryByText("All changes saved") !== null;
  fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: title } });
  await waitFor(() => expect(allSaved()).toBe(false));
  fireEvent.submit(screen.getByText("Save invite").closest("form")!);
  await waitFor(() => expect(allSaved()).toBe(true));
}

const failure = () => screen.queryByRole("alert")?.textContent ?? "";
const note = () => screen.queryByText(/^Could not load the/)?.textContent ?? "";
const late = () => screen.queryByText(/^Loading the .* preview…$/)?.textContent ?? "";

beforeEach(() => {
  setView("template");
  builderWidth(1200);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetOrganiserMocks();
  catalog.length = 1;
});

it("P0: asks for the gallery while the invite is still being read", async () => {
  const read = held<Response>();
  const arrives = held<boolean>();
  gallery.arrives = arrives.promise;
  onTestFinished(() => arrives.resolve(true));
  api({ read: () => read.promise });
  openBuilder();
  expect(await galleryAsked.promise).toBe(true);
  expect(loading()).toBe(true);

  read.resolve(json(INVITE));
  await waitFor(() => expect(loading()).toBe(false));
  expect(drawn()).toEqual(CLASSIC);
});

it.each([
  ["on classic", INVITE],
  ["with no frame saved", { ...INVITE, frameId: undefined }],
])(
  "P1: draws classic at once for a wedding %s, and asks for no frame's file",
  async (_, invite) => {
    const other = newFrame();
    api({ read: () => json(invite) });
    openBuilder();
    await waitFor(() => expect(loading()).toBe(false));
    expect(drawn()).toEqual(CLASSIC);
    expect(chosen("Classic")).toBe(true);
    expect(other.timesAsked()).toBe(0);
  },
);

it("P1: draws classic's shape under a saved frame's own name when no such frame exists", async () => {
  api({ read: () => json(inviteOn("not-a-frame")) });
  openBuilder();
  await waitFor(() => expect(loading()).toBe(false));
  expect(drawn()).toEqual(["classic", "not-a-frame frame"]);
  expect(note()).toBe("");
  expect(late()).toBe("");
});

it("P2: waits for the wedding's own frame, and never draws classic's shape first", async () => {
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)) });
  openBuilder();
  await frame.asked();
  expect(loading()).toBe(true);
  expect(drawn()).toBeNull();
  await frame.land();
  await waitFor(() => expect(loading()).toBe(false));
  expect(drawn()).toEqual(as(frame));
  expect(failure()).toBe("");
});

it("P3: draws classic after two seconds, and the frame when it comes", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)) });
  openBuilder();
  await frame.asked();
  await vi.advanceTimersByTimeAsync(1900);
  expect(loading()).toBe(true);
  await vi.advanceTimersByTimeAsync(200);
  expect(loading()).toBe(false);
  expect(drawn()).toEqual(CLASSIC);
  expect(failure()).toBe("");
  await frame.land();
  await vi.advanceTimersByTimeAsync(0);
  expect(drawn()).toEqual(as(frame));
});

it("P3: leaves no timer behind when the builder closes over a held file", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)) });
  openBuilder();
  await frame.asked();
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  cleanup();
  expect(vi.getTimerCount()).toBe(0);
});

it("P4: draws classic, says so and stays usable when the frame's file fails", async () => {
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)), text: () => json(inviteOn(frame.id)) });
  openBuilder();
  await frame.asked();
  await frame.fail();
  await waitFor(() => expect(loading()).toBe(false));
  expect(drawn()).toEqual(CLASSIC);
  expect(chosen(frame.name)).toBe(true);
  expect(failure()).toContain(
    `Could not load the ${frame.name} preview, so Classic is shown instead.`,
  );
  expect(failure()).toContain("Reload the page to try again.");
  expect(failure()).toContain(`Guests still see ${frame.name}.`);

  await saveTitle("Anita & Ben");
  expect(frame.timesAsked()).toBe(1);

  setView("codes");
  expect(failure()).toBe("");
});

it("P5: opens Codes at once, and keeps the form when Template opens before the file", async () => {
  setView("codes");
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)) });
  const { container } = openBuilder();
  await frame.asked();
  await waitFor(() => expect(loading()).toBe(false));
  const form = container.querySelector("form")!;

  setView("template");
  expect(form.isConnected).toBe(true);
  expect(drawn()).toEqual(CLASSIC);
  await frame.land();
  await waitFor(() => expect(drawn()).toEqual(as(frame)));
  expect(form.isConnected).toBe(true);
});

it("P6: moves the choice at once and keeps the old shape and name until the file lands", async () => {
  const frame = newFrame();
  api({ frame: savesFrame });
  openBuilder();
  await waitFor(() => expect(loading()).toBe(false));
  await chooseAndSave(frame);
  expect(drawn()).toEqual(CLASSIC);
  await frame.land();
  await waitFor(() => expect(drawn()).toEqual(as(frame)));
});

it("P7: asks for the chosen frame's file before the save answers, and draws it after", async () => {
  const frame = newFrame();
  const save = held<Response>();
  api({ frame: () => save.promise });
  openBuilder();
  await waitFor(() => expect(loading()).toBe(false));
  choose(frame);
  await frame.asked();
  expect(frame.timesAsked()).toBe(1);
  await frame.land();
  await nextTurn();
  expect(drawn()).toEqual(CLASSIC);
  expect(chosen("Classic")).toBe(true);
  save.resolve(json(inviteOn(frame.id)));
  await waitFor(() => expect(drawn()).toEqual(as(frame)));
  expect(chosen(frame.name)).toBe(true);
});

it("P8: keeps the last choice when the first one's file lands after it", async () => {
  const first = newFrame();
  const last = newFrame();
  api({ frame: savesFrame });
  openBuilder();
  await waitFor(() => expect(loading()).toBe(false));
  await chooseAndSave(first);
  await chooseAndSave(last);
  await last.land();
  await waitFor(() => expect(drawn()).toEqual(as(last)));
  await first.land();
  await nextTurn();
  expect(drawn()).toEqual(as(last));
  await chooseAndSave(first);
  expect(drawn()).toEqual(as(first));
  expect(first.timesAsked()).toBe(1);
});

it("P9: asks again for a file that failed when its frame is chosen again", async () => {
  const broken = newFrame();
  const fine = newFrame();
  api({ frame: savesFrame });
  openBuilder();
  await waitFor(() => expect(loading()).toBe(false));

  await chooseAndSave(broken);
  await broken.fail();
  await waitFor(() => expect(failure()).toContain(broken.name));
  expect(drawn()).toEqual(CLASSIC);

  await chooseAndSave(fine);
  expect(failure()).toBe("");
  await fine.land();
  await waitFor(() => expect(drawn()).toEqual(as(fine)));
  expect(failure()).toBe("");

  await chooseAndSave(broken);
  await broken.asked();
  expect(broken.timesAsked()).toBe(2);
  await broken.land();
  await waitFor(() => expect(drawn()).toEqual(as(broken)));
  expect(failure()).toBe("");
});

it("P10: follows a frame that another save answers with", async () => {
  const frame = newFrame();
  api({ text: () => json(inviteOn(frame.id)) });
  openBuilder();
  await waitFor(() => expect(loading()).toBe(false));
  await saveTitle("Anita & Ben");
  expect(chosen(frame.name)).toBe(true);
  expect(drawn()).toEqual(CLASSIC);
  await frame.land();
  await waitFor(() => expect(drawn()).toEqual(as(frame)));
});

it("P11: finishes an image upload while a frame's file is held", async () => {
  const frame = newFrame();
  let saved = "classic";
  api({
    read: () => json(inviteOn(saved)),
    frame: (body) => {
      saved = String(body.frameId);
      return savesFrame(body);
    },
  });
  const { container } = openBuilder();
  await waitFor(() => expect(loading()).toBe(false));
  await chooseAndSave(frame);
  const uploaded = held<string>();
  toastSuccess.mockImplementation(uploaded.resolve);

  const input = container.querySelector<HTMLInputElement>('#invite-hero input[type="file"]')!;
  const photo = new File(["x"], "hero.jpg", { type: "image/jpeg" });
  Object.defineProperty(input, "files", { value: [photo] });
  fireEvent.change(input);
  expect(await uploaded.promise).not.toBe("Frame updated");
  await frame.land();
  await waitFor(() => expect(drawn()?.[0]).toBe(frame.id));
});

it("P12: asks for the frame of an invite it already holds while it reads the invite again", async () => {
  const frame = newFrame();
  await ensureInviteLoaded("wed_1", async () => inviteOn(frame.id) as never);
  api({ read: () => new Promise<Response>(() => {}) });
  openBuilder();
  await frame.asked();
  expect(frame.timesAsked()).toBe(1);
  expect(loading()).toBe(true);
});

it("P13: opens at once on a narrow builder's Template view, which draws no preview", async () => {
  builderWidth(600);
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)) });
  openBuilder();
  await frame.asked();
  await waitFor(() => expect(loading()).toBe(false));
  expect(chosen(frame.name)).toBe(true);
  expect(drawn()).toBeNull();
});

it("P13: waits on a narrow builder's Content view, which draws the open section's", async () => {
  builderWidth(600);
  setView("content");
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)) });
  openBuilder();
  await frame.asked();
  expect(loading()).toBe(true);
  await frame.land();
  await waitFor(() => expect(loading()).toBe(false));
  const hero = document.getElementById("invite-hero")!;
  expect(within(hero).getAllByText("Live preview")).toHaveLength(1);
  expect(hero.querySelector(`[data-shape="${frame.id}"]`)).not.toBeNull();
});

it("P14: asks once and draws once, however often a save keeps the same frame", async () => {
  const frame = newFrame();
  api({ frame: savesFrame, text: () => json(inviteOn(frame.id)) });
  openBuilder();
  await waitFor(() => expect(loading()).toBe(false));
  await chooseAndSave(frame);
  await saveTitle("Anita & Ben");
  await saveTitle("Anita and Ben");
  expect(drawn()).toEqual(CLASSIC);
  expect(frame.timesAsked()).toBe(1);
  await frame.land();
  await waitFor(() => expect(drawn()).toEqual(as(frame)));
  const ornament = document.querySelector("[data-shape]");
  await saveTitle("A & B");
  expect(document.querySelector("[data-shape]")).toBe(ornament);
  expect(frame.timesAsked()).toBe(1);
});

it("P15: says a preview is on its way once it is two seconds late, and stops when it lands", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const first = newFrame();
  const next = newFrame();
  api({ read: () => json(inviteOn(first.id)), frame: savesFrame });
  openBuilder();
  await first.asked();
  await vi.advanceTimersByTimeAsync(1900);
  expect(late()).toBe("");
  await vi.advanceTimersByTimeAsync(200);
  expect(late()).toBe(`Loading the ${first.name} preview…`);
  expect(drawn()).toEqual(CLASSIC);
  await first.land();
  await vi.advanceTimersByTimeAsync(0);
  expect(late()).toBe("");
  expect(drawn()).toEqual(as(first));

  choose(next);
  await next.asked();
  await vi.advanceTimersByTimeAsync(0);
  expect(chosen(next.name)).toBe(true);
  expect(drawn()).toEqual(as(first));
  await vi.advanceTimersByTimeAsync(1900);
  expect(late()).toBe("");
  await vi.advanceTimersByTimeAsync(200);
  expect(late()).toBe(`Loading the ${next.name} preview…`);
  expect(drawn()).toEqual(as(first));
  expect(failure()).toBe("");
  await next.land();
  await vi.advanceTimersByTimeAsync(0);
  expect(late()).toBe("");
  expect(drawn()).toEqual(as(next));
});

it("P15: never says so for a preview that lands inside the two seconds", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const frame = newFrame();
  api({ frame: savesFrame });
  openBuilder();
  await vi.advanceTimersByTimeAsync(0);
  choose(frame);
  await frame.asked();
  await vi.advanceTimersByTimeAsync(1000);
  await frame.land();
  await vi.advanceTimersByTimeAsync(5000);
  expect(drawn()).toEqual(as(frame));
  expect(late()).toBe("");
});

it("P21: drops the loading line for good once the choice moves on", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const frame = newFrame();
  api({ frame: savesFrame });
  openBuilder();
  await vi.advanceTimersByTimeAsync(0);
  choose(frame);
  await frame.asked();
  await vi.advanceTimersByTimeAsync(2100);
  expect(late()).toContain(frame.name);
  choose({ name: "Classic" });
  await vi.advanceTimersByTimeAsync(0);
  expect(late()).toBe("");
  await frame.land();
  await vi.advanceTimersByTimeAsync(0);
  choose(frame);
  await vi.advanceTimersByTimeAsync(0);
  expect(drawn()).toEqual(as(frame));
  expect(late()).toBe("");
});

it("P16: swaps the loading line for the notice when a late file fails", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const frame = newFrame();
  api({ frame: savesFrame });
  openBuilder();
  await vi.advanceTimersByTimeAsync(0);
  choose(frame);
  await frame.asked();
  await vi.advanceTimersByTimeAsync(2100);
  expect(late()).toContain(frame.name);
  await frame.fail();
  await vi.advanceTimersByTimeAsync(0);
  expect(late()).toBe("");
  expect(failure()).toContain(`Could not load the ${frame.name} preview`);
});

const SECTIONS = [
  ["Hero", "invite-hero"],
  ["Our story", "invite-story"],
  ["Welcome", "invite-welcome"],
  ["Events", "invite-events"],
  ["FAQ", "invite-faq"],
  ["Closing", "invite-closing"],
] as const;
const openSection = (tab: string) =>
  fireEvent.click(screen.getByRole("tab", { name: new RegExp(`^${tab}`) }));
const openFullPreview = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  return screen.findByRole("region", { name: "Live preview" });
};

it("P17: says a failed preview beside the one drawn, and nowhere else", async () => {
  builderWidth(600);
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)) });
  openBuilder();
  await frame.asked();
  await frame.fail();
  await waitFor(() => expect(loading()).toBe(false));
  await nextTurn();
  expect(drawn()).toBeNull();
  expect(note()).toBe("");

  setView("content");
  for (const [tab, section] of SECTIONS) {
    openSection(tab);
    await waitFor(() =>
      expect(
        within(document.getElementById(section)!).getByText(/^Could not load the/).textContent,
      ).toContain(frame.name),
    );
  }

  const full = await openFullPreview();
  expect(within(full).getByText(/^Could not load the/).textContent).toContain(frame.name);
});

it("P20: draws the wedding's frame in every section's preview, and in the full one", async () => {
  builderWidth(600);
  setView("content");
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)) });
  openBuilder();
  await frame.asked();
  await frame.land();
  await waitFor(() => expect(loading()).toBe(false));

  const parts = {
    shape: `[data-shape="${frame.id}"]`,
    copy: `.copy-${frame.id}`,
    card: `.card-${frame.id}`,
    rule: "hr",
  };
  const seen: Record<string, string[]> = {};
  for (const [tab, section] of SECTIONS) {
    openSection(tab);
    const preview = document.querySelector(`#${section} [aria-label$=" preview"]`);
    seen[tab] = Object.entries(parts).flatMap(([part, mark]) =>
      preview?.querySelector(mark) ? [part] : [],
    );
  }
  expect(seen).toEqual({
    Hero: ["shape"],
    "Our story": ["copy"],
    Welcome: ["copy", "card"],
    Events: ["copy", "rule"],
    FAQ: ["copy"],
    Closing: ["copy"],
  });

  await openFullPreview();
  expect(drawn()).toEqual(as(frame));
});

it("P18: interrupts once for each failure, not on every return from Codes", async () => {
  const broken = newFrame();
  api({ read: () => json(inviteOn(broken.id)), frame: savesFrame });
  openBuilder();
  await broken.asked();
  await broken.fail();
  await waitFor(() => expect(failure()).toContain(broken.name));

  setView("codes");
  expect(note()).toBe("");
  setView("template");
  expect(note()).toContain(broken.name);
  expect(failure()).toBe("");

  await chooseAndSave({ name: "Classic" });
  await chooseAndSave(broken);
  await broken.fail();
  await waitFor(() => expect(failure()).toContain(broken.name));
});

it("P19: says to save first when a reload would lose unsaved changes", async () => {
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)), text: () => json(inviteOn(frame.id)) });
  openBuilder();
  await frame.asked();
  await frame.fail();
  await waitFor(() => expect(note()).toContain("Reload the page to try again."));
  expect(note()).toBe(
    `Could not load the ${frame.name} preview, so Classic is shown instead. Reload the page to try again. Guests still see ${frame.name}.`,
  );
  fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
  await waitFor(() =>
    expect(note()).toContain("Save your changes, then reload the page to try again."),
  );
  await saveTitle("Anita & Ben");
  expect(note()).toContain("Reload the page to try again.");
});

it("P19: counts a question being typed as unsaved", async () => {
  setView("content");
  const frame = newFrame();
  api({ read: () => json(inviteOn(frame.id)) });
  openBuilder();
  await frame.asked();
  await frame.fail();
  await waitFor(() => expect(failure()).toContain("Reload the page to try again."));
  openSection("FAQ");
  const faq = within(document.getElementById("invite-faq")!);
  fireEvent.click(await faq.findByText("Add a question"));
  fireEvent.input(faq.getByLabelText("Question"), { target: { value: "Parking?" } });
  await waitFor(() => expect(failure()).toContain("Save your changes, then reload the page"));
  fireEvent.click(faq.getByText("Cancel"));
  await waitFor(() => expect(failure()).toContain("Reload the page to try again."));
});
