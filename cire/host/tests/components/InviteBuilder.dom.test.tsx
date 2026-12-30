import { derivePalette, PALETTE_PRESETS, typographyVar } from "@cire/theme";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal, Errored, flush } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
    { id: "test-premium", name: "Test Premium", tier: "premium" },
    { id: "gala", name: "Gala", tier: "free" },
  ],
  DEFAULT_FRAME_ID: "classic",
}));

vi.mock("../../src/components/ImageCropModal", () => ({
  default: (props: {
    slot: string;
    initialCrop: unknown;
    onSave: (crop: unknown) => Promise<void>;
    onReset: () => Promise<void>;
    onClose: () => void;
  }) => {
    const [refusal, setRefusal] = createSignal("");
    return (
      <div data-testid="mock-crop-modal" data-slot={props.slot}>
        <p>{refusal()}</p>
        <button
          onClick={() => {
            void props
              .onSave({ x: 0.6, y: 0, w: 0.3, h: 0.9 })
              .then(() => props.onClose())
              .catch((err: Error) => setRefusal(err.message));
          }}
        >
          mock-save
        </button>
        <button
          onClick={() => {
            void props.onReset().catch(() => {});
          }}
        >
          mock-reset
        </button>
      </div>
    );
  },
}));

import InviteBuilder, { isFrameLocked } from "../../src/components/InviteBuilder";
import type { InviteView } from "../../src/lib/dashboard-route";
import { ensureInviteLoaded, inviteAccessor } from "../../src/lib/invite-store";
import { confirmNavigation } from "../../src/lib/unsaved-guard";
import { captureDeclaredStyles } from "../test-support/declared-style";
import {
  authFetchMock,
  redirectSpy,
  resetOrganiserMocks,
  toastError,
  toastSuccess,
} from "../test-support/mocks";

const [view, setViewSignal] = createSignal<InviteView>("template");
const setView = (next: InviteView) => {
  setViewSignal(next);
  flush();
};
beforeEach(() => setView("template"));

const WEDDING = {
  weddingId: "wed_1",
  weddingSlug: "anita-ben",
  weddingName: "Anita & Ben",
  canEdit: true,
  entitlements: [],
  get view() {
    return view();
  },
  onView: (next: InviteView) => setViewSignal(next),
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const EMPTY_CUSTOMISATION = {
  frameId: "classic",
  hero: { title: null, subtitle: null, imageUrl: null },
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

function sentBody(suffix: string) {
  const call = authFetchMock.mock.calls.find((c) => String(c[0]).endsWith(suffix));
  return call ? JSON.parse(call[1].body as string) : null;
}

function lastSentBody(suffix: string) {
  const calls = authFetchMock.mock.calls.filter((c) => String(c[0]).endsWith(suffix));
  const call = calls.at(-1);
  return call ? JSON.parse(call[1].body as string) : null;
}

function visibleText(el: HTMLElement): string {
  const copy = el.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll(".sr-only")) hidden.remove();
  return copy.textContent ?? "";
}

const sectionStrip = () => screen.getByRole("tablist", { name: "Invite sections" });

async function openSection(label: string | RegExp) {
  const text = typeof label === "string" ? label : label.source.replace(/^\^/, "");
  if (text.startsWith("Design")) return setView("template");
  if (text.startsWith("Look")) return setView("style");
  if (text.startsWith("Message")) return setView("codes");
  setView("content");
  const tab = await waitFor(() => within(sectionStrip()).getByRole("tab", { name: label }));
  fireEvent.click(tab);
}

describe("InviteBuilder theme", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.restoreAllMocks();
  });

  it("seeds the font selects from the loaded theme", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        theme: { ...EMPTY_CUSTOMISATION.theme, headingFont: "georgia", bodyFont: "system-sans" },
      }),
    );
    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => {
      const heading = screen.getByLabelText("Heading font") as HTMLSelectElement;
      expect(heading.value).toBe("georgia");
    });
    const body = screen.getByLabelText("Body font") as HTMLSelectElement;
    expect(body.value).toBe("system-sans");
  });

  it("reads the invite again on reopen, and keeps the answer for the guest list", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        faqs: [],
        theme: { ...EMPTY_CUSTOMISATION.theme, headingFont: "georgia" },
      }),
    );
    const first = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() =>
      expect((screen.getByLabelText("Heading font") as HTMLSelectElement).value).toBe("georgia"),
    );
    first.unmount();
    authFetchMock.mockClear();
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        faqs: [],
        theme: { ...EMPTY_CUSTOMISATION.theme, headingFont: "cormorant" },
      }),
    );

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() =>
      expect((screen.getByLabelText("Heading font") as HTMLSelectElement).value).toBe("cormorant"),
    );
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    expect(inviteAccessor("wed_1")()?.theme.headingFont).toBe("cormorant");
  });

  it("seeds the typography selects from the loaded theme (0048)", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        theme: {
          ...EMPTY_CUSTOMISATION.theme,
          headingSize: "large",
          headingWeight: "bold",
          headingStyle: "italic",
          bodyWeight: "light",
          bodyStyle: "italic",
        },
      }),
    );
    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => {
      const size = screen.getByLabelText("Heading size") as HTMLSelectElement;
      expect(size.value).toBe("large");
    });
    expect((screen.getByLabelText("Heading weight") as HTMLSelectElement).value).toBe("bold");
    expect((screen.getByLabelText("Heading style") as HTMLSelectElement).value).toBe("italic");
    expect((screen.getByLabelText("Body weight") as HTMLSelectElement).value).toBe("light");
    expect((screen.getByLabelText("Body style") as HTMLSelectElement).value).toBe("italic");
  });

  it("PUTs the typography keys with the theme body, collapsing 'default' to null", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.change(screen.getByLabelText("Heading style"), { target: { value: "italic" } });
    fireEvent.change(screen.getByLabelText("Body weight"), { target: { value: "light" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    expect(sent.headingStyle).toBe("italic");
    expect(sent.bodyWeight).toBe("light");
    expect(sent.headingSize).toBeNull();
    expect(sent.headingWeight).toBeNull();
    expect(sent.bodyStyle).toBeNull();
  });

  it("PUTs only the theme body when only theme fields changed (font enum + scheme)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        theme: { ...EMPTY_CUSTOMISATION.theme, headingFont: "cormorant" },
      }),
    );

    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "cormorant" } });
    fireEvent.click(screen.getByLabelText("Gilt colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#112233" } });

    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const [themeUrl, themeInit] = authFetchMock.mock.calls[1];
    expect(themeUrl).toBe("https://api.test/api/organiser/weddings/wed_1/invite/theme");
    expect(themeInit.method).toBe("PUT");
    expect(sentBody("/text")).toBeNull();

    const sent = sentBody("/theme");
    expect(sent.headingFont).toBe("cormorant");
    expect(sent.paletteGilt).toBe("#112233");
    expect(sent.bodyFont).toBeNull();
    expect(sent.heroBlur).toBe(28);
    expect(sent.titleBackdropOpacity).toBe(0);
    expect(sent.titleBackdropBlur).toBe(0);
    expect(sent.paletteGround).toBeNull();
    expect(sent.paletteBloom).toBeNull();
    expect(sent.welcomeTone).toBeNull();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Invite saved"));
    expect(inviteAccessor("wed_1")()?.theme.headingFont).toBe("cormorant");
  });

  it("PUTs both halves in order when copy AND theme changed", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "Anita & Ben" } });
    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "georgia" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    expect(String(authFetchMock.mock.calls[1][0])).toMatch(/\/invite\/text$/);
    expect(String(authFetchMock.mock.calls[2][0])).toMatch(/\/invite\/theme$/);
    expect(sentBody("/text").heroTitle).toBe("Anita & Ben");
    expect(sentBody("/theme").headingFont).toBe("georgia");

    await waitFor(() =>
      expect((screen.getByText("Save invite") as HTMLButtonElement).disabled).toBe(true),
    );
    screen.getByText("All changes saved");
  });

  it("saves on Enter: a submit is default-prevented and PUTs the edited title", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "Anita & Ben" } });
    const form = screen.getByText("Save invite").closest("form")!;
    expect(fireEvent.submit(form)).toBe(false);

    await waitFor(() => expect(sentBody("/text")).not.toBeNull());
    expect(sentBody("/text").heroTitle).toBe("Anita & Ben");
  });

  it("disables Save on a clean form and shows the live dirty indicator on edit", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    const save = screen.getByText("Save invite") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    screen.getByText("All changes saved");
    fireEvent.click(save);
    expect(authFetchMock).toHaveBeenCalledTimes(1);

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    await waitFor(() => expect(save.disabled).toBe(false));
    screen.getByText("Unsaved changes");

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "" } });
    await waitFor(() => expect(save.disabled).toBe(true));
    screen.getByText("All changes saved");
  });

  it("seeds the scheme from the loaded theme and PUTs an edited seed", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        theme: {
          ...EMPTY_CUSTOMISATION.theme,
          palettePreset: "jewel",
          palette: { ...EMPTY_CUSTOMISATION.theme.palette, gilt: "#7a9e7e" },
        },
      }),
    );
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    await openSection("Welcome");

    expect(screen.getAllByText("Code Entry & Welcome").length).toBeGreaterThanOrEqual(2);
    screen.getByLabelText("Code Entry & Welcome preview");

    fireEvent.click(screen.getByLabelText("Gilt colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    expect(hex.value.toLowerCase()).toBe("#7a9e7e");
    fireEvent.input(hex, { target: { value: "#112233" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    expect(sent.paletteGilt).toBe("#112233");
    expect(sent.palettePreset).toBe("jewel");
    expect(sent.paletteGround).toBeNull();
  });

  it("adopts a preset's five colours in one click", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    await openSection(/^Hero/);

    fireEvent.click(screen.getByText("Fog"));
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    expect(sent.palettePreset).toBe("fog");
    expect(sent.paletteGround).toBeNull();

    const heroPreview = document.querySelector('[aria-label="Hero preview"]') as HTMLElement;
    await waitFor(() =>
      expect(heroPreview.style.getPropertyValue("--color-gold")).toBe(
        derivePalette(PALETTE_PRESETS.fog)["--color-gold"],
      ),
    );
  });

  it("PUTs an edited section tone (the tone lane)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    const raised = screen.getAllByText("Raised");
    expect(raised.length).toBe(4);
    fireEvent.click(raised[2]);
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    expect(sent.welcomeTone).toBe("raised");
    expect(sent.storyTone).toBeNull();
    expect(sent.detailsTone).toBeNull();
    expect(sent.heroTone).toBeNull();
  });

  it("sends no extra tone lane for the closing section", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.click(screen.getAllByText("Raised")[0]);
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody("/theme")).not.toHaveProperty("footerTone");
  });

  it("seeds the hero display sliders from the loaded customisation", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        heroDisplay: { blur: 12, titleBackdrop: { opacity: 60, blur: 8 } },
      }),
    );
    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => screen.getByText("Save invite"));
    expect((screen.getByLabelText("Hero image blur") as HTMLInputElement).value).toBe("12");
    expect((screen.getByLabelText("Title backdrop opacity") as HTMLInputElement).value).toBe("60");
    expect((screen.getByLabelText("Title backdrop blur") as HTMLInputElement).value).toBe("8");
  });

  it("PUTs the chosen hero display slider values on Save invite", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.input(screen.getByLabelText("Hero image blur"), { target: { value: "5" } });
    fireEvent.input(screen.getByLabelText("Title backdrop opacity"), { target: { value: "80" } });
    fireEvent.input(screen.getByLabelText("Title backdrop blur"), { target: { value: "10" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    expect(sent.heroBlur).toBe(5);
    expect(sent.titleBackdropOpacity).toBe(80);
    expect(sent.titleBackdropBlur).toBe(10);
  });

  it("composites the WYSIWYG hero preview live as the sliders drag (no save)", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        hero: { title: "Vera & Ravi", subtitle: null, imageUrl: "/api/invite/s/image/hero?v=1" },
      }),
    );

    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    await openSection("Hero");

    const preview = () => container.querySelector('[aria-label="Hero preview"]') as HTMLElement;
    const img = preview().querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(
      "https://api.test/api/invite/s/image/hero?v=1&variant=card",
    );
    expect(img.style.filter).toBe("blur(28px)");

    fireEvent.input(screen.getByLabelText("Hero image blur"), { target: { value: "3" } });
    await waitFor(() => expect(img.style.filter).toBe("blur(3px)"));
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("seeds a null font as 'default' and sends a cleared seed as null", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        theme: {
          ...EMPTY_CUSTOMISATION.theme,
          palette: { ...EMPTY_CUSTOMISATION.theme.palette, gilt: "#112233" },
        },
      }),
    );
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => {
      const heading = screen.getByLabelText("Heading font") as HTMLSelectElement;
      expect(heading.value).toBe("default");
    });

    const clears = screen.getAllByText("Use default");
    fireEvent.click(clears[0]);

    fireEvent.click(screen.getByText("Save invite"));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    expect(sent.paletteGilt).toBeNull();
    expect(sent.headingFont).toBeNull();
  });

  it("updates the live hero preview's CSS vars as a colour picker changes (no save needed)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    const { container } = render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => screen.getByText("Save invite"));
    await openSection(/^Hero/);

    const heroPreview = () =>
      container.querySelector('[aria-label="Hero preview"]') as HTMLElement | null;
    await waitFor(() => expect(heroPreview()).not.toBeNull());
    expect(heroPreview()!.style.getPropertyValue("--color-gold")).toBe(
      derivePalette(PALETTE_PRESETS.evergreen)["--color-gold"],
    );

    fireEvent.click(screen.getByLabelText("Gilt colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#112233" } });

    await waitFor(() =>
      expect(heroPreview()!.style.getPropertyValue("--color-gold")).toBe(
        derivePalette({ ...PALETTE_PRESETS.evergreen, gilt: "#112233" })["--color-gold"],
      ),
    );
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("updates the live previews' typography vars as a select changes (no save needed)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    const styles = captureDeclaredStyles();
    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    await openSection(/^Hero/);

    const heroPreview = () =>
      container.querySelector('[aria-label="Hero preview"]') as HTMLElement | null;
    await waitFor(() => expect(heroPreview()).not.toBeNull());
    expect(heroPreview()!.style.getPropertyValue("--invite-heading-weight")).toBe("");

    fireEvent.change(screen.getByLabelText("Heading weight"), { target: { value: "bold" } });
    await waitFor(() =>
      expect(heroPreview()!.style.getPropertyValue("--invite-heading-weight")).toBe("700"),
    );
    const schemePreview = container.querySelector(
      '[aria-label="Colour scheme preview"]',
    ) as HTMLElement;
    expect(schemePreview.style.getPropertyValue("--invite-heading-weight")).toBe("700");
    const schemeHeading = within(schemePreview).getByText("Your Events");
    expect(styles.of(schemeHeading)["font-weight"]).toBe(typographyVar("headingWeight"));
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the live section previews with the live copy buffers", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    await openSection(/^Our story/);
    screen.getByLabelText("Our Story preview");

    await openSection("Welcome");
    screen.getByLabelText("Code Entry & Welcome preview");

    await openSection("Events");
    const events = screen.getByLabelText("Events Section preview");
    expect(events.textContent).toContain("Your Events");

    fireEvent.input(screen.getByLabelText("Events heading"), {
      target: { value: "The Festivities" },
    });
    await waitFor(() => expect(events.textContent).toContain("The Festivities"));
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports which seeds it adjusted for a self-defeating scheme", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        theme: {
          ...EMPTY_CUSTOMISATION.theme,
          palette: {
            ...EMPTY_CUSTOMISATION.theme.palette,
            ground: "#999999",
            card: "#999999",
            ink: "#888888",
          },
        },
      }),
    );

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    const notice = await waitFor(() => screen.getByText(/Adjusted to stay readable/));
    expect(notice.textContent).toContain("ink");
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    await waitFor(() =>
      expect((screen.getByText("Save invite") as HTMLButtonElement).disabled).toBe(false),
    );

    for (let i = 0; i < 3; i++) fireEvent.click(screen.getAllByText("Use default")[0]);
    await waitFor(() => expect(screen.queryByText(/Adjusted to stay readable/)).toBeNull());
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports no adjustment for the built-in scheme", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    expect(screen.queryByText(/Adjusted to stay readable/)).toBeNull();
  });

  it("surfaces a server validation error from the theme half (bad colour rejected)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json({ error: "Invalid colour or font" }, 400));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "georgia" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(screen.getByText("Invalid colour or font")).toBeTruthy());
  });

  it("stops before the theme PUT when the text half fails, surfacing its error", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json({ error: "Missing or invalid fields" }, 400));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "georgia" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(screen.getByText("Missing or invalid fields")).toBeTruthy());
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(sentBody("/theme")).toBeNull();
  });

  it("after a saved text half and a failed theme half, the retry sends only the theme", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json({ error: "Theme save broke" }, 500));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "georgia" } });
    const save = screen.getByText("Save invite") as HTMLButtonElement;
    fireEvent.click(save);

    await waitFor(() => expect(screen.getByText("Theme save broke")).toBeTruthy());
    expect(authFetchMock).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(save.disabled).toBe(false));

    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    fireEvent.click(save);

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(4));
    expect(String(authFetchMock.mock.calls[3][0])).toMatch(/\/invite\/theme$/);
    expect(lastSentBody("/theme")).toMatchObject({ headingFont: "georgia" });
    await waitFor(() => expect(save.disabled).toBe(true));
  });

  it("seeds the invite message field and sends it on Save invite (text half only)", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ ...EMPTY_CUSTOMISATION, inviteMessage: "See you in Goa!" }),
    );
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);

    const field = (await waitFor(() =>
      screen.getByLabelText("Invite message (optional)"),
    )) as HTMLTextAreaElement;
    expect(field.value).toBe("See you in Goa!");

    fireEvent.input(field, { target: { value: "Come celebrate with us!" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const [url, init] = authFetchMock.mock.calls[1];
    expect(url).toBe("https://api.test/api/organiser/weddings/wed_1/invite/text");
    expect(init.method).toBe("PUT");
    expect(sentBody("/text").inviteMessage).toBe("Come celebrate with us!");
    expect(sentBody("/theme")).toBeNull();
  });

  it("seeds the events-section header + welcome greeting fields and sends them on Save invite", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        details: { eyebrow: "Join Us", heading: "The Festivities" },
        welcome: { message: "So happy you're here!" },
      }),
    );
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);

    const eyebrow = (await waitFor(() =>
      screen.getByLabelText("Events eyebrow"),
    )) as HTMLInputElement;
    expect(eyebrow.value).toBe("Join Us");
    expect((screen.getByLabelText("Events heading") as HTMLInputElement).value).toBe(
      "The Festivities",
    );
    expect((screen.getByLabelText("Welcome greeting") as HTMLInputElement).value).toBe(
      "So happy you're here!",
    );

    fireEvent.input(eyebrow, { target: { value: "Celebrate!" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/text");
    expect(sent.detailsEyebrow).toBe("Celebrate!");
    expect(sent.detailsHeading).toBe("The Festivities");
    expect(sent.welcomeMessage).toBe("So happy you're here!");
  });

  it("sends each field's edit under that field's own key", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.change(screen.getByLabelText("Body font"), { target: { value: "georgia" } });
    fireEvent.change(screen.getByLabelText("Heading size"), { target: { value: "large" } });
    fireEvent.change(screen.getByLabelText("Body style"), { target: { value: "italic" } });
    for (const [label, value] of [
      ["Subtitle", "We're getting married"],
      ["Eyebrow", "How we met"],
      ["Heading", "Our story"],
      ["Story", "We met at a wedding."],
      ["Welcome greeting", "Welcome, friends"],
    ] as const) {
      fireEvent.input(screen.getByLabelText(label), { target: { value } });
    }
    const raised = screen.getAllByText("Raised");
    fireEvent.click(raised[1]!);
    fireEvent.click(raised[3]!);
    flush();
    const story = within(document.getElementById("invite-story")!);
    expect(
      ["Page", "Card", "Raised"].map((tone) =>
        story.getByText(tone).closest("button")!.getAttribute("aria-pressed"),
      ),
    ).toEqual(["false", "false", "true"]);
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    expect(sentBody("/text")).toMatchObject({
      heroSubtitle: "We're getting married",
      storyEyebrow: "How we met",
      storyHeading: "Our story",
      storyBody: "We met at a wedding.",
      welcomeMessage: "Welcome, friends",
      heroTitle: null,
      detailsEyebrow: null,
    });
    expect(sentBody("/theme")).toMatchObject({
      headingFont: null,
      bodyFont: "georgia",
      headingSize: "large",
      headingWeight: null,
      bodyStyle: "italic",
      heroTone: null,
      storyTone: "raised",
      welcomeTone: null,
      detailsTone: "raised",
    });
  });

  it("puts every section back to its defaults on Reset section", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        hero: { title: "Anita & Ben", subtitle: "Are getting married", imageUrl: null },
        story: {
          eyebrow: "How we met",
          heading: "Our story",
          body: "At a wedding.",
          imageUrl: null,
        },
        details: { eyebrow: "Join Us", heading: "The Festivities" },
        welcome: { message: "So happy you're here!" },
        theme: {
          ...EMPTY_CUSTOMISATION.theme,
          headingFont: "georgia",
          bodyFont: "system-sans",
          headingSize: "large",
          headingWeight: "bold",
          headingStyle: "italic",
          bodyWeight: "light",
          bodyStyle: "italic",
          palettePreset: "jewel",
          palette: { ...EMPTY_CUSTOMISATION.theme.palette, ground: "#f4efe6" },
          tones: { hero: "raised", story: "raised", details: "raised", welcome: "raised" },
        },
      }),
    );
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    for (const id of [
      "invite-look",
      "invite-hero",
      "invite-story",
      "invite-welcome",
      "invite-events",
    ]) {
      fireEvent.click(
        within(document.getElementById(id)!).getByRole("button", {
          name: "Reset section",
          hidden: true,
        }),
      );
    }
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    expect(sentBody("/text")).toMatchObject({
      heroTitle: null,
      heroSubtitle: null,
      storyEyebrow: null,
      storyHeading: null,
      storyBody: null,
      welcomeMessage: null,
      detailsEyebrow: null,
      detailsHeading: null,
    });
    expect(sentBody("/theme")).toMatchObject({
      headingFont: null,
      bodyFont: null,
      headingSize: null,
      headingWeight: null,
      headingStyle: null,
      bodyWeight: null,
      bodyStyle: null,
      palettePreset: null,
      paletteGround: null,
      heroTone: null,
      storyTone: null,
      welcomeTone: null,
      detailsTone: null,
    });
  });

  it("asks before the page is left only while the invite has unsaved changes", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    fireEvent.input(screen.getByLabelText("Subtitle"), { target: { value: "Save the date" } });
    flush();
    expect(leave()).toBe(true);
  });

  it("tolerates a payload without details/welcome copy (older API) — fields seed empty", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);

    const eyebrow = (await waitFor(() =>
      screen.getByLabelText("Events eyebrow"),
    )) as HTMLInputElement;
    expect(eyebrow.value).toBe("");
    expect((screen.getByLabelText("Welcome greeting") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Closing note (optional)") as HTMLTextAreaElement).value).toBe(
      "",
    );
  });

  it("seeds the footer note and sends it on Save invite", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ ...EMPTY_CUSTOMISATION, footer: { message: "No boxed gifts please" } }),
    );
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);

    const note = (await waitFor(() =>
      screen.getByLabelText("Closing note (optional)"),
    )) as HTMLTextAreaElement;
    expect(note.value).toBe("No boxed gifts please");

    fireEvent.input(note, { target: { value: "Looking forward to celebrating with you" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody("/text").footerMessage).toBe("Looking forward to celebrating with you");
    expect(sentBody("/theme")).toBeNull();
  });

  it("clears the footer note to null when the organiser empties the field", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ ...EMPTY_CUSTOMISATION, footer: { message: "No boxed gifts please" } }),
    );
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);

    const note = (await waitFor(() =>
      screen.getByLabelText("Closing note (optional)"),
    )) as HTMLTextAreaElement;
    fireEvent.input(note, { target: { value: "" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody("/text").footerMessage).toBeNull();
  });
});

describe("InviteBuilder section states", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.restoreAllMocks();
  });

  const cards = (container: HTMLElement) =>
    [...container.querySelectorAll("fieldset[data-state]")] as HTMLElement[];
  const statusIn = (card: HTMLElement) =>
    card.querySelector<HTMLOutputElement>("output[data-section-status]")!;

  it("marks hero, story, FAQ and footer 'Hidden — empty' for a blank invite", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    const { container } = render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => expect(cards(container)).toHaveLength(4));
    const [hero, story, faq, footer] = cards(container);
    for (const card of [hero, story, faq, footer]) expect(card.dataset.state).toBe("empty");
    setView("content");
    await waitFor(() => within(sectionStrip()).getByRole("tab", { name: "Hero (hidden — empty)" }));
    expect(visibleText(hero)).not.toContain("Hidden — empty");
    expect(within(hero).getByLabelText("Show on the invite")).toBeInTheDocument();
    expect(statusIn(hero).textContent).toBe("Hidden — empty");
    expect(statusIn(hero).classList.contains("sr-only")).toBe(true);
  });

  it("marks a section 'Shown' when its content is present", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        hero: { title: "Vera & Ravi", subtitle: null, imageUrl: null },
        story: { eyebrow: null, heading: "How It Began", body: null, imageUrl: null },
        footer: { message: "No boxed gifts please" },
        faqs: [{ id: "faq_1", question: "Is there parking?", answer: "Yes." }],
      }),
    );
    const { container } = render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => expect(cards(container)).toHaveLength(4));
    const [hero, story, faq, footer] = cards(container);
    for (const card of [hero, story, faq, footer]) expect(card.dataset.state).toBe("shown");
  });

  it("flips the hero to 'Shown' live as the organiser types a title", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    const { container } = render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => expect(cards(container)).toHaveLength(4));
    expect(cards(container)[0].dataset.state).toBe("empty");
    const region = statusIn(cards(container)[0]);
    expect(region.textContent).toBe("Hidden — empty");

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });

    await waitFor(() => expect(cards(container)[0].dataset.state).toBe("shown"));
    expect(statusIn(cards(container)[0])).toBe(region);
    expect(region.textContent).toBe("Shown");
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "   " } });
    await waitFor(() => expect(cards(container)[0].dataset.state).toBe("empty"));
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("marks the footer 'Shown' from an image alone, with no note typed", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        footer: {
          message: null,
          imageUrl: "/api/organiser/weddings/wed_1/invite/image/footer?v=1",
        },
      }),
    );
    const { container } = render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => expect(cards(container)).toHaveLength(4));
    expect(cards(container)[3].dataset.state).toBe("shown");
    expect((screen.getByLabelText("Closing note (optional)") as HTMLTextAreaElement).value).toBe(
      "",
    );
  });

  it("loads the closing image thumbnail at the previews' URL, credentialed", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        footer: {
          message: null,
          imageUrl: "/api/organiser/weddings/wed_1/invite/image/footer?v=1",
        },
      }),
    );
    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    const src =
      "https://api.test/api/organiser/weddings/wed_1/invite/image/footer?v=1&variant=card";

    await waitFor(() => expect(container.querySelector(`img[src="${src}"]`)).not.toBeNull());
    const loads = container.querySelectorAll<HTMLImageElement>('img[src*="/image/footer"]');
    for (const img of loads) {
      expect(img.getAttribute("src")).toBe(src);
      expect(img.hasAttribute("crossorigin")).toBe(false);
    }
  });

  it("flips the footer live, and whitespace-only stays hidden", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    const { container } = render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => expect(cards(container)).toHaveLength(4));
    const footer = () => cards(container)[3];
    expect(footer().dataset.state).toBe("empty");

    const field = screen.getByLabelText("Closing note (optional)");
    fireEvent.input(field, { target: { value: "Looking forward to celebrating with you" } });
    await waitFor(() => expect(footer().dataset.state).toBe("shown"));

    fireEvent.input(field, { target: { value: "   " } });
    await waitFor(() => expect(footer().dataset.state).toBe("empty"));
  });
});

describe("isFrameLocked", () => {
  it("never locks a free frame", () => {
    expect(isFrameLocked("free", [])).toBe(false);
  });

  it("locks a premium frame without the entitlement", () => {
    expect(isFrameLocked("premium", [])).toBe(true);
    expect(isFrameLocked("premium", ["vendors"])).toBe(true);
  });

  it("unlocks a premium frame with premium_templates", () => {
    expect(isFrameLocked("premium", ["premium_templates"])).toBe(false);
  });
});

describe("frame selector", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.restoreAllMocks();
  });

  it("renders a card per catalog frame with the active one marked", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    expect(classic.getAttribute("aria-checked")).toBe("true");
  });

  it("clicking the current frame does not save", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    fireEvent.click(classic);

    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/frame"))).toBe(false);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("clicking the classic frame with missing frameId does not save", async () => {
    const { frameId: _omitted, ...customisationWithoutFrameId } = EMPTY_CUSTOMISATION;
    authFetchMock.mockResolvedValueOnce(json(customisationWithoutFrameId));

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    fireEvent.click(classic);

    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/frame"))).toBe(false);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("selecting a different frame PUTs and updates the builder", async () => {
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, frameId: "other" }));
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, frameId: "classic" }));

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    expect(classic.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(classic);

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody("/frame")).toEqual({ frameId: "classic" });
    await waitFor(() => expect(classic.getAttribute("aria-checked")).toBe("true"));
  });

  it("shows a 'Preview live' link per unlocked card, outside the radio control", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));

    const links = screen.getAllByRole("link", { name: /^Preview live/ });
    expect(links.length).toBe(2);

    const galaLink = links.find((l) => l.getAttribute("href")?.includes("frame=gala"));
    expect(galaLink).toBeDefined();
    expect(galaLink!.getAttribute("target")).toBe("_blank");
    expect(galaLink!.getAttribute("rel")).toBe("noopener noreferrer");
    expect(galaLink).toHaveAccessibleName("Preview live Gala (opens in a new tab)");
    expect(galaLink!.getAttribute("href")).toBe(
      "http://localhost:4321/cire/invite?slug=anita-ben&frame=gala",
    );

    const radio = screen.getByRole("radio", { name: /Gala/ });
    expect(radio.contains(galaLink!)).toBe(false);

    galaLink!.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(galaLink!);
    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/frame"))).toBe(false);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("re-shapes the live preview when the frame changes, not just the radio card", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, frameId: "gala" }));

    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() =>
      expect(screen.getAllByLabelText("Invite preview").length).toBeGreaterThan(0),
    );
    const pane = () => screen.getAllByLabelText("Invite preview")[0]!;
    expect(pane().querySelector("hr")).toBeNull();
    expect(pane().querySelector(".m-4")).toBeNull();
    expect(screen.getAllByTestId("preview-frame")[0]!.textContent).toContain("Classic");

    fireEvent.click(screen.getByRole("radio", { name: /Gala/ }));

    await waitFor(() =>
      expect(screen.getAllByTestId("preview-frame")[0]!.textContent).toContain("Gala"),
    );
    expect(pane().querySelector(".text-left")).toBeTruthy();
    expect(pane().querySelector("hr")).toBeTruthy();
    expect(pane().querySelector(".m-4")).toBeTruthy();
  });

  it("a failed frame save keeps the current selection and toasts the error", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json({}, 500));

    render(() => <InviteBuilder {...WEDDING} />);

    const gala = await waitFor(() => screen.getByRole("radio", { name: /Gala/ }));
    fireEvent.click(gala);

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not update the frame"));
    expect(screen.getByRole("radio", { name: /Classic/ }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(gala.getAttribute("aria-checked")).toBe("false");
  });

  it("ArrowRight lands on the locked card (perceivable, unselectable); the next step selects gala", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, frameId: "gala" }));

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    const premium = screen.getByRole("radio", { name: /Test Premium/ });
    expect(premium.getAttribute("aria-disabled")).toBe("true");

    fireEvent.keyDown(classic, { key: "ArrowRight" });
    await waitFor(() => expect(document.activeElement).toBe(premium));
    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/frame"))).toBe(false);

    fireEvent.keyDown(premium, { key: "ArrowRight" });
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody("/frame")).toEqual({ frameId: "gala" });

    const gala = screen.getByRole("radio", { name: /Gala/ });
    await waitFor(() => expect(document.activeElement).toBe(gala));
  });

  it("clicking a locked frame is a no-op (server-enforced; the card only signals)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);

    const premium = await waitFor(() => screen.getByRole("radio", { name: /Test Premium/ }));
    fireEvent.click(premium);

    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/frame"))).toBe(false);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("Home and End jump to the first and last unlocked cards", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, frameId: "gala" }));
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, frameId: "classic" }));

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    fireEvent.keyDown(classic, { key: "End" });

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody("/frame")).toEqual({ frameId: "gala" });

    const gala = screen.getByRole("radio", { name: /Gala/ });
    await waitFor(() => expect(document.activeElement).toBe(gala));
    await waitFor(() => expect(gala.getAttribute("aria-checked")).toBe("true"));
    await waitFor(() => expect(gala.getAttribute("aria-disabled")).not.toBe("true"));

    fireEvent.keyDown(gala, { key: "Home" });

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    expect(lastSentBody("/frame")).toEqual({ frameId: "classic" });
    await waitFor(() => expect(document.activeElement).toBe(classic));
  });

  it("keeps exactly one card at tabindex 0, moving with keyboard nav", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, frameId: "gala" }));

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    const radios = screen.getAllByRole("radio");
    expect(radios.length).toBe(3);

    const tabbable = () => radios.filter((r) => r.getAttribute("tabindex") === "0");
    expect(tabbable()).toEqual([classic]);

    fireEvent.keyDown(classic, { key: "ArrowRight" });
    const premium = screen.getByRole("radio", { name: /Test Premium/ });
    await waitFor(() => expect(tabbable()).toEqual([premium]));

    fireEvent.keyDown(premium, { key: "ArrowRight" });
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const gala = screen.getByRole("radio", { name: /Gala/ });
    await waitFor(() => expect(tabbable()).toEqual([gala]));
    expect(tabbable().length).toBe(1);
  });
});

describe("InviteBuilder hero phone crop (migration 0046)", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.restoreAllMocks();
  });

  const WITH_IMAGES = {
    ...EMPTY_CUSTOMISATION,
    hero: {
      title: null,
      subtitle: null,
      imageUrl: "/api/organiser/weddings/wed_1/invite/image/hero?v=1",
      imageCrop: null,
      imageCropMobile: null,
    },
    story: {
      eyebrow: null,
      heading: null,
      body: null,
      imageUrl: "/api/organiser/weddings/wed_1/invite/image/story?v=1",
      imageCrop: null,
    },
  };

  it("offers 'Phone crop' on the hero image only (the story renders at one aspect)", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES));
    render(() => <InviteBuilder {...WEDDING} />);

    await openSection("Hero");
    await waitFor(() => screen.getByRole("button", { name: "Phone crop" }));
    expect(screen.getAllByRole("button", { name: "Crop" }).length).toBe(1);
    expect(screen.getAllByRole("button", { name: "Phone crop" }).length).toBe(1);

    await openSection("Our story");
    await waitFor(() => screen.getByRole("button", { name: "Crop" }));
    expect(screen.queryByRole("button", { name: "Phone crop" })).toBeNull();
  });

  it("a phone-crop save names the phone and the photo it was drawn on", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES));
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES));

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Phone crop" })));
    const modal = await waitFor(() => screen.getByTestId("mock-crop-modal"));
    expect(modal.getAttribute("data-slot")).toBe("hero-mobile");

    fireEvent.click(screen.getByRole("button", { name: "mock-save" }));
    await waitFor(() =>
      expect(sentBody("/image/hero/crop")).toEqual({
        crop: { x: 0.6, y: 0, w: 0.3, h: 0.9 },
        screen: "mobile",
        imageVersion: "1",
      }),
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Phone crop saved"));
  });

  it("a plain crop save names the photo it was drawn on, and no screen", async () => {
    const crop = { x: 0.6, y: 0, w: 0.3, h: 0.9 };
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES));
    authFetchMock.mockResolvedValueOnce(
      json({ ...WITH_IMAGES, hero: { ...WITH_IMAGES.hero, imageCrop: crop } }),
    );

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    const cropButtons = await waitFor(() => screen.getAllByRole("button", { name: "Crop" }));
    fireEvent.click(cropButtons[0]);
    const modal = await waitFor(() => screen.getByTestId("mock-crop-modal"));
    expect(modal.getAttribute("data-slot")).toBe("hero");

    fireEvent.click(screen.getByRole("button", { name: "mock-save" }));
    await waitFor(() =>
      expect(sentBody("/image/hero/crop")).toEqual({
        crop: { x: 0.6, y: 0, w: 0.3, h: 0.9 },
        imageVersion: "1",
      }),
    );
    await waitFor(() => expect(inviteAccessor("wed_1")()?.hero.imageCrop).toEqual(crop));
  });

  it.each([
    [
      "a refused crop save",
      "Invalid crop",
      () => authFetchMock.mockResolvedValueOnce(json({ error: "Invalid crop" }, 400)),
    ],
    [
      "a crop save nothing answers",
      "offline",
      () => authFetchMock.mockRejectedValueOnce(new Error("offline")),
    ],
  ])(
    "hands the reason of %s to the modal, keeping the crop and the session",
    async (_, reason, fail) => {
      authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES));
      fail();

      render(() => <InviteBuilder {...WEDDING} />);
      await openSection("Hero");
      const cropButtons = await waitFor(() => screen.getAllByRole("button", { name: "Crop" }));
      fireEvent.click(cropButtons[0]);
      await waitFor(() => screen.getByTestId("mock-crop-modal"));
      fireEvent.click(screen.getByRole("button", { name: "mock-save" }));

      await waitFor(() => screen.getByText(reason));
      expect(toastSuccess).not.toHaveBeenCalled();
      expect(redirectSpy).not.toHaveBeenCalled();
      expect(inviteAccessor("wed_1")()?.hero.imageCrop).toBeNull();
    },
  );

  it("crop reset PUTs an explicit null — desktop and phone nouns both toast", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES));
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES));
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES));

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    const cropButtons = await waitFor(() => screen.getAllByRole("button", { name: "Crop" }));
    fireEvent.click(cropButtons[0]);
    await waitFor(() => screen.getByTestId("mock-crop-modal"));
    fireEvent.click(screen.getByRole("button", { name: "mock-reset" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Crop reset"));
    expect(lastSentBody("/image/hero/crop")).toEqual({ crop: null, imageVersion: "1" });

    fireEvent.click(screen.getByRole("button", { name: "Phone crop" }));
    const modal = await waitFor(() => screen.getByTestId("mock-crop-modal"));
    expect(modal.getAttribute("data-slot")).toBe("hero-mobile");
    fireEvent.click(screen.getByRole("button", { name: "mock-reset" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Phone crop reset"));
    expect(lastSentBody("/image/hero/crop")).toEqual({
      crop: null,
      screen: "mobile",
      imageVersion: "1",
    });
  });

  it("shows the phone framing in the hero preview via the device toggle", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...WITH_IMAGES,
        hero: { ...WITH_IMAGES.hero, imageCropMobile: { x: 0.6, y: 0, w: 0.3, h: 0.9 } },
      }),
    );
    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    await openSection("Hero");

    const preview = () => container.querySelector('[aria-label="Hero preview"]') as HTMLElement;
    const toggles = screen.getAllByRole("group", { name: "Preview device" });
    expect(toggles.length).toBeGreaterThanOrEqual(1);
    const phoneButtons = screen.getAllByRole("button", { name: "Phone" });
    const desktop = within(toggles[0]!).getByRole("button", { name: "Desktop" });
    const phone = within(toggles[0]!).getByRole("button", { name: "Phone" });
    expect([desktop, phone].map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    fireEvent.click(phoneButtons[0]);
    expect([desktop, phone].map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true"]);

    await waitFor(() => {
      const cropLayer = preview().querySelector("div[style*='background-size']");
      expect(cropLayer).not.toBeNull();
    });
  });

  it("renders the phone thumbnail only when a phone crop is saved", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({
        ...WITH_IMAGES,
        hero: { ...WITH_IMAGES.hero, imageCropMobile: { x: 0.6, y: 0, w: 0.3, h: 0.9 } },
      }),
    );
    const first = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() =>
      expect(screen.getByLabelText("Hero background image (phone crop)")).toBeTruthy(),
    );
    first.unmount();
    resetOrganiserMocks();

    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES));
    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");
    await waitFor(() => screen.getByRole("button", { name: "Phone crop" }));
    expect(screen.queryByLabelText("Hero background image (phone crop)")).toBeNull();
  });
});

describe("InviteBuilder UX guards", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.unstubAllGlobals();
  });

  const WITH_HERO_IMAGE = {
    ...EMPTY_CUSTOMISATION,
    hero: {
      title: null,
      subtitle: null,
      imageUrl: "/api/organiser/weddings/wed_1/invite/image/hero?v=1",
      imageCrop: null,
    },
  };

  it("shows a live character counter on capped notes, enforced at the input", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    render(() => <InviteBuilder {...WEDDING} />);

    const note = (await waitFor(() =>
      screen.getByLabelText("Closing note (optional)"),
    )) as HTMLTextAreaElement;
    screen.getByText("0/300");
    fireEvent.input(note, { target: { value: "No boxed gifts" } });
    await waitFor(() => screen.getByText("14/300"));
    expect(note.getAttribute("maxlength")).toBe("300");
  });

  it("asks before removing an image and skips the DELETE when declined", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_HERO_IMAGE));
    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    const remove = await waitFor(() => screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(remove);

    expect(confirmSpy).toHaveBeenCalled();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("removes the image after an accepted confirm", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_HERO_IMAGE));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Remove" })));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const [url, init] = authFetchMock.mock.calls[1];
    expect(String(url)).toMatch(/\/invite\/image\/hero$/);
    expect(init.method).toBe("DELETE");
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Image removed"));
    await waitFor(() => expect(inviteAccessor("wed_1")()?.hero.imageUrl).toBeNull());
  });

  it("surfaces an upload failure inside its own section, not the save bar", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json({ error: "Image too large (max 5 MB)" }, 413));

    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    const input = container.querySelector('#invite-hero input[type="file"]') as HTMLInputElement;
    const file = new File(["x"], "hero.jpg", { type: "image/jpeg" });
    Object.defineProperty(input, "files", { value: [file] });
    fireEvent.change(input);

    const alert = await waitFor(() => screen.getByText("Image too large (max 5 MB)"));
    expect(document.getElementById("invite-hero")!.contains(alert)).toBe(true);
  });

  it("says the invite could not load, in place of the builder, when the first read fails", async () => {
    let answer: (response: Response) => void = () => {};
    authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    render(() => <InviteBuilder {...WEDDING} />);
    expect(screen.getByText("Loading invite…")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    answer(json({ error: "boom" }, 500));
    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(alert.textContent).toContain("Could not load the invite. Is the API running?");
    expect(screen.queryByText("Save invite")).toBeNull();
    expect(screen.queryByText("Loading invite…")).toBeNull();
  });

  it("sends a signed-out organiser to sign in from the first read", async () => {
    authFetchMock.mockRejectedValueOnce(new Error("AuthExpiredError"));
    render(() => (
      <Errored fallback={null}>
        <InviteBuilder {...WEDDING} />
      </Errored>
    ));
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(inviteAccessor("wed_1")()).toBeNull();
  });

  it.each([
    ["never arrives", () => Promise.reject(new Error("offline"))],
    ["is not JSON", () => Promise.resolve(new Response("<html>", { status: 200 }))],
  ])("hands the page to its error boundary when the first read %s", async (_, read) => {
    authFetchMock.mockImplementationOnce(read);
    render(() => (
      <Errored fallback={<p>caught</p>}>
        <InviteBuilder {...WEDDING} />
      </Errored>
    ));
    await waitFor(() => expect(screen.getByText("caught")).toBeInTheDocument());
    expect(screen.queryByText("Save invite")).toBeNull();
    expect(inviteAccessor("wed_1")()).toBeNull();
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("stops anyone drawing the cached invite once its read is refused", async () => {
    await ensureInviteLoaded("wed_1", async () => ({ ...EMPTY_CUSTOMISATION, faqs: [] }) as never);
    authFetchMock.mockResolvedValueOnce(json({ error: "Forbidden" }, 403));

    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(inviteAccessor("wed_1")()).toBeNull());
  });

  const HERO_LINK = "/api/invite/anita-ben/image/hero?v=abc";
  const UPLOADED = {
    ...EMPTY_CUSTOMISATION,
    hero: { title: null, subtitle: null, imageUrl: HERO_LINK, imageCrop: null },
  };
  const OLDER_ANSWER = { slot: "hero", imageUrl: HERO_LINK };

  async function uploadHeroOverUnsavedTitle() {
    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    await waitFor(() => screen.getByText("Unsaved changes"));
    const input = container.querySelector('#invite-hero input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["x"], "hero.jpg", { type: "image/jpeg" })],
    });
    fireEvent.change(input);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Hero image updated"));
  }

  const heroThumbnail = () =>
    document.querySelector<HTMLImageElement>("#invite-hero img")?.getAttribute("src");

  function expectUploadShownAndTitleKept() {
    expect(heroThumbnail()).toBe(`https://api.test${HERO_LINK}&variant=card`);
    expect((screen.getByLabelText("Couple title") as HTMLInputElement).value).toBe("A & B");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  }

  it("shows an uploaded image from the upload's own answer, in one request", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(UPLOADED));

    await uploadHeroOverUnsavedTitle();

    await waitFor(expectUploadShownAndTitleKept);
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(inviteAccessor("wed_1")()?.hero.imageUrl).toBe(HERO_LINK);
  });

  it.each([
    ["names the slot and link alone", () => json(OLDER_ANSWER)],
    ["is not JSON", () => new Response("<html>", { status: 200 })],
  ])("reloads the invite when the upload's answer %s", async (_, answer) => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(answer());
    authFetchMock.mockResolvedValueOnce(json(UPLOADED));

    await uploadHeroOverUnsavedTitle();

    await waitFor(expectUploadShownAndTitleKept);
    expect(authFetchMock).toHaveBeenCalledTimes(3);
    expect(String(authFetchMock.mock.calls[2]![0])).toBe(
      "https://api.test/api/organiser/weddings/wed_1/invite",
    );
  });

  it("keeps the builder when the reload after an upload fails, and says so in the save bar", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(OLDER_ANSWER));
    authFetchMock.mockResolvedValueOnce(json({ error: "boom" }, 500));
    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    expect(screen.queryByText("Could not load the invite. Is the API running?")).toBeNull();

    const input = container.querySelector('#invite-hero input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["x"], "hero.jpg", { type: "image/jpeg" })],
    });
    fireEvent.change(input);

    await waitFor(() =>
      expect(
        screen.getByText("Could not reload the invite. Reload the page to see what was saved."),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("Save invite")).toBeInTheDocument();
    expect(document.getElementById("invite-hero")).not.toBeNull();
    expect(inviteAccessor("wed_1")()).toBeNull();
  });

  it("wires the dirty state into the navigation guard across its lifecycle", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);

    const { unmount } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    expect(confirmNavigation()).toBe(true);
    expect(confirmSpy).not.toHaveBeenCalled();

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    await waitFor(() => screen.getByText("Unsaved changes"));
    expect(confirmNavigation()).toBe(false);
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Save invite"));
    await waitFor(() => screen.getByText("All changes saved"));
    expect(confirmNavigation()).toBe(true);
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "X" } });
    await waitFor(() => screen.getByText("Unsaved changes"));
    unmount();
    expect(confirmNavigation()).toBe(true);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps a dirty draft through a move to another Invite view, and asks for anywhere else", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);
    setView("content");
    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    await waitFor(() => screen.getByText("Unsaved changes"));

    const to = (module: "invite" | "guests", sub: string, weddingId = WEDDING.weddingId) =>
      ({ view: "weddings", weddingId, module, sub }) as const;
    expect(
      confirmNavigation({
        next: { view: "security", weddingId: null, module: "invite", sub: "template" },
      }),
    ).toBe(false);
    confirmSpy.mockClear();
    for (const sub of ["template", "style", "codes"]) {
      expect(confirmNavigation({ next: to("invite", sub) })).toBe(true);
    }
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(confirmNavigation({ next: to("guests", "list") })).toBe(false);
    expect(confirmNavigation({ next: to("invite", "style", "wed_2") })).toBe(false);
    expect(confirmSpy).toHaveBeenCalledTimes(2);
  });

  it("says an upload failed when nothing better is known, and drops that error when a retry starts", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockRejectedValueOnce("offline");
    let answer!: (res: Response) => void;
    authFetchMock.mockReturnValueOnce(new Promise<Response>((done) => (answer = done)));

    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    const input = container.querySelector('#invite-hero input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["x"], "hero.jpg", { type: "image/jpeg" })],
    });
    fireEvent.change(input);
    const alert = await waitFor(() => screen.getByText("Upload failed."));
    expect(document.getElementById("invite-hero")!.contains(alert)).toBe(true);

    fireEvent.change(input);
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByText("Upload failed.")).toBeNull());
    answer(json({ error: "Image too large (max 5 MB)" }, 413));
    await waitFor(() => screen.getByText("Image too large (max 5 MB)"));
  });

  it("says a remove failed when nothing better is known, and drops that error when a retry starts", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_HERO_IMAGE));
    authFetchMock.mockRejectedValueOnce("offline");
    let answer!: (res: Response) => void;
    authFetchMock.mockReturnValueOnce(new Promise<Response>((done) => (answer = done)));
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Remove" })));
    const alert = await waitFor(() => screen.getByText("Remove failed."));
    expect(document.getElementById("invite-hero")!.contains(alert)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByText("Remove failed.")).toBeNull());
    answer(json({ error: "Remove failed upstream" }, 500));
    await waitFor(() => screen.getByText("Remove failed upstream"));
  });

  it("surfaces a remove failure inside its own section, not the save bar", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_HERO_IMAGE));
    authFetchMock.mockResolvedValueOnce(json({ error: "Remove failed upstream" }, 500));
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Remove" })));

    const alert = await waitFor(() => screen.getByText("Remove failed upstream"));
    expect(document.getElementById("invite-hero")!.contains(alert)).toBe(true);
    expect(toastSuccess).not.toHaveBeenCalledWith("Image removed");
  });

  it("shows each view's own cards, one section at a time under Content, via `hidden`", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    const shown = () =>
      [...document.querySelectorAll("fieldset[id^='invite-']")]
        .filter((card) => !(card as HTMLFieldSetElement).hidden)
        .map((card) => card.id);

    expect(shown()).toEqual(["invite-frame"]);
    expect(screen.getByText("Customise your invite")).toBeTruthy();
    expect(screen.queryByRole("tablist", { name: "Invite sections" })).toBeNull();
    setView("style");
    expect(shown()).toEqual(["invite-look"]);
    setView("codes");
    expect(shown()).toEqual(["invite-message"]);
    expect(screen.queryByText("Customise your invite")).toBeNull();
    expect(screen.queryByLabelText("Invite preview")).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();

    setView("content");
    expect(shown()).toEqual(["invite-hero"]);
    fireEvent.click(within(sectionStrip()).getByRole("tab", { name: /^Welcome/ }));
    expect(shown()).toEqual(["invite-welcome"]);

    setView("template");
    setView("content");
    expect(shown()).toEqual(["invite-welcome"]);
  });

  it("wires the section tabs to their panels, and leaves the other views' cards to their legend", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    setView("content");
    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    const tabs = within(sectionStrip()).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Hero",
      "Our story",
      "Welcome",
      "Events",
      "FAQ",
      "Closing",
    ]);
    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute("aria-controls")!)!;
      expect(panel.getAttribute("role")).toBe("tabpanel");
      expect(panel.getAttribute("aria-labelledby")).toBe(tab.id);
    }
    for (const id of ["invite-frame", "invite-look", "invite-message"]) {
      const card = document.getElementById(id)!;
      expect(card.hasAttribute("role")).toBe(false);
      expect(card.hasAttribute("aria-labelledby")).toBe(false);
    }
  });

  it("moves focus with the arrows, Home and End, and chooses only on a press", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    setView("content");
    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    const tab = (name: RegExp) => within(sectionStrip()).getByRole("tab", { name });
    expect(tab(/^Hero/).tabIndex).toBe(0);
    expect(tab(/^Our story/).tabIndex).toBe(-1);

    fireEvent.keyDown(tab(/^Hero/), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab(/^Our story/));
    expect(tab(/^Our story/).getAttribute("aria-selected")).toBe("false");
    expect(document.getElementById("invite-hero")!.hidden).toBe(false);

    fireEvent.keyDown(tab(/^Our story/), { key: "End" });
    expect(document.activeElement).toBe(tab(/^Closing/));
    fireEvent.keyDown(tab(/^Closing/), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tab(/^Hero/));
    fireEvent.keyDown(tab(/^Hero/), { key: "Home" });
    expect(document.activeElement).toBe(tab(/^Hero/));

    fireEvent.click(tab(/^Events/));
    expect(tab(/^Events/).getAttribute("aria-selected")).toBe("true");
    expect(document.getElementById("invite-events")!.hidden).toBe(false);
  });
});

describe("InviteBuilder on a phone", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.unstubAllGlobals();
  });

  const renderPhone = async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    render(() => <InviteBuilder {...WEDDING} compact />);
    await waitFor(() => screen.getByText("Save invite"));
  };

  const trigger = () => screen.getByRole("button", { name: /Choose a view or section/ });
  const openMenu = async () => fireEvent.pointerDown(await waitFor(() => trigger()), { button: 0 });

  const wordlessMarks = (root: Element) =>
    [...root.querySelectorAll("*")].filter(
      (el) =>
        !el.textContent?.trim() &&
        !el.closest("[data-hidden-icon], svg") &&
        !el.querySelector("svg"),
    );

  it("draws one pill naming the place in place of both strips, live", async () => {
    await renderPhone();
    expect(screen.queryByRole("tablist", { name: "Invite sections" })).toBeNull();
    expect(trigger().getAttribute("aria-label")).toBe("Invite: Template. Choose a view or section");
    expect(trigger().textContent).toBe("Template");
    expect(trigger().querySelector("[data-hidden-icon]")).toBeNull();

    setView("content");
    expect(trigger().getAttribute("aria-label")).toBe(
      "Invite: Hero (hidden — empty). Choose a view or section",
    );
    const icon = trigger().querySelector("[data-hidden-icon]");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(wordlessMarks(trigger())).toEqual([]);

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "Anita & Ben" } });
    await waitFor(() =>
      expect(trigger().getAttribute("aria-label")).toBe("Invite: Hero. Choose a view or section"),
    );
    expect(trigger().querySelector("[data-hidden-icon]")).toBeNull();
  });

  const checked = (name: string | RegExp) =>
    screen.getByRole("menuitemradio", { name }).getAttribute("aria-checked");

  it("lists the four views as one choice and Content's sections as another, and moves to the one chosen", async () => {
    await renderPhone();
    await openMenu();
    const menu = await waitFor(() => screen.getByRole("menu"));
    const words = (group: HTMLElement) =>
      within(group)
        .getAllByRole("menuitemradio")
        .map((row) => row.textContent?.trim());
    expect(within(menu).getAllByRole("group")).toHaveLength(2);
    expect(words(within(menu).getByRole("group", { name: "Views" }))).toEqual([
      "Template",
      "Style",
      "Content",
      "Codes",
    ]);
    expect(words(within(menu).getByRole("group", { name: "Sections" }))).toEqual([
      "Hero(hidden — empty)",
      "Our story(hidden — empty)",
      "Welcome",
      "Events",
      "FAQ(hidden — empty)",
      "Closing(hidden — empty)",
    ]);
    expect(checked("Template")).toBe("true");
    expect(checked(/^Hero/)).toBe("false");

    fireEvent.click(screen.getByRole("menuitemradio", { name: "Welcome" }));
    await waitFor(() => expect(view()).toBe("content"));
    expect(document.getElementById("invite-welcome")!.hidden).toBe(false);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    await openMenu();
    await waitFor(() => expect(checked("Content")).toBe("true"));
    expect(checked("Welcome")).toBe("true");
    expect(checked("Template")).toBe("false");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Style" }));
    await waitFor(() => expect(view()).toBe("style"));
    expect(document.getElementById("invite-look")!.hidden).toBe(false);

    await openMenu();
    fireEvent.click(await waitFor(() => screen.getByRole("menuitemradio", { name: "Content" })));
    await waitFor(() => expect(view()).toBe("content"));
    expect(document.getElementById("invite-welcome")!.hidden).toBe(false);
  });

  it("leaves Content's cards to their legend, with no section strip to name them", async () => {
    await renderPhone();
    setView("content");
    for (const id of [
      "invite-hero",
      "invite-story",
      "invite-welcome",
      "invite-events",
      "invite-faq",
      "invite-closing",
    ]) {
      const card = document.getElementById(id)!;
      expect([id, card.getAttribute("role"), card.getAttribute("aria-labelledby")]).toEqual([
        id,
        null,
        null,
      ]);
    }
  });
});

describe("InviteBuilder preview layer", () => {
  beforeAll(async () => {
    await import("@cire/waves/gilded");
  });
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.unstubAllGlobals();
  });

  function stubResizeObserver(builder: number) {
    class FixedWidthResizeObserver {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(el: Element) {
        const width = el.tagName === "ASIDE" ? 384 : builder;
        this.callback(
          [{ contentRect: { width } } as unknown as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", FixedWidthResizeObserver);
  }

  const renderBuilder = async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
  };

  const inlinePreviewCount = () =>
    ["invite-hero", "invite-story", "invite-welcome", "invite-events", "invite-closing"]
      .map((id) => within(document.getElementById(id)!).queryAllByText("Live preview").length)
      .reduce((total, n) => total + n, 0);

  it("opens the composed preview over the builder from the narrow Preview button, and goes back", async () => {
    stubResizeObserver(600);
    await renderBuilder();
    const builder = screen.getByText("Customise your invite").closest("section")!;
    const frame = () => document.querySelector<HTMLElement>("[data-preview-frame]");

    expect(frame()).toBeNull();
    expect(builder.hasAttribute("inert")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const region = await waitFor(() => screen.getByRole("region", { name: "Live preview" }));
    expect(region).toBe(frame());
    expect(within(region).getByLabelText("Invite preview")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Invite preview")).toHaveLength(1);
    expect(builder.contains(region)).toBe(false);
    expect(builder.hasAttribute("inert")).toBe(true);
    await waitFor(() => screen.getByRole("button", { name: "Back to editing" }));
    expect(document.activeElement).toBe(region);
    expect(region.tabIndex).toBe(-1);
    expect(within(region).queryByRole("heading", { name: "Live preview" })).toBeNull();

    fireEvent.keyDown(region, { key: "Escape" });
    await waitFor(() => expect(frame()).toBeNull());
    expect(builder.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Preview" }));

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Back to editing" })));
    await waitFor(() => expect(frame()).toBeNull());
    expect(screen.getByRole("button", { name: "Preview" })).toBeInTheDocument();
  });

  it("mounts only the composed pane on a wide builder", async () => {
    stubResizeObserver(1200);
    await renderBuilder();

    expect(screen.getByLabelText("Invite preview")).toBeInTheDocument();
    expect(inlinePreviewCount()).toBe(0);
  });

  it("mounts only the ACTIVE section's inline preview on a narrow builder", async () => {
    stubResizeObserver(600);
    await renderBuilder();

    expect(screen.queryByLabelText("Invite preview")).not.toBeInTheDocument();
    expect(inlinePreviewCount()).toBe(0);

    await openSection(/^Hero/);
    expect(inlinePreviewCount()).toBe(1);
    expect(
      within(document.getElementById("invite-hero")!).queryAllByText("Live preview"),
    ).toHaveLength(1);

    await openSection(/^Our story/);
    expect(inlinePreviewCount()).toBe(1);
    expect(
      within(document.getElementById("invite-hero")!).queryAllByText("Live preview"),
    ).toHaveLength(0);
    expect(
      within(document.getElementById("invite-story")!).queryAllByText("Live preview"),
    ).toHaveLength(1);
  });

  const WITH_CLOSING_CROP = {
    ...EMPTY_CUSTOMISATION,
    footer: {
      message: null,
      imageUrl: "/api/organiser/weddings/wed_1/invite/image/footer?v=3",
      imageCrop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5, natW: 1000, natH: 500 },
    },
  };

  const expectCroppedBand = () => {
    const band = screen.getByRole("img", { name: "Closing section artwork" });
    expect(band.style.getPropertyValue("aspect-ratio")).toBe("2 / 1");
    expect(band.style.getPropertyValue("background-image")).toContain("variant=card");
    return band;
  };

  it("feeds the saved closing crop to the inline preview", async () => {
    stubResizeObserver(600);
    authFetchMock.mockResolvedValueOnce(json(WITH_CLOSING_CROP));
    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    await openSection("Closing");
    expect(await waitFor(() => expectCroppedBand())).toBeInTheDocument();
  });

  it("feeds the saved closing crop to the composed preview pane", async () => {
    stubResizeObserver(1200);
    authFetchMock.mockResolvedValueOnce(json(WITH_CLOSING_CROP));
    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByLabelText("Invite preview"));

    expect(await waitFor(() => expectCroppedBand())).toBeInTheDocument();
  });

  it("keeps the crossover on the same content box as @4xl/builder", async () => {
    stubResizeObserver(896);
    await renderBuilder();
    expect(screen.getByLabelText("Invite preview")).toBeInTheDocument();

    cleanup();
    resetOrganiserMocks();
    stubResizeObserver(895);
    await renderBuilder();
    expect(screen.queryByLabelText("Invite preview")).not.toBeInTheDocument();
  });

  it("mounts both layers when the width cannot be measured", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    await renderBuilder();
    await openSection(/^Hero/);

    expect(screen.getByLabelText("Invite preview")).toBeInTheDocument();
    expect(inlinePreviewCount()).toBe(1);
  });

  it("treats a zero-width report as unmeasured, not narrow", async () => {
    stubResizeObserver(0);
    await renderBuilder();
    await openSection(/^Hero/);

    expect(screen.getByLabelText("Invite preview")).toBeInTheDocument();
    expect(inlinePreviewCount()).toBe(1);
  });
});

describe("InviteBuilder with an expired session", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.unstubAllGlobals();
  });

  const WITH_HERO_IMAGE = {
    ...EMPTY_CUSTOMISATION,
    hero: {
      title: null,
      subtitle: null,
      imageUrl: "/api/organiser/weddings/wed_1/invite/image/hero?v=1",
      imageCrop: null,
    },
  };
  const expired = () => new Error("AuthExpiredError");

  it("sends the organiser to sign in from a save, showing no error", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockRejectedValueOnce(expired());

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("AuthExpiredError")).toBeNull();
  });

  it("sends the organiser to sign in from a frame change, with no error toast", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockRejectedValueOnce(expired());

    render(() => <InviteBuilder {...WEDDING} />);
    fireEvent.click(await waitFor(() => screen.getByRole("radio", { name: /Gala/ })));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("sends the organiser to sign in from an upload, showing no error", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockRejectedValueOnce(expired());

    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    const input = container.querySelector('#invite-hero input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["x"], "hero.jpg", { type: "image/jpeg" })],
    });
    fireEvent.change(input);

    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("AuthExpiredError")).toBeNull();
  });

  it("sends the organiser to sign in from an image removal, showing no error", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_HERO_IMAGE));
    authFetchMock.mockRejectedValueOnce(expired());
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Remove" })));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("AuthExpiredError")).toBeNull();
  });

  it("sends the organiser to sign in from a crop save, reporting no success", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_HERO_IMAGE));
    authFetchMock.mockRejectedValueOnce(expired());

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");
    const crop = await waitFor(() => screen.getByRole("button", { name: "Crop" }));
    fireEvent.click(crop);
    await waitFor(() => screen.getByTestId("mock-crop-modal"));
    fireEvent.click(screen.getByRole("button", { name: "mock-save" }));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});

describe("InviteBuilder section visibility switches (migration 0063)", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.restoreAllMocks();
  });

  const FILLED = {
    ...EMPTY_CUSTOMISATION,
    hero: { title: "Vera & Ravi", subtitle: null, imageUrl: null },
    story: { eyebrow: null, heading: "How It Began", body: null, imageUrl: null },
    footer: { message: "No boxed gifts please" },
  };

  const panel = (id: string) => document.getElementById(id)!;
  const stateOf = (id: string) => document.getElementById(id)?.dataset.state;
  const reasonIn = (id: string) => panel(id).querySelector("[data-visibility-reason]");
  const switchIn = (id: string) =>
    within(panel(id)).getByLabelText("Show on the invite") as HTMLInputElement;

  async function renderWith(customisation: unknown) {
    authFetchMock.mockResolvedValueOnce(json(customisation));
    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => expect(stateOf("invite-hero")).toBeTruthy());
  }

  it("seeds every switch on for a payload that predates the switches", async () => {
    await renderWith(FILLED);
    for (const id of ["invite-hero", "invite-story", "invite-closing"]) {
      expect(switchIn(id).checked).toBe(true);
      expect(switchIn(id).tagName).toBe("INPUT");
      expect(switchIn(id).type).toBe("checkbox");
      expect(stateOf(id)).toBe("shown");
    }
  });

  it("marks a switched-off section with content 'Hidden — switched off' and says the content is kept", async () => {
    await renderWith({ ...FILLED, visibility: { hero: true, story: false, footer: true } });
    expect(stateOf("invite-story")).toBe("off");
    setView("content");
    await waitFor(() =>
      within(sectionStrip()).getByRole("tab", { name: "Our story (hidden — switched off)" }),
    );
    expect(visibleText(panel("invite-story"))).not.toContain("Hidden — switched off");
    expect(switchIn("invite-story").checked).toBe(false);
    expect(reasonIn("invite-story")?.textContent).toMatch(/everything in it is kept/);
    expect(reasonIn("invite-story")?.textContent).toMatch(/does not make its photo private/);
    expect(stateOf("invite-hero")).toBe("shown");
    expect(reasonIn("invite-hero")).toBeNull();
  });

  it("explains a section switched on but empty, naming what to add", async () => {
    await renderWith(EMPTY_CUSTOMISATION);
    expect(stateOf("invite-hero")).toBe("empty");
    expect(switchIn("invite-hero").checked).toBe(true);
    expect(reasonIn("invite-hero")?.textContent).toBe(
      "Switched on, but guests won't see it until it has content: add a title, a subtitle or an image.",
    );
    expect(reasonIn("invite-closing")?.textContent).toMatch(/a closing image or a closing note/);
  });

  it("tells the organiser a switched-off hero still names the page and heads the gift list", async () => {
    await renderWith({ ...FILLED, visibility: { hero: false, story: true, footer: true } });
    expect(reasonIn("invite-hero")?.textContent).toMatch(/browser tab/);
    expect(reasonIn("invite-hero")?.textContent).toMatch(/gift list/);
  });

  it("flips the state live when the switch is toggled, without saving", async () => {
    await renderWith(FILLED);
    fireEvent.click(switchIn("invite-hero"));
    await waitFor(() => expect(stateOf("invite-hero")).toBe("off"));
    fireEvent.click(switchIn("invite-hero"));
    await waitFor(() => expect(stateOf("invite-hero")).toBe("shown"));
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("saves a switch change with PUT /visibility alone, then reads clean", async () => {
    await renderWith(FILLED);
    authFetchMock.mockResolvedValueOnce(
      json({ ...FILLED, visibility: { hero: true, story: false, footer: true } }),
    );

    fireEvent.click(switchIn("invite-story"));
    const save = screen.getByText("Save invite") as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    screen.getByText("Unsaved changes");
    fireEvent.click(save);

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(String(authFetchMock.mock.calls[1][0])).toMatch(/\/invite\/visibility$/);
    expect(authFetchMock.mock.calls[1][1].method).toBe("PUT");
    expect(sentBody("/visibility")).toEqual({ hero: true, story: false, faq: true, footer: true });
    expect(sentBody("/text")).toBeNull();
    expect(sentBody("/theme")).toBeNull();
    await waitFor(() => expect(save.disabled).toBe(true));
    screen.getByText("All changes saved");
    await waitFor(() => expect(inviteAccessor("wed_1")()?.visibility?.story).toBe(false));
  });

  it("does not count switching off and back on as a change", async () => {
    await renderWith(FILLED);
    const save = screen.getByText("Save invite") as HTMLButtonElement;
    fireEvent.click(switchIn("invite-closing"));
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(switchIn("invite-closing"));
    await waitFor(() => expect(save.disabled).toBe(true));
  });

  it("switches the section back on when the section is reset", async () => {
    await renderWith({ ...FILLED, visibility: { hero: false, story: true, footer: true } });
    await openSection(/^Hero/);
    fireEvent.click(within(panel("invite-hero")).getByRole("button", { name: "Reset section" }));
    await waitFor(() => expect(switchIn("invite-hero").checked).toBe(true));
    expect(stateOf("invite-hero")).toBe("empty");
  });

  it("switches Our Story back on when that section is reset", async () => {
    await renderWith({ ...FILLED, visibility: { hero: true, story: false, footer: true } });
    await openSection(/^Our story/);
    fireEvent.click(within(panel("invite-story")).getByRole("button", { name: "Reset section" }));
    await waitFor(() => expect(switchIn("invite-story").checked).toBe(true));
    expect(stateOf("invite-story")).toBe("empty");
    expect(switchIn("invite-hero").checked).toBe(true);
  });

  it("hides a switched-off section in the composed preview, and brings it back", async () => {
    await renderWith(FILLED);
    const pane = () => screen.getAllByLabelText("Invite preview")[0]!;
    await waitFor(() => expect(pane().textContent).toContain("How It Began"));

    fireEvent.click(switchIn("invite-story"));
    await waitFor(() =>
      expect(pane().querySelector('[data-hidden-strip="off"]')?.textContent).toBe(
        "Our Story — switched off",
      ),
    );
    expect(pane().textContent).not.toContain("How It Began");

    fireEvent.click(switchIn("invite-story"));
    await waitFor(() => expect(pane().querySelector('[data-hidden-strip="off"]')).toBeNull());
    expect(pane().textContent).toContain("How It Began");
  });

  it("shows a failed switch save and keeps the change unsaved", async () => {
    await renderWith(FILLED);
    authFetchMock.mockResolvedValueOnce(json({ error: "Missing or invalid fields" }, 400));

    fireEvent.click(switchIn("invite-story"));
    const save = screen.getByText("Save invite") as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);

    await waitFor(() => expect(screen.getByText("Missing or invalid fields")).toBeTruthy());
    expect(toastSuccess).not.toHaveBeenCalledWith("Invite saved");
    expect(save.disabled).toBe(false);
    screen.getByText("Unsaved changes");
  });

  it("after a saved copy change and a failed switch save, resends only the switches", async () => {
    await renderWith(FILLED);
    authFetchMock.mockResolvedValueOnce(json(FILLED));
    authFetchMock.mockResolvedValueOnce(json({ error: "Internal error" }, 500));

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "Anita & Ben" } });
    fireEvent.click(switchIn("invite-story"));
    const save = screen.getByText("Save invite") as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);

    await waitFor(() => expect(screen.getByText("Internal error")).toBeTruthy());
    expect(String(authFetchMock.mock.calls[1][0])).toMatch(/\/invite\/text$/);
    expect(String(authFetchMock.mock.calls[2][0])).toMatch(/\/invite\/visibility$/);
    screen.getByText("Unsaved changes");

    authFetchMock.mockResolvedValueOnce(
      json({ ...FILLED, visibility: { hero: true, story: false, footer: true } }),
    );
    fireEvent.click(save);
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(4));
    expect(String(authFetchMock.mock.calls[3][0])).toMatch(/\/invite\/visibility$/);
    expect(lastSentBody("/visibility")).toEqual({
      hero: true,
      story: false,
      faq: true,
      footer: true,
    });
    await waitFor(() => expect(save.disabled).toBe(true));
  });

  it("names the switched-off state on its tab, and marks it with the eye-off icon", async () => {
    setView("content");
    await renderWith({ ...FILLED, visibility: { hero: true, story: true, footer: false } });
    const closingTab = within(sectionStrip()).getByRole("tab", {
      name: "Closing (hidden — switched off)",
    });
    const heroTab = within(sectionStrip()).getByRole("tab", { name: "Hero" });
    expect(closingTab.querySelector("[data-hidden-icon]")).not.toBeNull();
    expect(heroTab.querySelector("[data-hidden-icon]")).toBeNull();

    fireEvent.click(closingTab);
    expect(closingTab.getAttribute("aria-selected")).toBe("true");
    expect(closingTab.querySelector("[data-hidden-icon]")).not.toBeNull();
  });

  it("marks a switched-off tab that has content, and lifts the mark when switched back on", async () => {
    setView("content");
    await renderWith({ ...FILLED, visibility: { hero: true, story: false, footer: true } });
    const storyTab = () => within(sectionStrip()).getByRole("tab", { name: /^Our story/ });

    expect(storyTab().getAttribute("aria-label")).toBe("Our story (hidden — switched off)");
    expect(storyTab().querySelector("[data-hidden-icon]")).not.toBeNull();

    fireEvent.click(storyTab());
    fireEvent.click(switchIn("invite-story"));
    await waitFor(() => expect(storyTab().querySelector("[data-hidden-icon]")).toBeNull());
    expect(storyTab().getAttribute("aria-label")).toBe("Our story");
  });
});

describe("InviteBuilder FAQ section (migration 0064)", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const FAQS = [
    { id: "faq_a", question: "Is there parking?", answer: "Yes." },
    { id: "faq_b", question: "Are children invited?", answer: "Ceremony only." },
  ];
  const panel = () => document.getElementById("invite-faq")!;
  const state = () => panel().dataset.state;

  async function renderWith(customisation: unknown) {
    authFetchMock.mockResolvedValueOnce(json(customisation));
    setView("content");
    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => expect(document.getElementById("invite-faq")?.dataset.state).toBeTruthy());
  }

  it("asks for the entries with its first load", async () => {
    await renderWith({ ...EMPTY_CUSTOMISATION, faqs: FAQS });
    expect(String(authFetchMock.mock.calls[0]![0])).toBe(
      "https://api.test/api/organiser/weddings/wed_1/invite?include=faqs",
    );
  });

  it("caches the entries its first load brought, before any edit", async () => {
    await renderWith({ ...EMPTY_CUSTOMISATION, faqs: FAQS });
    expect(inviteAccessor("wed_1")()?.faqs).toEqual(FAQS);
  });

  it("sits between Events and Closing, and shows 'Shown' once it has an entry", async () => {
    await renderWith({ ...EMPTY_CUSTOMISATION, faqs: FAQS });
    const tabs = within(sectionStrip())
      .getAllByRole("tab")
      .map((t) => t.textContent);
    expect(tabs.indexOf("FAQ")).toBe(tabs.indexOf("Events") + 1);
    expect(tabs.findIndex((t) => t?.startsWith("Closing"))).toBe(tabs.indexOf("FAQ") + 1);

    expect(state()).toBe("shown");
    expect(within(panel()).getByText("Is there parking?")).toBeInTheDocument();
  });

  it("explains a FAQ switched on with no entries", async () => {
    await renderWith({ ...EMPTY_CUSTOMISATION, faqs: [] });
    expect(state()).toBe("empty");
    expect(panel().querySelector("[data-visibility-reason]")?.textContent).toBe(
      "Switched on, but guests won't see it until it has content: add a question and its answer.",
    );
  });

  it("says a switched-off FAQ keeps its questions", async () => {
    await renderWith({ ...EMPTY_CUSTOMISATION, faqs: FAQS, visibility: { faq: false } });
    expect(state()).toBe("off");
    within(sectionStrip()).getByRole("tab", { name: "FAQ (hidden — switched off)" });
    expect(panel().querySelector("[data-visibility-reason]")?.textContent).toMatch(
      /they are all kept/,
    );
  });

  it("saves the FAQ switch with PUT /visibility alone", async () => {
    await renderWith({ ...EMPTY_CUSTOMISATION, faqs: FAQS });
    authFetchMock.mockResolvedValueOnce(
      json({ ...EMPTY_CUSTOMISATION, visibility: { faq: false } }),
    );

    fireEvent.click(within(panel()).getByLabelText("Show on the invite"));
    expect(state()).toBe("off");
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(String(authFetchMock.mock.calls[1]![0])).toMatch(/\/invite\/visibility$/);
    expect(sentBody("/visibility")).toEqual({ hero: true, story: true, faq: false, footer: true });
  });

  it("keeps its entries when a save replaces the loaded customisation", async () => {
    await renderWith({ ...EMPTY_CUSTOMISATION, faqs: FAQS });
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    fireEvent.click(screen.getByText("Save invite"));
    await waitFor(() => screen.getByText("All changes saved"));

    expect(state()).toBe("shown");
    expect(within(panel()).getByText("Are children invited?")).toBeInTheDocument();
  });

  it("keeps its entries when an image upload replaces the customisation", async () => {
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, faqs: FAQS }));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => expect(document.getElementById("invite-faq")?.dataset.state).toBeTruthy());

    const input = container.querySelector('#invite-hero input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["x"], "hero.jpg", { type: "image/jpeg" })],
    });
    fireEvent.change(input);

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(within(panel()).getByText("Is there parking?")).toBeInTheDocument();
    expect(state()).toBe("shown");
  });

  it("guards a tab close while a question is half-typed, and stops once it is cancelled", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const count = (spy: typeof add) => spy.mock.calls.filter((c) => c[0] === "beforeunload").length;
    await renderWith({ ...EMPTY_CUSTOMISATION, faqs: [] });
    expect(count(add)).toBe(0);

    fireEvent.click(within(panel()).getByText("Add a question"));
    fireEvent.input(within(panel()).getByLabelText("Question"), { target: { value: "Parking?" } });
    await waitFor(() => expect(count(add)).toBe(1));

    fireEvent.click(within(panel()).getByText("Cancel"));
    await waitFor(() => expect(count(remove)).toBe(1));
  });

  it("says the FAQ is not available yet on a payload from an older API", async () => {
    await renderWith(EMPTY_CUSTOMISATION);
    expect(within(panel()).getByText(/Questions can't be edited yet/)).toBeInTheDocument();
  });

  it("guards navigation while a question is half-typed, without lighting the save bar", async () => {
    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);
    await renderWith({ ...EMPTY_CUSTOMISATION, faqs: [] });

    fireEvent.click(within(panel()).getByText("Add a question"));
    fireEvent.input(within(panel()).getByLabelText("Question"), { target: { value: "Parking?" } });

    expect(screen.getByText("All changes saved")).toBeInTheDocument();
    expect((screen.getByText("Save invite") as HTMLButtonElement).disabled).toBe(true);
    expect(confirmNavigation()).toBe(false);
    expect(confirmSpy).toHaveBeenCalledTimes(1);
  });

  it("adds an entry and the section's state follows", async () => {
    await renderWith({ ...EMPTY_CUSTOMISATION, faqs: [] });
    authFetchMock.mockResolvedValueOnce(json({ faq: FAQS[0] }));

    fireEvent.click(within(panel()).getByText("Add a question"));
    fireEvent.input(within(panel()).getByLabelText("Question"), {
      target: { value: "Is there parking?" },
    });
    fireEvent.input(within(panel()).getByLabelText("Answer"), { target: { value: "Yes." } });
    fireEvent.click(within(panel()).getByText("Add question"));

    await waitFor(() => expect(state()).toBe("shown"));
    within(sectionStrip()).getByRole("tab", { name: "FAQ" });
    expect(inviteAccessor("wed_1")()?.faqs).toEqual([FAQS[0]]);
  });
});
