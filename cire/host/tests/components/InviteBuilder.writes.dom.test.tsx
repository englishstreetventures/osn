import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@cire/invite-frames", () => ({
  FRAMES: [
    { id: "classic", name: "Classic", tier: "free" },
    { id: "gala", name: "Gala", tier: "free" },
  ],
  DEFAULT_FRAME_ID: "classic",
}));

vi.mock("../../src/components/ImageCropModal", () => ({
  default: (props: { onSave: (crop: unknown) => Promise<unknown>; onClose: () => void }) => (
    <button
      onClick={() =>
        void props.onSave({ x: 0, y: 0, w: 0.5, h: 0.5 }).then(
          () => props.onClose(),
          () => {},
        )
      }
    >
      mock-save
    </button>
  ),
}));

import InviteBuilder from "../../src/components/InviteBuilder";
import { ensureInviteLoaded, inviteAccessor } from "../../src/lib/invite-store";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastSuccess,
} from "../test-support/mocks";

const HERO = "/api/invite/anita-ben/image/hero?v=1";
const NEW_HERO = "/api/invite/anita-ben/image/hero?v=2";

const ROW = {
  frameId: "classic",
  envelopeId: null as string | null,
  envelopeEntitled: true,
  hero: { title: null, subtitle: null, imageUrl: HERO as string | null, imageCrop: null },
  story: { eyebrow: null, heading: null, body: null, imageUrl: null },
  heroDisplay: { blur: 28, titleBackdrop: { opacity: 0, blur: 0 } },
  theme: {
    headingFont: null,
    bodyFont: null,
    palettePreset: null,
    palette: { ground: null, card: null, ink: null, gilt: null, bloom: null },
    tones: { hero: null, story: null, details: null, welcome: null },
  },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

interface Held {
  path: string;
  respond: (response: Response) => void;
  fail: (error: Error) => void;
}

let row: typeof ROW;
let writes: Held[];
let reads: number;
let nextRead: (() => Promise<Response>) | null;
let heldReads: Held[] | null;

beforeEach(() => {
  row = ROW;
  writes = [];
  reads = 0;
  nextRead = null;
  heldReads = null;
  authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (!init?.method) {
      reads += 1;
      const override = nextRead;
      nextRead = null;
      if (heldReads) {
        const waiting = heldReads;
        return new Promise<Response>((respond, fail) => waiting.push({ path: url, respond, fail }));
      }
      return override ? override() : Promise.resolve(json(row));
    }
    return new Promise<Response>((respond, fail) => {
      writes.push({ path: url.slice(url.indexOf("/invite/")), respond, fail });
    });
  });
});

afterEach(() => {
  cleanup();
  resetOrganiserMocks();
  vi.unstubAllGlobals();
});

async function renderBuilder() {
  const view = render(() => (
    <InviteBuilder
      weddingId="wed_1"
      weddingSlug="anita-ben"
      weddingName="Anita & Ben"
      view="template"
      canEdit
      entitlements={[]}
    />
  ));
  await waitFor(() => screen.getByText("Save invite"));
  return view;
}

const section = (id: string) => within(document.getElementById(id)!);
const picker = (id: string) =>
  document.querySelector<HTMLInputElement>(`#${id} input[type="file"]`)!;
const button = (id: string, name: string) =>
  section(id).getByRole("button", { name, hidden: true }) as HTMLButtonElement;
const radio = (name: RegExp) => screen.getByRole("radio", { name, hidden: true });
const title = () => screen.getByLabelText("Couple title") as HTMLInputElement;
const save = () => screen.getByText("Save invite");
const heroThumbnail = () =>
  document.querySelector<HTMLImageElement>("#invite-hero img")?.getAttribute("src");

function pick(id: string) {
  const input = picker(id);
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File(["x"], "photo.jpg", { type: "image/jpeg" })],
  });
  fireEvent.change(input);
}

async function held(path: string): Promise<Held> {
  return waitFor(() => {
    const write = writes.find((w) => w.path === path);
    expect(write).toBeDefined();
    writes.splice(writes.indexOf(write!), 1);
    return write!;
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const reloadMessage = () =>
  screen.queryByText("Could not reload the invite. Reload the page to see what was saved.");

async function expectNewestRow() {
  const checked = (shown: boolean) => String(shown);
  await waitFor(() => {
    expect(radio(/Gala/)).toHaveAttribute("aria-checked", checked(row.frameId === "gala"));
    expect(radio(/Wax seal/)).toHaveAttribute("aria-checked", checked(row.envelopeId !== null));
    expect(heroThumbnail()).toBe(`https://api.test${row.hero.imageUrl}&variant=card`);
    expect(inviteAccessor("wed_1")()).toMatchObject({
      frameId: row.frameId,
      envelopeId: row.envelopeId,
      hero: { imageUrl: row.hero.imageUrl },
    });
  });
}

describe("InviteBuilder while an image uploads", () => {
  const line = () => screen.queryByText("Saving that picture…");
  const region = () => section("invite-hero").getByText("", { selector: 'p[role="status"]' });

  function expectWaiting(waiting: boolean) {
    expect(picker("invite-hero").disabled).toBe(waiting);
    for (const name of ["Crop", "Phone crop", "Remove"]) {
      expect(button("invite-hero", name).disabled).toBe(waiting);
    }
    expect(line() !== null).toBe(waiting);
  }

  it("holds that slot's controls and says so, then frees them", async () => {
    await renderBuilder();
    expectWaiting(false);
    const status = region();

    pick("invite-hero");
    const upload = await held("/invite/image/hero");

    await waitFor(() => expectWaiting(true));
    expect(line()).toBe(status);
    expect(picker("invite-story").disabled).toBe(false);

    upload.respond(json(ROW));
    await waitFor(() => expectWaiting(false));
    expect(region()).toBe(status);
  });

  it.each([
    ["the API refuses the picture", (w: Held) => w.respond(json({ error: "Too large" }, 413))],
    ["the request never arrives", (w: Held) => w.fail(new Error("offline"))],
  ])("frees the slot's controls when %s", async (_, end) => {
    await renderBuilder();
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    await waitFor(() => expectWaiting(true));

    end(upload);

    await waitFor(() => expectWaiting(false));
    expect(screen.getByRole("alert", { hidden: true })).toBeInTheDocument();
  });
});

describe("InviteBuilder when writes overlap", () => {
  const otherWrites: [string, string, () => void | Promise<void>][] = [
    [
      "a text save",
      "/invite/text",
      async () => {
        fireEvent.input(title(), { target: { value: "A & B" } });
        await waitFor(() => screen.getByText("Unsaved changes"));
        fireEvent.click(save());
      },
    ],
    [
      "a theme save",
      "/invite/theme",
      async () => {
        fireEvent.click(screen.getAllByText("Raised")[0]!);
        await waitFor(() => screen.getByText("Unsaved changes"));
        fireEvent.click(save());
      },
    ],
    [
      "a visibility save",
      "/invite/visibility",
      async () => {
        fireEvent.click(section("invite-story").getByLabelText("Show on the invite"));
        await waitFor(() => screen.getByText("Unsaved changes"));
        fireEvent.click(save());
      },
    ],
    ["a frame change", "/invite/frame", () => void fireEvent.click(radio(/Gala/))],
    ["an envelope change", "/invite/envelope", () => void fireEvent.click(radio(/Wax seal/))],
    [
      "a crop save",
      "/invite/image/hero/crop",
      async () => {
        fireEvent.click(button("invite-hero", "Crop"));
        fireEvent.click(await screen.findByText("mock-save"));
      },
    ],
    [
      "a removal",
      "/invite/image/hero",
      () => {
        vi.stubGlobal("confirm", () => true);
        fireEvent.click(button("invite-hero", "Remove"));
      },
    ],
  ];

  it.each(otherWrites)(
    "reads the invite again once after %s and an upload",
    async (_, path, go) => {
      await renderBuilder();
      pick("invite-story");
      const upload = await held("/invite/image/story");

      await go();
      (await held(path)).respond(json(ROW));
      await settle();
      expect(reads).toBe(1);
      upload.respond(json(ROW));

      await waitFor(() => expect(reads).toBe(2));
      await settle();
      expect(reads).toBe(2);
    },
  );

  it("ends on the newest row when answers arrive out of order, keeping unsaved text", async () => {
    await renderBuilder();
    fireEvent.input(title(), { target: { value: "A & B" } });
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    fireEvent.click(radio(/Gala/));
    const frame = await held("/invite/frame");

    const uploaded = { ...ROW, hero: { ...ROW.hero, imageUrl: NEW_HERO } };
    row = { ...uploaded, frameId: "gala" };
    frame.respond(json(row));
    await waitFor(() => expect(radio(/Gala/)).toHaveAttribute("aria-checked", "true"));
    upload.respond(json(uploaded));

    await waitFor(() => expect(reads).toBe(2));
    await waitFor(() => expect(radio(/Gala/)).toHaveAttribute("aria-checked", "true"));
    expect(heroThumbnail()).toBe(`https://api.test${NEW_HERO}&variant=card`);
    expect(title().value).toBe("A & B");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await settle();
    expect(reads).toBe(2);
  });

  it("does not read again after writes that follow one another", async () => {
    await renderBuilder();
    fireEvent.click(radio(/Gala/));
    (await held("/invite/frame")).respond(json({ ...ROW, frameId: "gala" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Frame updated"));
    pick("invite-hero");
    (await held("/invite/image/hero")).respond(json(ROW));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Hero image updated"));

    await settle();
    expect(reads).toBe(1);
  });

  it("counts a failed write as finished", async () => {
    await renderBuilder();
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    fireEvent.click(radio(/Gala/));
    (await held("/invite/frame")).respond(json({}, 500));
    upload.respond(json(ROW));
    await waitFor(() => expect(reads).toBe(2));
    await settle();

    fireEvent.click(radio(/Gala/));
    (await held("/invite/frame")).respond(json({ ...ROW, frameId: "gala" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Frame updated"));
    await settle();
    expect(reads).toBe(2);
  });

  it("reads the invite again when the last write out fails", async () => {
    await renderBuilder();
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    fireEvent.click(radio(/Gala/));
    const frame = await held("/invite/frame");
    frame.respond(json({ ...ROW, frameId: "gala" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Frame updated"));
    expect(reads).toBe(1);
    row = { ...ROW, frameId: "gala", hero: { ...ROW.hero, imageUrl: NEW_HERO } };

    upload.fail(new Error("offline"));

    await waitFor(() => expect(reads).toBe(2));
    await expectNewestRow();
  });

  it("holds the slot after a link-only upload answer until the invite is read", async () => {
    await renderBuilder();
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    heldReads = [];
    upload.respond(json({ slot: "hero", imageUrl: NEW_HERO }));
    await waitFor(() => expect(heldReads).toHaveLength(1));
    await settle();
    expect(picker("invite-hero").disabled).toBe(true);
    expect(toastSuccess).not.toHaveBeenCalled();

    row = { ...ROW, hero: { ...ROW.hero, imageUrl: NEW_HERO } };
    heldReads![0]!.respond(json(row));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Hero image updated"));
    await waitFor(() => expect(picker("invite-hero").disabled).toBe(false));
    await expectNewestRow();
  });

  it("reads once for a link-only upload answer that arrives during another write", async () => {
    await renderBuilder();
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    fireEvent.click(radio(/Gala/));
    const frame = await held("/invite/frame");

    upload.respond(json({ slot: "hero", imageUrl: NEW_HERO }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Hero image updated"));
    expect(reads).toBe(1);
    frame.respond(json(ROW));

    await waitFor(() => expect(reads).toBe(2));
    await settle();
    expect(reads).toBe(2);
  });

  it("reads once more when a write starts while the invite is being read again", async () => {
    await renderBuilder();
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    fireEvent.click(radio(/Gala/));
    (await held("/invite/frame")).respond(json(ROW));
    let answerRead!: (response: Response) => void;
    nextRead = () => new Promise<Response>((resolve) => (answerRead = resolve));
    upload.respond(json(ROW));
    await waitFor(() => expect(reads).toBe(2));

    fireEvent.click(radio(/Gala/));
    const late = await held("/invite/frame");
    answerRead(json(ROW));
    await settle();
    row = { ...ROW, frameId: "gala", hero: { ...ROW.hero, imageUrl: NEW_HERO } };
    late.respond(json(row));

    await waitFor(() => expect(reads).toBe(3));
    await expectNewestRow();
    await settle();
    expect(reads).toBe(3);
  });

  it.each([
    ["is refused", () => Promise.resolve(json({ error: "boom" }, 500))],
    ["never arrives", () => Promise.reject(new Error("offline"))],
    ["is not JSON", () => Promise.resolve(new Response("<html>", { status: 200 }))],
  ])("keeps what it has, and says so, when the read %s", async (_, read) => {
    await renderBuilder();
    fireEvent.input(title(), { target: { value: "A & B" } });
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    fireEvent.click(radio(/Gala/));
    (await held("/invite/frame")).respond(json({ ...ROW, frameId: "gala" }));
    nextRead = read;
    upload.respond(json(ROW));

    await waitFor(() =>
      screen.getByText("Could not reload the invite. Reload the page to see what was saved."),
    );
    expect(document.getElementById("invite-hero")).not.toBeNull();
    expect(heroThumbnail()).toBe(`https://api.test${HERO}&variant=card`);
    expect(title().value).toBe("A & B");
  });
});

describe("InviteBuilder while the invite is being read again", () => {
  const leaving = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const preview = () => screen.getByRole("figure", { name: "Invite preview", hidden: true });

  async function holdTheRead(): Promise<Held[]> {
    const pending: Held[] = [];
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    fireEvent.click(radio(/Gala/));
    (await held("/invite/frame")).respond(json({ ...ROW, frameId: "gala" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Frame updated"));
    heldReads = pending;
    row = { ...ROW, frameId: "gala", hero: { ...ROW.hero, imageUrl: NEW_HERO } };
    upload.respond(json(row));
    await waitFor(() => expect(pending).toHaveLength(1));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Hero image updated"));
    return pending;
  }

  it("marks typed text unsaved, guards it, previews it and saves it", async () => {
    await renderBuilder();
    await holdTheRead();
    expect(leaving()).toBe(false);

    fireEvent.input(title(), { target: { value: "Zed & Ann" } });

    await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeInTheDocument());
    expect(screen.queryByText("All changes saved")).toBeNull();
    expect(leaving()).toBe(true);
    expect(preview()).toHaveTextContent("Zed & Ann");
    expect(save()).toBeEnabled();

    fireEvent.click(save());
    (await held("/invite/text")).respond(
      json({ ...row, hero: { ...row.hero, title: "Zed & Ann" } }),
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Invite saved"));
    await waitFor(() => expect(screen.getByText("All changes saved")).toBeInTheDocument());
    expect(leaving()).toBe(false);
  });

  it("shows a frame change and a removal before the read is answered", async () => {
    await renderBuilder();
    await holdTheRead();
    vi.stubGlobal("confirm", () => true);

    fireEvent.click(radio(/Classic/));
    row = { ...row, frameId: "classic" };
    (await held("/invite/frame")).respond(json(row));
    await waitFor(() => expect(radio(/Classic/)).toHaveAttribute("aria-checked", "true"));

    fireEvent.click(button("invite-hero", "Remove"));
    row = { ...row, hero: { ...row.hero, imageUrl: null } };
    (await held("/invite/image/hero")).respond(json(row));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Image removed"));
    await waitFor(() => expect(heroThumbnail()).toBeUndefined());
  });

  it("keeps a newer write's row when the read lands after it, and after a newer read", async () => {
    await renderBuilder();
    const pending = await holdTheRead();
    const older = row;
    fireEvent.click(radio(/Wax seal/));
    const envelope = await held("/invite/envelope");
    row = { ...row, envelopeId: "wax-seal" };
    envelope.respond(json(row));
    await waitFor(() => expect(pending).toHaveLength(2));

    pending[1]!.respond(json(row));
    await expectNewestRow();
    pending[0]!.respond(json(older));
    await settle();

    await expectNewestRow();
    expect(reads).toBe(3);
  });

  it("drops a read that lands while a newer write is out", async () => {
    await renderBuilder();
    const pending = await holdTheRead();
    fireEvent.click(radio(/Wax seal/));
    const envelope = await held("/invite/envelope");
    pending[0]!.respond(json({ ...row, hero: { ...row.hero, imageUrl: HERO } }));
    await settle();
    await expectNewestRow();

    row = { ...row, envelopeId: "wax-seal" };
    envelope.respond(json(row));
    await waitFor(() => expect(pending).toHaveLength(2));
    pending[1]!.respond(json(row));
    await expectNewestRow();
  });

  it("says nothing when a read fails after a newer write has started", async () => {
    await renderBuilder();
    const pending = await holdTheRead();
    fireEvent.click(radio(/Wax seal/));
    const envelope = await held("/invite/envelope");
    pending[0]!.respond(json({ error: "boom" }, 500));
    await settle();
    expect(reloadMessage()).toBeNull();
    await expectNewestRow();

    heldReads = null;
    row = { ...row, envelopeId: "wax-seal" };
    envelope.respond(json(row));
    await expectNewestRow();
    expect(reloadMessage()).toBeNull();
  });

  it("settles a later write and shows its row when the read never answers", async () => {
    await renderBuilder();
    await holdTheRead();
    heldReads = null;

    fireEvent.click(radio(/Wax seal/));
    row = { ...row, envelopeId: "wax-seal" };
    (await held("/invite/envelope")).respond(json(row));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Envelope updated"));
    await waitFor(() => expect(reads).toBe(3));
    await expectNewestRow();
    expect(radio(/Wax seal/)).toBeEnabled();
  });

  it("gives the read thirty seconds, then says it failed and frees the slot", async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    try {
      await renderBuilder();
      nextRead = () =>
        new Promise((_, reject) => {
          const { signal } = authFetchMock.mock.calls.at(-1)![1] as RequestInit;
          signal!.addEventListener("abort", () => reject(signal!.reason));
        });
      pick("invite-hero");
      (await held("/invite/image/hero")).respond(json({ slot: "hero", imageUrl: NEW_HERO }));
      await waitFor(() => expect(reads).toBe(2));
      expect(timeout).toHaveBeenCalledWith(30_000);
      await settle();
      expect(picker("invite-hero").disabled).toBe(true);

      limit.abort(new DOMException("late", "TimeoutError"));

      await waitFor(() => expect(picker("invite-hero").disabled).toBe(false));
      expect(reloadMessage()).toBeInTheDocument();
    } finally {
      timeout.mockRestore();
    }
  });

  it("sends the organiser to sign in when the session has expired, with no message", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      await renderBuilder();
      const pending = await holdTheRead();

      pending[0]!.fail(new Error("AuthExpiredError"));

      await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
      await settle();
      expect(reloadMessage()).toBeNull();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it.each([
    ["is refused", (read: Held) => read.respond(json({ error: "boom" }, 500))],
    ["never arrives", (read: Held) => read.fail(new Error("offline"))],
    ["is not a customisation", (read: Held) => read.respond(json({}))],
  ])("reads again after the next write when a read %s", async (_, end) => {
    await renderBuilder();
    const pending = await holdTheRead();
    end(pending[0]!);
    await waitFor(() => expect(reloadMessage()).toBeInTheDocument());

    fireEvent.click(radio(/Wax seal/));
    row = { ...row, envelopeId: "wax-seal" };
    (await held("/invite/envelope")).respond(json(row));
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(reloadMessage()).toBeInTheDocument();
    pending[1]!.respond(json(row));

    await waitFor(() => expect(reloadMessage()).toBeNull());
    await expectNewestRow();

    fireEvent.click(radio(/Classic/));
    row = { ...row, frameId: "classic" };
    (await held("/invite/frame")).respond(json(row));
    await expectNewestRow();
    await settle();
    expect(reads).toBe(3);
  });

  it("keeps a save's own error in the bar when the read lands", async () => {
    await renderBuilder();
    const pending = await holdTheRead();
    fireEvent.input(title(), { target: { value: "Zed & Ann" } });
    await waitFor(() => expect(save()).toBeEnabled());
    fireEvent.click(save());
    (await held("/invite/text")).respond(json({ error: "Too long" }, 400));
    await waitFor(() => expect(pending).toHaveLength(2));

    pending[1]!.respond(json(row));
    await settle();

    expect(screen.getByText("Too long")).toBeInTheDocument();
  });
});

describe("InviteBuilder's page and store after overlapping writes", () => {
  type Change = "hero" | "frame" | "envelope";
  const WRITES: Record<Change, { path: string; go: () => void; row: () => typeof ROW }> = {
    hero: {
      path: "/invite/image/hero",
      go: () => pick("invite-hero"),
      row: () => ({ ...row, hero: { ...row.hero, imageUrl: NEW_HERO } }),
    },
    frame: {
      path: "/invite/frame",
      go: () => void fireEvent.click(radio(/Gala/)),
      row: () => ({ ...row, frameId: "gala" }),
    },
    envelope: {
      path: "/invite/envelope",
      go: () => void fireEvent.click(radio(/Wax seal/)),
      row: () => ({ ...row, envelopeId: "wax-seal" }),
    },
  };

  const orders = (of: readonly Change[]): Change[][] =>
    of.length < 2
      ? [[...of]]
      : of.flatMap((first) =>
          orders(of.filter((change) => change !== first)).map((rest) => [first].concat(rest)),
        );
  const cases = [["hero", "frame"] as const, ["hero", "frame", "envelope"] as const].flatMap((of) =>
    orders(of).flatMap((applied) =>
      orders(of).map((answered) => ({
        applied: applied.join(", "),
        answered: answered.join(", "),
      })),
    ),
  );

  async function overlap(applied: string, answered: string, refused?: Change) {
    const changes = applied.split(", ") as Change[];
    const requests = new Map<Change, Held>();
    for (const change of changes) WRITES[change].go();
    for (const change of changes) requests.set(change, await held(WRITES[change].path));
    const answers = new Map<Change, Response>();
    for (const change of changes) {
      if (change !== refused) row = WRITES[change].row();
      answers.set(change, change === refused ? json({ error: "no" }, 500) : json(row));
    }
    for (const change of answered.split(", ") as Change[]) {
      requests.get(change)!.respond(answers.get(change)!);
      await settle();
    }
  }

  it.each(cases)("is the newest row: applied $applied, answered $answered", async (order) => {
    await renderBuilder();
    await overlap(order.applied, order.answered);
    await expectNewestRow();
    expect(reads).toBe(2);
  });

  it.each(
    cases
      .filter(({ applied }) => applied === "hero, frame")
      .flatMap((order) => [
        { ...order, refused: "hero" as const },
        { ...order, refused: "frame" as const },
      ]),
  )("is the newest row: answered $answered, $refused refused", async (order) => {
    await renderBuilder();
    await overlap(order.applied, order.answered, order.refused);
    await expectNewestRow();
    expect(reads).toBe(2);
  });
});

describe("InviteBuilder left with writes out", () => {
  const fetcher = vi.fn(async () => row as never);
  beforeEach(() => fetcher.mockClear());

  async function leaveWithTwoOut() {
    const { unmount } = await renderBuilder();
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    fireEvent.click(radio(/Gala/));
    const frame = await held("/invite/frame");
    unmount();
    return { upload, frame };
  }

  it("has the next view read the invite itself", async () => {
    await leaveWithTwoOut();
    await ensureInviteLoaded("wed_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("leaves the newest row in the store when the answers come out of order", async () => {
    const { upload, frame } = await leaveWithTwoOut();
    const uploaded = { ...ROW, hero: { ...ROW.hero, imageUrl: NEW_HERO } };
    row = { ...uploaded, frameId: "gala" };
    frame.respond(json(row));
    await settle();
    upload.respond(json(uploaded));

    await waitFor(() => expect(reads).toBe(2));
    await waitFor(() =>
      expect(inviteAccessor("wed_1")()).toMatchObject({
        frameId: "gala",
        hero: { imageUrl: NEW_HERO },
      }),
    );
  });

  it("puts the answer of a write that was out alone in the store, with no read", async () => {
    const { unmount } = await renderBuilder();
    pick("invite-hero");
    const upload = await held("/invite/image/hero");
    unmount();
    upload.respond(json({ ...ROW, hero: { ...ROW.hero, imageUrl: NEW_HERO } }));

    await waitFor(() => expect(inviteAccessor("wed_1")()?.hero.imageUrl).toBe(NEW_HERO));
    await settle();
    expect(reads).toBe(1);
    await ensureInviteLoaded("wed_1", fetcher);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("has the next view read the invite itself when the last read fails", async () => {
    const { upload, frame } = await leaveWithTwoOut();
    nextRead = () => Promise.reject(new Error("offline"));
    frame.respond(json({ ...ROW, frameId: "gala" }));
    await settle();
    upload.respond(json(ROW));
    await waitFor(() => expect(reads).toBe(2));
    await settle();

    await ensureInviteLoaded("wed_1", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("keeps the store's row when nothing is out", async () => {
    const { unmount } = await renderBuilder();
    unmount();
    await ensureInviteLoaded("wed_1", fetcher);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
