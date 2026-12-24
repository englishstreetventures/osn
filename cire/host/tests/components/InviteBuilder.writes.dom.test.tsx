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
  default: (props: { onSave: (crop: unknown) => Promise<void>; onClose: () => void }) => (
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
import { authFetchMock, resetOrganiserMocks, toastSuccess } from "../test-support/mocks";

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

beforeEach(() => {
  row = ROW;
  writes = [];
  reads = 0;
  nextRead = null;
  authFetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (!init?.method) {
      reads += 1;
      const override = nextRead;
      nextRead = null;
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
  render(() => (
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

describe("InviteBuilder while an image uploads", () => {
  const line = () => screen.queryByText("Saving that picture…");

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

    pick("invite-hero");
    const upload = await held("/invite/image/hero");

    await waitFor(() => expectWaiting(true));
    expect(line()).toHaveAttribute("role", "status");
    expect(document.getElementById("invite-hero")).toContainElement(line());
    expect(picker("invite-story").disabled).toBe(false);

    upload.respond(json(ROW));
    await waitFor(() => expectWaiting(false));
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
    late.respond(json({ ...ROW, frameId: "gala" }));

    await waitFor(() => expect(reads).toBe(3));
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

    await waitFor(() => screen.getByText("Could not reload the invite. Try again."));
    expect(document.getElementById("invite-hero")).not.toBeNull();
    expect(heroThumbnail()).toBe(`https://api.test${HERO}&variant=card`);
    expect(title().value).toBe("A & B");
  });
});
