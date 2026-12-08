// @vitest-environment happy-dom
import { derivePalette, PALETTE_PRESETS, typographyVar } from "@cire/theme";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import "@testing-library/jest-dom/vitest";
import { createSignal, ErrorBoundary } from "solid-js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * InviteBuilder lets the organiser rewrite copy, swap images, and set a
 * per-section theme — fonts + accent/surface colours. The OSN auth + api
 * helpers + toasts are stubbed; this asserts the wiring: the loaded
 * customisation seeds the controls, and the single "Save invite" action
 * dirty-checks each half and PUTs only what changed — the text body, the theme
 * body, or both in order (a copy-only save must not bump the theme row's
 * `updatedAt`, which doubles as the guest image-cache version).
 */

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

// Test-only catalog: a premium design BETWEEN the two free ones, so keyboard
// navigation's locked-skip behaviour is exercised (mirrors the TEST_CATALOG
// fixture pattern in cire/api/tests/routes/invite.test.ts — the launch catalog
// is all-free, so the dormant entitlement gate needs its own fixture).
vi.mock("@cire/invite-designs", () => ({
  DESIGNS: [
    { id: "classic", name: "Classic", tier: "free" },
    { id: "test-premium", name: "Test Premium", tier: "premium" },
    { id: "gala", name: "Gala", tier: "free" },
  ],
  // Same value as the real catalog's. The builder reads it for the "no design
  // saved yet" fallback, and `design-layout.ts` for an unrecognised id — a mock
  // missing it fails at import, not at an assertion.
  DEFAULT_DESIGN_ID: "classic",
}));

// Stand-in for the lazy-loaded cropperjs editor: cropperjs v2 web components
// can't mount in happy-dom, and what these tests pin is the WIRING — which slot
// the modal opens on and what body the save PUTs — not the crop interaction.
// The fake exposes save/reset triggers that call through with a fixed rectangle.
vi.mock("../../src/components/ImageCropModal", () => ({
  default: (props: {
    slot: string;
    initialCrop: unknown;
    onSave: (crop: unknown) => Promise<void>;
    onReset: () => Promise<void>;
    onClose: () => void;
  }) => (
    <div data-testid="mock-crop-modal" data-slot={props.slot}>
      <button
        onClick={() => {
          void props
            .onSave({ x: 0.6, y: 0, w: 0.3, h: 0.9 })
            .then(() => props.onClose())
            .catch(() => {});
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
  ),
}));

import InviteBuilder, { isDesignLocked } from "../../src/components/InviteBuilder";
import type { InviteView } from "../../src/lib/dashboard-route";
// Real (unmocked) — the guard-lifecycle test asserts the builder's dirty state
// reaches the process-global registry the dashboard consults.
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

/** The Invite view the builder shows, as the module shell's route would set
 *  it. Every test starts on Template, the module's first view. */
const [view, setView] = createSignal<InviteView>("template");
beforeEach(() => setView("template"));

/** The props every render here shares: an owner's builder for one wedding, on
 *  the view above. */
const WEDDING = {
  weddingId: "wed_1",
  weddingSlug: "anita-ben",
  weddingName: "Anita & Ben",
  canEdit: true,
  entitlements: [],
  get view() {
    return view();
  },
  onView: (next: InviteView) => setView(next),
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const EMPTY_CUSTOMISATION = {
  designId: "classic",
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

/** The parsed body of the PUT whose URL ends with `suffix`, or null if never fired. */
function sentBody(suffix: string) {
  const call = authFetchMock.mock.calls.find((c) => String(c[0]).endsWith(suffix));
  return call ? JSON.parse(call[1].body as string) : null;
}

/** Like `sentBody`, but the LAST matching call — for tests that trigger the
 *  same endpoint more than once (e.g. two keyboard-nav saves in sequence). */
function lastSentBody(suffix: string) {
  const calls = authFetchMock.mock.calls.filter((c) => String(c[0]).endsWith(suffix));
  const call = calls.at(-1);
  return call ? JSON.parse(call[1].body as string) : null;
}

/** An element's text as a sighted organiser sees it: without `sr-only` text. */
function visibleText(el: HTMLElement): string {
  const copy = el.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll(".sr-only")) hidden.remove();
  return copy.textContent ?? "";
}

/** The section strip under Content. */
const sectionStrip = () => screen.getByRole("tablist", { name: "Invite sections" });

/** Moves the builder to the named card: Design is the Template view, Look the
 *  Style view, the invite message the Codes view, and anything else a section
 *  under Content, chosen on its strip. The builder shows one card at a time —
 *  every OTHER card's controls are hidden (native `hidden` attribute), which
 *  takes them out of the accessibility tree, so a test reaching for a control
 *  by role must move there first. (`getByLabelText`/`getByText` don't filter
 *  on `hidden`, so tests using those queries are unaffected.) */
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

  // Each slice saves whole with no version, so the builder starts from a read
  // taken as it opens, never from the cache: a co-host's save within the
  // minute would otherwise go back.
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
    // A co-host changed the heading font since.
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
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // theme save

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.change(screen.getByLabelText("Heading style"), { target: { value: "italic" } });
    fireEvent.change(screen.getByLabelText("Body weight"), { target: { value: "light" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    expect(sent.headingStyle).toBe("italic");
    expect(sent.bodyWeight).toBe("light");
    // Untouched options collapse to null ("default" ⇒ keep the pack's look).
    expect(sent.headingSize).toBeNull();
    expect(sent.headingWeight).toBeNull();
    expect(sent.bodyStyle).toBeNull();
  });

  it("PUTs only the theme body when only theme fields changed (font enum + scheme)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        theme: { ...EMPTY_CUSTOMISATION.theme, headingFont: "cormorant" },
      }),
    ); // theme save

    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "cormorant" } });
    // ONE Accent swatch for the whole invite now, not one per section. Open its
    // popover and type a full hex into the labelled "Hex" field.
    fireEvent.click(screen.getByLabelText("Gilt colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#112233" } });

    fireEvent.click(screen.getByText("Save invite"));

    // Dirty-check: the copy half is untouched, so /text must NOT be PUT — a
    // theme-only save is exactly one write.
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const [themeUrl, themeInit] = authFetchMock.mock.calls[1];
    expect(themeUrl).toBe("https://api.test/api/organiser/weddings/wed_1/invite/theme");
    expect(themeInit.method).toBe("PUT");
    expect(sentBody("/text")).toBeNull();

    const sent = sentBody("/theme");
    expect(sent.headingFont).toBe("cormorant");
    expect(sent.paletteGilt).toBe("#112233");
    // Untouched fonts collapse to null ("default" ⇒ keep the built-in token).
    expect(sent.bodyFont).toBeNull();
    // Hero display sliders ride on the same PUT, defaulting to today's look.
    expect(sent.heroBlur).toBe(28);
    expect(sent.titleBackdropOpacity).toBe(0);
    expect(sent.titleBackdropBlur).toBe(0);
    // The untouched seeds and tones ride along as null (keep the defaults) —
    // the body is total, so every field must be present.
    expect(sent.paletteGround).toBeNull();
    expect(sent.paletteBloom).toBeNull();
    expect(sent.welcomeTone).toBeNull();
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Invite saved"));
    // The save's answer is what the next visit opens on.
    expect(inviteAccessor("wed_1")()?.theme.headingFont).toBe("cormorant");
  });

  it("PUTs both halves in order when copy AND theme changed", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // text save
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // theme save

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "Anita & Ben" } });
    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "georgia" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    // Text first, theme second — the documented ordering.
    expect(String(authFetchMock.mock.calls[1][0])).toMatch(/\/invite\/text$/);
    expect(String(authFetchMock.mock.calls[2][0])).toMatch(/\/invite\/theme$/);
    expect(sentBody("/text").heroTitle).toBe("Anita & Ben");
    expect(sentBody("/theme").headingFont).toBe("georgia");

    // A successful save refreshes both snapshots — the bar returns to clean
    // (button disabled, saved indicator) rather than showing a stale dirty flag.
    await waitFor(() =>
      expect((screen.getByText("Save invite") as HTMLButtonElement).disabled).toBe(true),
    );
    screen.getByText("All changes saved");
  });

  it("saves on Enter: a submit is default-prevented and PUTs the edited title", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // text save

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "Anita & Ben" } });
    const form = screen.getByText("Save invite").closest("form")!;
    // `fireEvent` returns false when a handler called `preventDefault()`: the
    // browser would otherwise reload the page and lose the edit.
    expect(fireEvent.submit(form)).toBe(false);

    await waitFor(() => expect(sentBody("/text")).not.toBeNull());
    expect(sentBody("/text").heroTitle).toBe("Anita & Ben");
  });

  it("disables Save on a clean form and shows the live dirty indicator on edit", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load only

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    // Clean form ⇒ the button is disabled and the bar reports saved state — a
    // gratuitous save must not bump `updatedAt` (it would bust the guest
    // image-transform caches for zero change).
    const save = screen.getByText("Save invite") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    screen.getByText("All changes saved");
    fireEvent.click(save);
    expect(authFetchMock).toHaveBeenCalledTimes(1);

    // An edit flips the reactive dirty state: indicator + enabled save.
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    await waitFor(() => expect(save.disabled).toBe(false));
    screen.getByText("Unsaved changes");

    // Reverting the edit returns the form to clean — no stale dirty flag.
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
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // theme save

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    // The inline preview only mounts on its own tab.
    await openSection("Welcome");

    // The section fieldset carries its legend AND a live preview card.
    expect(screen.getAllByText("Code Entry & Welcome").length).toBeGreaterThanOrEqual(2);
    screen.getByLabelText("Code Entry & Welcome preview");

    // "Gilt colour" lives in the (now hidden, but still mounted) Look
    // section — `fireEvent` doesn't filter on the `hidden` attribute.
    fireEvent.click(screen.getByLabelText("Gilt colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    // Seeded from the loaded theme, not the preset default (case per Kobalte).
    expect(hex.value.toLowerCase()).toBe("#7a9e7e");
    fireEvent.input(hex, { target: { value: "#112233" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    expect(sent.paletteGilt).toBe("#112233");
    // The preset the organiser started from rides along; the seeds they never
    // touched stay null so they keep following that preset.
    expect(sent.palettePreset).toBe("jewel");
    expect(sent.paletteGround).toBeNull();
  });

  it("adopts a preset's five colours in one click", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // theme save

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    // The Hero inline preview only mounts on its own tab; "Fog" (the
    // Look section's preset picker) is clickable regardless of active tab.
    await openSection(/^Hero/);

    fireEvent.click(screen.getByText("Fog"));
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    // Picking a preset records the CHOICE, not five copied hexes — so a later
    // change to the preset's palette reaches invites that chose it. The guest
    // side resolves the null seeds against this key (see paletteRootVars), which
    // is what makes a key-only scheme render as that scheme.
    expect(sent.palettePreset).toBe("fog");
    expect(sent.paletteGround).toBeNull();

    // And the preview agrees with what a guest will see. The two sides reach
    // `derivePalette` differently — the builder pre-fills the five seeds, the
    // guest passes the preset key — and the one bug this feature shipped to a
    // live preview was exactly a preset-only scheme rendering as evergreen.
    const heroPreview = document.querySelector('[aria-label="Hero preview"]') as HTMLElement;
    await waitFor(() =>
      expect(heroPreview.style.getPropertyValue("--color-gold")).toBe(
        derivePalette(PALETTE_PRESETS.fog)["--color-gold"],
      ),
    );
  });

  it("PUTs an edited section tone (the tone lane)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // theme save

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    // One tone control per section, in guest-page order (hero, story, welcome,
    // events); each offers the same three surfaces. The closing section has NO
    // control of its own — it reuses the welcome surface.
    const raised = screen.getAllByText("Raised");
    expect(raised.length).toBe(4);
    fireEvent.click(raised[2]); // welcome
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    expect(sent.welcomeTone).toBe("raised");
    // Sibling tone lanes untouched — guards a copy-paste slip in the updater.
    expect(sent.storyTone).toBeNull();
    expect(sent.detailsTone).toBeNull();
    expect(sent.heroTone).toBeNull();
  });

  // The closing section deliberately adds NO tone field — it reuses the welcome
  // surface, so the theme body must stay the four lanes it has always had.
  it("sends no extra tone lane for the closing section", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    fireEvent.click(screen.getAllByText("Raised")[0]); // hero — make the half dirty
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
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // theme save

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
    // The preview shows the title text and a NON-blurred (card) variant image so
    // the client-side CSS blur isn't doubled on a server-blurred source.
    const img = preview().querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(
      "https://api.test/api/invite/s/image/hero?v=1&variant=card",
    );
    expect(img.style.filter).toBe("blur(28px)"); // default blur

    // Drag the blur slider — the preview image filter updates instantly, no PUT.
    fireEvent.input(screen.getByLabelText("Hero image blur"), { target: { value: "3" } });
    await waitFor(() => expect(img.style.filter).toBe("blur(3px)"));
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("seeds a null font as 'default' and sends a cleared seed as null", async () => {
    // Loaded with an accent seed set + null fonts: the selects should read
    // "default", and clearing the seed should PUT paletteGilt: null.
    authFetchMock.mockResolvedValueOnce(
      json({
        ...EMPTY_CUSTOMISATION,
        theme: {
          ...EMPTY_CUSTOMISATION.theme,
          palette: { ...EMPTY_CUSTOMISATION.theme.palette, gilt: "#112233" },
        },
      }),
    );
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // theme save

    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => {
      const heading = screen.getByLabelText("Heading font") as HTMLSelectElement;
      expect(heading.value).toBe("default");
    });

    // The accent seed was loaded as #112233, so its "Use default" clear shows.
    const clears = screen.getAllByText("Use default");
    fireEvent.click(clears[0]);

    fireEvent.click(screen.getByText("Save invite"));
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    const sent = sentBody("/theme");
    expect(sent.paletteGilt).toBeNull();
    expect(sent.headingFont).toBeNull();
  });

  it("updates the live hero preview's CSS vars as a colour picker changes (no save needed)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load only

    const { container } = render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => screen.getByText("Save invite"));
    await openSection(/^Hero/);

    // The WYSIWYG hero preview consumes the DERIVED tokens, driven live by the
    // scheme editor. Before any change: the built-in gold.
    const heroPreview = () =>
      container.querySelector('[aria-label="Hero preview"]') as HTMLElement | null;
    await waitFor(() => expect(heroPreview()).not.toBeNull());
    expect(heroPreview()!.style.getPropertyValue("--color-gold")).toBe(
      derivePalette(PALETTE_PRESETS.evergreen)["--color-gold"],
    );

    // Change the accent seed via the popover hex field — the preview updates
    // instantly (no PUT fired), through the SAME derivation the guest uses.
    fireEvent.click(screen.getByLabelText("Gilt colour"));
    const hex = await waitFor(() => screen.getByLabelText("Hex") as HTMLInputElement);
    fireEvent.input(hex, { target: { value: "#112233" } });

    await waitFor(() =>
      expect(heroPreview()!.style.getPropertyValue("--color-gold")).toBe(
        derivePalette({ ...PALETTE_PRESETS.evergreen, gilt: "#112233" })["--color-gold"],
      ),
    );
    // Live preview must not trigger a network save.
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("updates the live previews' typography vars as a select changes (no save needed)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load only

    // Installed before the render: the samples resolve their fallbacks through
    // `@cire/theme`, which makes those style objects computed, and happy-dom
    // discards a `var()` value applied that way. See `test-support/declared-style`.
    const styles = captureDeclaredStyles();
    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    await openSection(/^Hero/);

    const heroPreview = () =>
      container.querySelector('[aria-label="Hero preview"]') as HTMLElement | null;
    await waitFor(() => expect(heroPreview()).not.toBeNull());
    // Default pick ⇒ no override var — the preview falls back to the pack look.
    expect(heroPreview()!.style.getPropertyValue("--invite-heading-weight")).toBe("");

    // The pick resolves through the SAME shared value map the guest uses, so
    // the preview cannot show a weight the guest would not render.
    fireEvent.change(screen.getByLabelText("Heading weight"), { target: { value: "bold" } });
    await waitFor(() =>
      expect(heroPreview()!.style.getPropertyValue("--invite-heading-weight")).toBe("700"),
    );
    // EVERY preview layer is styled from the same token map — including the
    // colour-scheme sample inside the Look card, which sits closest to the
    // typography controls and so is the one an organiser watches first.
    const schemePreview = container.querySelector(
      '[aria-label="Colour scheme preview"]',
    ) as HTMLElement;
    expect(schemePreview.style.getPropertyValue("--invite-heading-weight")).toBe("700");
    // …and the sample INSIDE it consumes what the figure was handed. Asserting
    // the figure alone would pass against the unfixed code: the bug was never
    // the plumbing, it was a sample that hardcoded `font-light italic` and so
    // ignored the variables it was given. Both halves of that seam, or neither.
    const schemeHeading = within(schemePreview).getByText("Your Events");
    expect(styles.of(schemeHeading)["font-weight"]).toBe(typographyVar("headingWeight"));
    // (The section samples' body-pair cascade is pinned directly in
    // invite/previews.test.tsx.)
    // Live preview must not trigger a network save.
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the live section previews with the live copy buffers", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    // Each guest-page section has its own labelled preview card — but only
    // one is mounted at a time now, one tab per section.
    await openSection(/^Our story/);
    screen.getByLabelText("Our Story preview");

    await openSection("Welcome");
    screen.getByLabelText("Code Entry & Welcome preview");

    await openSection("Events");
    const events = screen.getByLabelText("Events Section preview");
    // …showing the built-in copy until the organiser types.
    expect(events.textContent).toContain("Your Events");

    // Typing new events copy updates the preview instantly (no save).
    fireEvent.input(screen.getByLabelText("Events heading"), {
      target: { value: "The Festivities" },
    });
    await waitFor(() => expect(events.textContent).toContain("The Festivities"));
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports which seeds it adjusted for a self-defeating scheme", async () => {
    // Loaded with text ≈ page: the invite would be near-unreadable. Contrast is
    // now ENFORCED in the derivation rather than merely warned about, so the
    // builder reports what it moved instead of asking the organiser to fix it.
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
    // The seed NAME, not the old "text" label — and not the raw key either,
    // which is what the notice falls back to when the label map loses a role.
    expect(notice.textContent).toContain("ink");
    // The organiser's own pick is still saveable — nothing is blocked (the
    // save enables as soon as the form is dirty).
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    await waitFor(() =>
      expect((screen.getByText("Save invite") as HTMLButtonElement).disabled).toBe(false),
    );

    // Clearing the three edited seeds back to the preset's colours clears the
    // notice live, with no save. (Clearing only the text seed is not enough —
    // near-white text on a mid-grey page is still short of 4.5:1, which is
    // exactly why the derivation refuses to leave the pair alone.)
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
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json({ error: "Invalid colour or font" }, 400));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    // Dirty the theme half so its PUT actually fires.
    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "georgia" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(screen.getByText("Invalid colour or font")).toBeTruthy());
  });

  it("stops before the theme PUT when the text half fails, surfacing its error", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json({ error: "Missing or invalid fields" }, 400));

    render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    // Dirty BOTH halves; the failed text PUT must stop the theme PUT.
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    fireEvent.change(screen.getByLabelText("Heading font"), { target: { value: "georgia" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(screen.getByText("Missing or invalid fields")).toBeTruthy());
    // Text failed ⇒ the theme PUT never fires (load + text only).
    expect(authFetchMock).toHaveBeenCalledTimes(2);
    expect(sentBody("/theme")).toBeNull();
  });

  it("seeds the invite message field and sends it on Save invite (text half only)", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ ...EMPTY_CUSTOMISATION, inviteMessage: "See you in Goa!" }),
    ); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // text save

    render(() => <InviteBuilder {...WEDDING} />);

    const field = (await waitFor(() =>
      screen.getByLabelText("Invite message (optional)"),
    )) as HTMLTextAreaElement;
    expect(field.value).toBe("See you in Goa!");

    fireEvent.input(field, { target: { value: "Come celebrate with us!" } });
    fireEvent.click(screen.getByText("Save invite"));

    // Copy-only edit ⇒ exactly one PUT, to /text — the theme row (and its
    // updatedAt image-cache version) is untouched.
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
    ); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // text save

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

  it("tolerates a payload without details/welcome copy (older API) — fields seed empty", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // no details/welcome keys

    render(() => <InviteBuilder {...WEDDING} />);

    const eyebrow = (await waitFor(() =>
      screen.getByLabelText("Events eyebrow"),
    )) as HTMLInputElement;
    expect(eyebrow.value).toBe("");
    expect((screen.getByLabelText("Welcome greeting") as HTMLInputElement).value).toBe("");
    // Same mid-deploy tolerance for the footer note (no `footer` key at all).
    expect((screen.getByLabelText("Closing note (optional)") as HTMLTextAreaElement).value).toBe(
      "",
    );
  });

  it("seeds the footer note and sends it on Save invite", async () => {
    authFetchMock.mockResolvedValueOnce(
      json({ ...EMPTY_CUSTOMISATION, footer: { message: "No boxed gifts please" } }),
    ); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // text save

    render(() => <InviteBuilder {...WEDDING} />);

    const note = (await waitFor(() =>
      screen.getByLabelText("Closing note (optional)"),
    )) as HTMLTextAreaElement;
    expect(note.value).toBe("No boxed gifts please");

    fireEvent.input(note, { target: { value: "Looking forward to celebrating with you" } });
    fireEvent.click(screen.getByText("Save invite"));

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody("/text").footerMessage).toBe("Looking forward to celebrating with you");
    // Copy-only edit: the theme half stays untouched so the guest image caches
    // aren't busted for nothing.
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

  /** The switchable section cards, in DOM order: [hero, story, faq, footer].
   *  Each carries its state as `data-state`. */
  const cards = (container: HTMLElement) =>
    [...container.querySelectorAll("fieldset[data-state]")] as HTMLElement[];
  /** A card's live region: visually hidden, read out when the state changes. */
  const statusIn = (card: HTMLElement) => within(card).getByRole("status", { hidden: true });

  it("marks hero, story, FAQ and footer 'Hidden — empty' for a blank invite", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    const { container } = render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => expect(cards(container)).toHaveLength(4));
    const [hero, story, faq, footer] = cards(container);
    for (const card of [hero, story, faq, footer]) expect(card.dataset.state).toBe("empty");
    // The tab names the state; the card carries only the switch, no pill.
    setView("content");
    await waitFor(() => within(sectionStrip()).getByRole("tab", { name: "Hero (hidden — empty)" }));
    expect(visibleText(hero)).not.toContain("Hidden — empty");
    expect(within(hero).getByLabelText("Show on the invite")).toBeInTheDocument();
    // Only the screen reader gets the words, in a visually hidden live region.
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
    // The live region is there before the change, so the change is announced.
    const region = statusIn(cards(container)[0]);
    expect(region.textContent).toBe("Hidden — empty");

    // Typing a couple title flips the hero without any save.
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });

    await waitFor(() => expect(cards(container)[0].dataset.state).toBe("shown"));
    expect(statusIn(cards(container)[0])).toBe(region);
    expect(region.textContent).toBe("Shown");
    // Whitespace-only does NOT count as content — clearing back to spaces hides it.
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "   " } });
    await waitFor(() => expect(cards(container)[0].dataset.state).toBe("empty"));
    // No network save was triggered by typing.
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
    // …and the note field really is empty — the state came from the image.
    expect((screen.getByLabelText("Closing note (optional)") as HTMLTextAreaElement).value).toBe(
      "",
    );
  });

  // The thumbnail asks for the same URL the closing preview does, so the
  // browser fetches the image once, and loads it without CORS so the organiser
  // session cookie goes with it.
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

describe("isDesignLocked", () => {
  it("never locks a free design", () => {
    expect(isDesignLocked("free", [])).toBe(false);
  });

  it("locks a premium design without the entitlement", () => {
    expect(isDesignLocked("premium", [])).toBe(true);
    expect(isDesignLocked("premium", ["vendors"])).toBe(true);
  });

  it("unlocks a premium design with premium_templates", () => {
    expect(isDesignLocked("premium", ["premium_templates"])).toBe(false);
  });
});

describe("design selector", () => {
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.restoreAllMocks();
  });

  it("renders a card per catalog design with the active one marked", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    expect(classic.getAttribute("aria-checked")).toBe("true");
  });

  it("clicking the current design does not save", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    fireEvent.click(classic);

    // No PUT to /design — the current design is a no-op click.
    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/design"))).toBe(false);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("clicking the classic design with missing designId does not save", async () => {
    // Fixture with no designId field — should default to "classic" and no-op the click.
    const { designId: _omitted, ...customisationWithoutDesignId } = EMPTY_CUSTOMISATION;
    authFetchMock.mockResolvedValueOnce(json(customisationWithoutDesignId)); // initial load

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    fireEvent.click(classic);

    // No PUT to /design — clicking the visually-current classic card is a no-op even when designId is absent.
    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/design"))).toBe(false);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("selecting a different design PUTs and updates the builder", async () => {
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, designId: "other" })); // initial load — an id from a newer deploy, Classic not active
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, designId: "classic" })); // design save

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    expect(classic.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(classic);

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody("/design")).toEqual({ designId: "classic" });
    await waitFor(() => expect(classic.getAttribute("aria-checked")).toBe("true"));
  });

  it("shows a 'Preview live' link per unlocked card, outside the radio control", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load

    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));

    // Only two unlocked cards (classic, gala) get a preview link — the locked
    // test-premium card in between does not.
    const links = screen.getAllByRole("link", { name: /^Preview live/ });
    expect(links.length).toBe(2);

    const galaLink = links.find((l) => l.getAttribute("href")?.includes("design=gala"));
    expect(galaLink).toBeDefined();
    expect(galaLink!.getAttribute("target")).toBe("_blank");
    expect(galaLink!.getAttribute("rel")).toBe("noopener noreferrer");
    expect(galaLink).toHaveAccessibleName("Preview live Gala (opens in a new tab)");
    expect(galaLink!.getAttribute("href")).toBe(
      "http://localhost:4321/cire/invite?slug=anita-ben&design=gala",
    );

    // The link is a sibling of the radio control, never a descendant (nesting
    // an <a> inside the radio <button> would be invalid + would toggle
    // selection on click).
    const radio = screen.getByRole("radio", { name: /Gala/ });
    expect(radio.contains(galaLink!)).toBe(false);

    // Clicking it must never fire a design save. preventDefault first so
    // happy-dom doesn't actually fetch the guest URL (ECONNREFUSED noise in
    // every test run).
    galaLink!.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(galaLink!);
    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/design"))).toBe(false);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("re-shapes the live preview when the design changes, not just the radio card", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, designId: "gala" }));

    render(() => <InviteBuilder {...WEDDING} />);

    // Both preview layers mount while the builder's width is unmeasurable (see
    // `previewLayer`), so the composed pane is reachable here.
    await waitFor(() =>
      expect(screen.getAllByLabelText("Invite preview").length).toBeGreaterThan(0),
    );
    const pane = () => screen.getAllByLabelText("Invite preview")[0]!;
    // Classic: no events hairline, no inset code-entry panel. (Alignment is
    // deliberately NOT asserted on the classic side here — the hidden-section
    // placeholder strips carry `text-center` whatever the design, so that
    // assertion could not fail. `previews.test.tsx` pins alignment per sample.)
    expect(pane().querySelector("hr")).toBeNull();
    expect(pane().querySelector(".m-4")).toBeNull();
    expect(screen.getAllByTestId("preview-design")[0]!.textContent).toContain("Classic");

    fireEvent.click(screen.getByRole("radio", { name: /Gala/ }));

    // Gala: left-aligned copy, the events hairline, and the inset code-entry
    // panel — the last of which flows through PreviewPane's own
    // `panel={layout().welcome === "panel"}` wiring, not just the sample's.
    // The miniature must differ on either side of this click.
    await waitFor(() =>
      expect(screen.getAllByTestId("preview-design")[0]!.textContent).toContain("Gala"),
    );
    expect(pane().querySelector(".text-left")).toBeTruthy();
    expect(pane().querySelector("hr")).toBeTruthy();
    expect(pane().querySelector(".m-4")).toBeTruthy();
  });

  it("a failed design save keeps the current selection and toasts the error", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json({}, 500)); // design PUT fails

    render(() => <InviteBuilder {...WEDDING} />);

    const gala = await waitFor(() => screen.getByRole("radio", { name: /Gala/ }));
    fireEvent.click(gala);

    // The design save bypasses the save bar, so the toast is the ONLY failure
    // feedback — and the server-acknowledged selection must not move.
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not update the design"));
    expect(screen.getByRole("radio", { name: /Classic/ }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(gala.getAttribute("aria-checked")).toBe("false");
  });

  it("ArrowRight lands on the locked card (perceivable, unselectable); the next step selects gala", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, designId: "gala" })); // design save

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    // Locked cards are aria-disabled (never `disabled`) so they stay in the
    // accessibility tree and keyboard focus can reach them — a screen-reader
    // user can discover that premium designs exist and hear why they're off.
    const premium = screen.getByRole("radio", { name: /Test Premium/ });
    expect(premium.getAttribute("aria-disabled")).toBe("true");

    // Focus MOVES onto the locked card, but selection never follows it there.
    fireEvent.keyDown(classic, { key: "ArrowRight" });
    await waitFor(() => expect(document.activeElement).toBe(premium));
    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/design"))).toBe(false);

    // The next step lands on gala and selects it (radio semantics resume).
    fireEvent.keyDown(premium, { key: "ArrowRight" });
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody("/design")).toEqual({ designId: "gala" });

    const gala = screen.getByRole("radio", { name: /Gala/ });
    await waitFor(() => expect(document.activeElement).toBe(gala));
  });

  it("clicking a locked design is a no-op (server-enforced; the card only signals)", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load

    render(() => <InviteBuilder {...WEDDING} />);

    const premium = await waitFor(() => screen.getByRole("radio", { name: /Test Premium/ }));
    fireEvent.click(premium);

    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/design"))).toBe(false);
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("Home and End jump to the first and last unlocked cards", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, designId: "gala" })); // End -> gala
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, designId: "classic" })); // Home -> classic

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    fireEvent.keyDown(classic, { key: "End" });

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody("/design")).toEqual({ designId: "gala" });

    const gala = screen.getByRole("radio", { name: /Gala/ });
    await waitFor(() => expect(document.activeElement).toBe(gala));
    // Wait for the End save to fully settle (not just be in-flight) before
    // firing Home — selectDesign no-ops while a prior save is still pending.
    await waitFor(() => expect(gala.getAttribute("aria-checked")).toBe("true"));

    fireEvent.keyDown(gala, { key: "Home" });

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    expect(lastSentBody("/design")).toEqual({ designId: "classic" });
    await waitFor(() => expect(document.activeElement).toBe(classic));
  });

  it("keeps exactly one card at tabindex 0, moving with keyboard nav", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, designId: "gala" })); // design save

    render(() => <InviteBuilder {...WEDDING} />);

    const classic = await waitFor(() => screen.getByRole("radio", { name: /Classic/ }));
    const radios = screen.getAllByRole("radio");
    expect(radios.length).toBe(3);

    const tabbable = () => radios.filter((r) => r.getAttribute("tabindex") === "0");
    expect(tabbable()).toEqual([classic]);

    // First step: the locked card becomes the single tab stop (no save)…
    fireEvent.keyDown(classic, { key: "ArrowRight" });
    const premium = screen.getByRole("radio", { name: /Test Premium/ });
    await waitFor(() => expect(tabbable()).toEqual([premium]));

    // …second step: gala, with the selection save.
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

  // A customisation with both images uploaded, no crops saved yet.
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

    // Both slots offer the plain crop; only the hero offers the phone one —
    // checked one tab at a time, since the builder shows one section at a time.
    await openSection("Hero");
    await waitFor(() => screen.getByRole("button", { name: "Phone crop" }));
    expect(screen.getAllByRole("button", { name: "Crop" }).length).toBe(1);
    expect(screen.getAllByRole("button", { name: "Phone crop" }).length).toBe(1);

    await openSection("Our story");
    await waitFor(() => screen.getByRole("button", { name: "Crop" }));
    expect(screen.queryByRole("button", { name: "Phone crop" })).toBeNull();
  });

  it("a phone-crop save PUTs { crop, screen: 'mobile' } to the hero crop route", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES)); // initial load
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES)); // crop save

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Phone crop" })));
    // The phone editor opens on the tall hero-mobile frame, seeded empty.
    const modal = await waitFor(() => screen.getByTestId("mock-crop-modal"));
    expect(modal.getAttribute("data-slot")).toBe("hero-mobile");

    fireEvent.click(screen.getByRole("button", { name: "mock-save" }));
    await waitFor(() =>
      expect(sentBody("/image/hero/crop")).toEqual({
        crop: { x: 0.6, y: 0, w: 0.3, h: 0.9 },
        screen: "mobile",
      }),
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Phone crop saved"));
  });

  it("a plain crop save PUTs { crop } with NO screen key (pre-0046 body unchanged)", async () => {
    const crop = { x: 0.6, y: 0, w: 0.3, h: 0.9 };
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES)); // initial load
    authFetchMock.mockResolvedValueOnce(
      json({ ...WITH_IMAGES, hero: { ...WITH_IMAGES.hero, imageCrop: crop } }),
    ); // crop save

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    const cropButtons = await waitFor(() => screen.getAllByRole("button", { name: "Crop" }));
    fireEvent.click(cropButtons[0]);
    const modal = await waitFor(() => screen.getByTestId("mock-crop-modal"));
    expect(modal.getAttribute("data-slot")).toBe("hero");

    fireEvent.click(screen.getByRole("button", { name: "mock-save" }));
    // Exact equality: a stray `screen` key here would misroute the save into
    // the desktop column semantics on older-API deploys.
    await waitFor(() =>
      expect(sentBody("/image/hero/crop")).toEqual({ crop: { x: 0.6, y: 0, w: 0.3, h: 0.9 } }),
    );
    // The crop the save answered with is what the next visit opens on.
    await waitFor(() => expect(inviteAccessor("wed_1")()?.hero.imageCrop).toEqual(crop));
  });

  it("crop reset PUTs an explicit null — desktop and phone nouns both toast", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES)); // initial load
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES)); // desktop reset
    authFetchMock.mockResolvedValueOnce(json(WITH_IMAGES)); // phone reset

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    // Desktop reset: `crop: null` must reach the API as an explicit null (not
    // be dropped by serialisation), with no `screen` key.
    const cropButtons = await waitFor(() => screen.getAllByRole("button", { name: "Crop" }));
    fireEvent.click(cropButtons[0]);
    await waitFor(() => screen.getByTestId("mock-crop-modal"));
    fireEvent.click(screen.getByRole("button", { name: "mock-reset" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Crop reset"));
    expect(lastSentBody("/image/hero/crop")).toEqual({ crop: null });

    // Phone reset: same explicit null, routed to the mobile rectangle.
    fireEvent.click(screen.getByRole("button", { name: "Phone crop" }));
    const modal = await waitFor(() => screen.getByTestId("mock-crop-modal"));
    expect(modal.getAttribute("data-slot")).toBe("hero-mobile");
    fireEvent.click(screen.getByRole("button", { name: "mock-reset" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Phone crop reset"));
    expect(lastSentBody("/image/hero/crop")).toEqual({ crop: null, screen: "mobile" });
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
    // Desktop framing by default; the phone toggle sits beside the preview.
    const toggles = screen.getAllByRole("group", { name: "Preview device" });
    expect(toggles.length).toBeGreaterThanOrEqual(1);
    const phoneButtons = screen.getAllByRole("button", { name: "Phone" });
    fireEvent.click(phoneButtons[0]);

    // The phone frame renders the hero's PHONE rectangle with the same
    // background-fraction technique as the guest site (no plain <img> cover) —
    // the whole reason the second crop rectangle exists (0046). The fraction
    // layer is the one carrying background-size (the base gradient does not).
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

    // Without a saved phone crop the thumbnail is absent.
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
    // The counter mirrors the server cap in cire/api schemas/invite.ts, so the
    // organiser never discovers the limit via a 400 at save time.
    screen.getByText("0/300");
    fireEvent.input(note, { target: { value: "No boxed gifts" } });
    await waitFor(() => screen.getByText("14/300"));
    expect(note.getAttribute("maxlength")).toBe("300");
  });

  it("asks before removing an image and skips the DELETE when declined", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_HERO_IMAGE));
    // happy-dom ships no window.confirm — stub it (declined).
    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);

    render(() => <InviteBuilder {...WEDDING} />);
    await openSection("Hero");

    const remove = await waitFor(() => screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(remove);

    // Removal hits the LIVE invite immediately, so it is confirm-gated — a
    // declined confirm must fire no DELETE.
    expect(confirmSpy).toHaveBeenCalled();
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  it("removes the image after an accepted confirm", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_HERO_IMAGE)); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // DELETE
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
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json({ error: "Image too large (max 5 MB)" }, 413)); // upload

    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    const input = container.querySelector('#invite-hero input[type="file"]') as HTMLInputElement;
    const file = new File(["x"], "hero.jpg", { type: "image/jpeg" });
    Object.defineProperty(input, "files", { value: [file] });
    fireEvent.change(input);

    const alert = await waitFor(() => screen.getByText("Image too large (max 5 MB)"));
    // The error renders next to the control that failed — inside the hero
    // section card — not in the distant save bar.
    expect(document.getElementById("invite-hero")!.contains(alert)).toBe(true);
  });

  it("says the invite could not load, in place of the builder, when the first read fails", async () => {
    let answer: (response: Response) => void = () => {};
    authFetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    render(() => <InviteBuilder {...WEDDING} />);
    // Loading, and saying nothing has failed, until the read answers.
    expect(screen.getByText("Loading invite…")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    answer(json({ error: "boom" }, 500));
    const alert = await waitFor(() => screen.getByRole("alert"));
    expect(alert.textContent).toContain("Could not load the invite. Is the API running?");
    expect(screen.queryByText("Save invite")).toBeNull();
    expect(screen.queryByText("Loading invite…")).toBeNull();
  });

  it("sends a signed-out organiser to sign in from the first read", async () => {
    authFetchMock.mockResolvedValueOnce(json({ error: "unauthorised" }, 401));
    // The read throws once it has sent the organiser away; nothing is drawn.
    render(() => (
      <ErrorBoundary fallback={null}>
        <InviteBuilder {...WEDDING} />
      </ErrorBoundary>
    ));
    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(inviteAccessor("wed_1")()).toBeNull();
  });

  it("stops anyone drawing the cached invite once its read is refused", async () => {
    // Fresh in the cache, as Getting started left it: the builder reads anyway,
    // and the read is refused.
    await ensureInviteLoaded("wed_1", async () => ({ ...EMPTY_CUSTOMISATION, faqs: [] }) as never);
    authFetchMock.mockResolvedValueOnce(json({ error: "Forbidden" }, 403));

    render(() => <InviteBuilder {...WEDDING} />);

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(inviteAccessor("wed_1")()).toBeNull());
  });

  it("keeps the builder when the reload after an upload fails, and says so in the save bar", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json({ ok: true })); // upload
    authFetchMock.mockResolvedValueOnce(json({ error: "boom" }, 500)); // reload
    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));
    // A read that answered draws no failure.
    expect(screen.queryByText("Could not load the invite. Is the API running?")).toBeNull();

    const input = container.querySelector('#invite-hero input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["x"], "hero.jpg", { type: "image/jpeg" })],
    });
    fireEvent.change(input);

    await waitFor(() =>
      expect(screen.getByText("Could not reload the invite. Try again.")).toBeInTheDocument(),
    );
    expect(screen.getByText("Save invite")).toBeInTheDocument();
    expect(document.getElementById("invite-hero")).not.toBeNull();
  });

  it("wires the dirty state into the navigation guard across its lifecycle", async () => {
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // initial load
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // text save
    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);

    const { unmount } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => screen.getByText("Save invite"));

    // Clean load ⇒ navigation allowed without prompting.
    expect(confirmNavigation()).toBe(true);
    expect(confirmSpy).not.toHaveBeenCalled();

    // Dirty ⇒ the registered guard prompts; a declined confirm vetoes.
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    await waitFor(() => screen.getByText("Unsaved changes"));
    expect(confirmNavigation()).toBe(false);
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    // Saved ⇒ clean again, no prompt.
    fireEvent.click(screen.getByText("Save invite"));
    await waitFor(() => screen.getByText("All changes saved"));
    expect(confirmNavigation()).toBe(true);
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    // Unmounted ⇒ the guard unregisters; a dead builder can never veto
    // unrelated navigation, even mid-edit.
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
    // Away from the dashboard's weddings, it asks.
    expect(
      confirmNavigation({
        next: { view: "security", weddingId: null, module: "invite", sub: "template" },
      }),
    ).toBe(false);
    confirmSpy.mockClear();
    // The same builder shows every Invite view of this wedding: no prompt.
    for (const sub of ["template", "style", "codes"]) {
      expect(confirmNavigation({ next: to("invite", sub) })).toBe(true);
    }
    expect(confirmSpy).not.toHaveBeenCalled();
    // Another module, or the same view of another wedding, unmounts it.
    expect(confirmNavigation({ next: to("guests", "list") })).toBe(false);
    expect(confirmNavigation({ next: to("invite", "style", "wed_2") })).toBe(false);
    expect(confirmSpy).toHaveBeenCalledTimes(2);
  });

  it("surfaces a remove failure inside its own section, not the save bar", async () => {
    authFetchMock.mockResolvedValueOnce(json(WITH_HERO_IMAGE)); // initial load
    authFetchMock.mockResolvedValueOnce(json({ error: "Remove failed upstream" }, 500)); // DELETE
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

    // Template: the design alone, and no section strip.
    expect(shown()).toEqual(["invite-design"]);
    expect(screen.getByText("Customise your invite")).toBeTruthy();
    expect(screen.queryByRole("tablist", { name: "Invite sections" })).toBeNull();
    setView("style");
    expect(shown()).toEqual(["invite-look"]);
    setView("codes");
    expect(shown()).toEqual(["invite-message"]);
    // Codes holds the message alone, under the owner's codes: no builder head,
    // and no guest-page preview, since nothing there edits the page.
    expect(screen.queryByText("Customise your invite")).toBeNull();
    expect(screen.queryByLabelText("Invite preview")).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();

    // Content: its first section, then whichever its strip chooses — a real
    // attribute toggle, not a CSS class the DOM can't see. Regex name match:
    // with `EMPTY_CUSTOMISATION` the Hero tab's name is "Hero (hidden — empty)".
    setView("content");
    expect(shown()).toEqual(["invite-hero"]);
    fireEvent.click(within(sectionStrip()).getByRole("tab", { name: /^Welcome/ }));
    expect(shown()).toEqual(["invite-welcome"]);

    // A trip to another view keeps the section chosen.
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
    for (const id of ["invite-design", "invite-look", "invite-message"]) {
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
    // Only the chosen tab is in the Tab order (roving tabindex).
    expect(tab(/^Hero/).tabIndex).toBe(0);
    expect(tab(/^Our story/).tabIndex).toBe(-1);

    // Manual activation, as every strip: passing over a section shows nothing.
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

/**
 * The builder on a phone (below a 30rem panel; `compact` alone, with no
 * shell): one glass pill naming the place — a view, or under Content the
 * section, a hidden one marked and named so — in place of both strips, and a
 * menu of the two tiers the strips draw, each one choice: the four views, then
 * Content's six sections. A row moves to the place chosen and closes. Where the pill sits in the bar, and that the
 * module's strip hides only once it has mounted, are the browser tier's
 * (`GuestsStack.browser.test.tsx`, the tiers block).
 */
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
  // Kobalte hands the page back to assistive tech a moment after a menu
  // closes, so the trigger is found again by waiting.
  const openMenu = async () => fireEvent.pointerDown(await waitFor(() => trigger()), { button: 0 });

  /** What `root` draws that holds no words — which is what a status dot is,
   *  whatever its class — leaving out the eye-off icon, the chevron and their
   *  parts. Every other mark on the pill is a word, so this is empty. */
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

    // Under Content the pill names the section, and a hidden one says so:
    // the eye-off icon to the eye, the state's words in the name.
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
    // Two groups, as the two strips: the views, every one an alternative to
    // the others, then the sections under their eyebrow.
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
    // Off Content, no section is the chosen place.
    expect(checked(/^Hero/)).toBe("false");

    // A section moves to Content, onto that section. (Kobalte chooses a row
    // on pointerup.)
    fireEvent.pointerUp(screen.getByRole("menuitemradio", { name: "Welcome" }), { button: 0 });
    await waitFor(() => expect(view()).toBe("content"));
    expect(document.getElementById("invite-welcome")!.hidden).toBe(false);
    // A way between places closes once it has moved.
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // On Content both tiers carry a choice: the view and its section.
    await openMenu();
    await waitFor(() => expect(checked("Content")).toBe("true"));
    expect(checked("Welcome")).toBe("true");
    expect(checked("Template")).toBe("false");
    fireEvent.pointerUp(screen.getByRole("menuitemradio", { name: "Style" }), { button: 0 });
    await waitFor(() => expect(view()).toBe("style"));
    expect(document.getElementById("invite-look")!.hidden).toBe(false);

    // Content, from another view, comes back to the section left on.
    await openMenu();
    fireEvent.pointerUp(
      await waitFor(() => screen.getByRole("menuitemradio", { name: "Content" })),
      { button: 0 },
    );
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
  // The narrow Preview button awaits the Gilded wave's `import()` before it
  // mounts the frame, and `fireEvent.click` sends none of the pointer or focus
  // events that warm it. Cold, that load can outlast `waitFor`'s one second on
  // a loaded runner, so it is loaded here, inside the hook's own budget
  // (wiki/conventions/testing-patterns.md, "A `lazy()` component's first
  // render in a test").
  beforeAll(async () => {
    await import("@cire/waves/gilded");
  });
  afterEach(() => {
    cleanup();
    resetOrganiserMocks();
    vi.unstubAllGlobals();
  });

  /** A ResizeObserver that reports one fixed CONTENT-box width on observe —
   *  the same box a container query evaluates. */
  function stubResizeObserver(width: number) {
    class FixedWidthResizeObserver {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe() {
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

  /** The inline per-section previews, counted inside the five section cards that
   *  carry one. Scoped rather than counted globally because `PaletteField`'s
   *  swatch strip — always mounted, in the Look card — uses the same label. */
  const inlinePreviewCount = () =>
    ["invite-hero", "invite-story", "invite-welcome", "invite-events", "invite-closing"]
      .map((id) => within(document.getElementById(id)!).queryAllByText("Live preview").length)
      .reduce((total, n) => total + n, 0);

  it("opens the composed preview over the builder from the narrow Preview button, and goes back", async () => {
    stubResizeObserver(600);
    await renderBuilder();
    const builder = screen.getByText("Customise your invite").closest("section")!;
    const frame = () => document.querySelector<HTMLElement>("[data-preview-frame]");

    // Closed, the frame is not mounted, so it takes no token writes.
    expect(frame()).toBeNull();
    expect(builder.hasAttribute("inert")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    // happy-dom has no View Transitions, so the frame fades in: the path a
    // browser without them takes.
    const region = await waitFor(() => screen.getByRole("region", { name: "Live preview" }));
    expect(region).toBe(frame());
    // The same composed preview the side pane renders, and the only one.
    expect(within(region).getByLabelText("Invite preview")).toBeInTheDocument();
    expect(screen.getAllByLabelText("Invite preview")).toHaveLength(1);
    // Outside the builder, which goes inert under it.
    expect(builder.contains(region)).toBe(false);
    expect(builder.hasAttribute("inert")).toBe(true);
    await waitFor(() => screen.getByRole("button", { name: "Back to editing" }));
    // Focus lands on the region itself; it draws no heading of its own, since
    // the pane's first line already names it.
    expect(document.activeElement).toBe(region);
    expect(within(region).queryByRole("heading", { name: "Live preview" })).toBeNull();

    // Escape goes back, as the modal's did, and focus returns to the button.
    fireEvent.keyDown(region, { key: "Escape" });
    await waitFor(() => expect(frame()).toBeNull());
    expect(builder.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Preview" }));

    // And so does the button, by its new name.
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    fireEvent.click(await waitFor(() => screen.getByRole("button", { name: "Back to editing" })));
    await waitFor(() => expect(frame()).toBeNull());
    expect(screen.getByRole("button", { name: "Preview" })).toBeInTheDocument();
  });

  it("mounts only the composed pane on a wide builder", async () => {
    // 1200px content box, past the 56rem (896px) `@4xl/builder` crossover.
    stubResizeObserver(1200);
    await renderBuilder();

    expect(screen.getByLabelText("Invite preview")).toBeInTheDocument();
    expect(inlinePreviewCount()).toBe(0);
  });

  it("mounts only the ACTIVE section's inline preview on a narrow builder", async () => {
    stubResizeObserver(600);
    await renderBuilder();

    expect(screen.queryByLabelText("Invite preview")).not.toBeInTheDocument();
    // Design (the default tab) has no inline preview at all.
    expect(inlinePreviewCount()).toBe(0);

    // Switching tabs mounts exactly the active section's preview — a
    // hidden tab's inline preview is unmounted, not merely hidden, so it
    // isn't re-rendering on every keystroke for no one to see.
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

  /**
   * The closing crop has to REACH the preview. `SectionSample` degrades silently
   * without it — the uncropped `<img>` branch still renders something plausible
   * — so deleting either wiring line (the `closingSlot` memo's `imageCrop`, or
   * the prop on the inline sample) restores the pre-branch lie, "what you frame
   * is not what publishes", with the whole suite green. The `SectionSample` unit
   * tests pass the prop directly and structurally cannot see this seam.
   */
  const WITH_CLOSING_CROP = {
    ...EMPTY_CUSTOMISATION,
    footer: {
      message: null,
      imageUrl: "/api/organiser/weddings/wed_1/invite/image/footer?v=3",
      // 2:1 pixel aspect — (0.5·1000) / (0.5·500).
      imageCrop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5, natW: 1000, natH: 500 },
    },
  };

  /** The preview band, asserted to be the CROPPED render: only that path sets an
   *  aspect-ratio and a background-image. */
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

    // The pass-through the pane adds on top of the inline path: its own
    // `PreviewPaneProps["closing"].imageCrop` field.
    expect(await waitFor(() => expectCroppedBand())).toBeInTheDocument();
  });

  it("keeps the crossover on the same content box as @4xl/builder", async () => {
    // Exactly 56rem at the root 16px `global.css` pins: the container query is
    // `width >= 56rem`, so this width is WIDE. One pixel less is not.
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
    // No width reported (and a 0-width report means `display: none`, not
    // narrow) — unmounting a layer we can't measure could leave the organiser with no
    // preview at all, so the CSS classes stay in charge and both are mounted.
    // The inline layer is additionally gated to the active tab, so
    // switch to one that carries a preview to exercise the overlap.
    // An observer that never reports: the builder never learns its width.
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
      // A native checkbox: the input itself takes keyboard focus, so the
      // dashboard's `:focus-visible` ring lands on something visible.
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
    // Hiding the section does not stop its photo serving at its own address,
    // so the line must not promise privacy.
    expect(reasonIn("invite-story")?.textContent).toMatch(/does not make its photo private/);
    // The other two are untouched.
    expect(stateOf("invite-hero")).toBe("shown");
    expect(reasonIn("invite-hero")).toBeNull();
  });

  // Switched on but empty renders nothing on the guest invite, so the builder
  // has to say why the section is hidden and what would show it.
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
    // Copy and theme were untouched, so neither was sent.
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
    // The reset also cleared the title, so the hero is now on but empty.
    expect(stateOf("invite-hero")).toBe("empty");
  });

  it("switches Our Story back on when that section is reset", async () => {
    await renderWith({ ...FILLED, visibility: { hero: true, story: false, footer: true } });
    await openSection(/^Our story/);
    fireEvent.click(within(panel("invite-story")).getByRole("button", { name: "Reset section" }));
    await waitFor(() => expect(switchIn("invite-story").checked).toBe(true));
    expect(stateOf("invite-story")).toBe("empty");
    // The hero kept its own switch.
    expect(switchIn("invite-hero").checked).toBe(true);
  });

  // The composed preview is fed from the builder's own state, so it has to
  // follow the switch through that wiring, not just when handed a state.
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
    authFetchMock.mockResolvedValueOnce(json(FILLED)); // text save
    authFetchMock.mockResolvedValueOnce(json({ error: "Internal error" }, 500)); // visibility save

    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "Anita & Ben" } });
    fireEvent.click(switchIn("invite-story"));
    const save = screen.getByText("Save invite") as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);

    await waitFor(() => expect(screen.getByText("Internal error")).toBeTruthy());
    // Text first, then visibility — the documented order.
    expect(String(authFetchMock.mock.calls[1][0])).toMatch(/\/invite\/text$/);
    expect(String(authFetchMock.mock.calls[2][0])).toMatch(/\/invite\/visibility$/);
    screen.getByText("Unsaved changes");

    // The text half is saved; a retry sends the switches alone.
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
    // The tab's accessible name carries the state, in `SECTION_STATE_LABELS`' words.
    const closingTab = within(sectionStrip()).getByRole("tab", {
      name: "Closing (hidden — switched off)",
    });
    const heroTab = within(sectionStrip()).getByRole("tab", { name: "Hero" });
    expect(closingTab.querySelector("[data-hidden-icon]")).not.toBeNull();
    expect(heroTab.querySelector("[data-hidden-icon]")).toBeNull();

    // Chosen, it keeps the mark: hidden never reads as merely chosen.
    fireEvent.click(closingTab);
    expect(closingTab.getAttribute("aria-selected")).toBe("true");
    expect(closingTab.querySelector("[data-hidden-icon]")).not.toBeNull();
  });

  it("marks a switched-off tab that has content, and lifts the mark when switched back on", async () => {
    setView("content");
    await renderWith({ ...FILLED, visibility: { hero: true, story: false, footer: true } });
    const storyTab = () => within(sectionStrip()).getByRole("tab", { name: /^Our story/ });

    // Switched off with content in it: marked, the same as switched on but
    // empty — both mean "guests will not see this section", and the name says
    // which reason. Its label keeps the idle ink: the icon is the cue.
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
    // The FAQ is one of Content's sections.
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
    // A write route's response carries no entries.
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION));
    fireEvent.input(screen.getByLabelText("Couple title"), { target: { value: "A & B" } });
    fireEvent.click(screen.getByText("Save invite"));
    await waitFor(() => screen.getByText("All changes saved"));

    expect(state()).toBe("shown");
    expect(within(panel()).getByText("Are children invited?")).toBeInTheDocument();
  });

  it("keeps its entries when an image upload reloads the customisation", async () => {
    authFetchMock.mockResolvedValueOnce(json({ ...EMPTY_CUSTOMISATION, faqs: FAQS })); // first load
    authFetchMock.mockResolvedValueOnce(json({ ok: true })); // upload
    authFetchMock.mockResolvedValueOnce(json(EMPTY_CUSTOMISATION)); // reload, no entries
    const { container } = render(() => <InviteBuilder {...WEDDING} />);
    await waitFor(() => expect(document.getElementById("invite-faq")?.dataset.state).toBeTruthy());

    const input = container.querySelector('#invite-hero input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [new File(["x"], "hero.jpg", { type: "image/jpeg" })],
    });
    fireEvent.change(input);

    await waitFor(() => expect(authFetchMock).toHaveBeenCalledTimes(3));
    // The reload asks for the customisation alone.
    expect(String(authFetchMock.mock.calls[2]![0])).toBe(
      "https://api.test/api/organiser/weddings/wed_1/invite",
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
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

    // Nothing the save bar can save…
    expect(screen.getByText("All changes saved")).toBeInTheDocument();
    expect((screen.getByText("Save invite") as HTMLButtonElement).disabled).toBe(true);
    // …but leaving would lose the typing, so navigation asks.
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
    // The next visit opens on the list with the new question, without a read.
    expect(inviteAccessor("wed_1")()?.faqs).toEqual([FAQS[0]]);
  });
});
