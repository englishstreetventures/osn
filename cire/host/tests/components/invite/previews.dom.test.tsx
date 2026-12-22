import { headingSizeCss, typographyVar } from "@cire/theme";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  HeroPreview,
  HeroSample,
  LEGACY_CROP_ASPECT,
  SectionPreview,
  SectionSample,
} from "../../../src/components/invite/previews";
import { CROP_ASPECT } from "../../../src/lib/image-crop";
import { captureDeclaredStyles } from "../../test-support/declared-style";

vi.mock("../../../src/lib/api", async () => {
  const actual =
    await vi.importActual<typeof import("../../../src/lib/api")>("../../../src/lib/api");
  return { ...actual, apiUrl: (path: string) => `https://api.test${path}` };
});

describe("SectionSample", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const props = {
    surface: "var(--color-bg)",
    eyebrow: "Celebrate With Us",
    heading: "Your Events",
    body: "Your events, from the spreadsheet import.",
    card: { name: "Ceremony", meta: "Saturday, 4pm" },
  };

  it("carries the body weight + style on the wrapper, so they cascade", () => {
    const { container } = render(() => <SectionSample {...props} />);
    const wrapper = container.firstElementChild as HTMLElement;

    expect(wrapper.className).toContain("[font-weight:var(--invite-body-weight,400)]");
    expect(wrapper.className).toContain("[font-style:var(--invite-body-style,normal)]");
    expect(wrapper.getAttribute("style")).toContain("font-family: var(--font-body)");
  });

  it("leaves the body line to inherit, rather than pinning the pair on it", () => {
    render(() => <SectionSample {...props} />);
    const body = screen.getByText(props.body);

    expect(body.getAttribute("style")).toContain("color:var(--color-text-muted)");
    expect(body.getAttribute("style")).not.toContain("font-weight");
    expect(body.getAttribute("style")).not.toContain("font-style");
    expect(body.className).not.toContain("invite-body-weight");
  });

  it("follows the heading variables, with the packs' base look as fallbacks", () => {
    const styles = captureDeclaredStyles();
    render(() => <SectionSample {...props} />);
    const heading = styles.of(screen.getByText(props.heading));

    expect(heading["font-size"]).toBe(headingSizeCss("1.5rem"));
    expect(heading["font-weight"]).toBe(typographyVar("headingWeight"));
    expect(heading["font-style"]).toBe(typographyVar("headingStyle"));
  });

  it("renders the closing image edge to edge, as the guest band does", () => {
    const { container } = render(() => (
      <SectionSample {...props} imageUrl="/api/organiser/weddings/wed_1/invite/image/footer?v=7" />
    ));
    const img = container.querySelector("img") as HTMLImageElement;

    expect(img.getAttribute("src")).toBe(
      "https://api.test/api/organiser/weddings/wed_1/invite/image/footer?v=7&variant=card",
    );
    expect(img.hasAttribute("crossorigin")).toBe(false);
    expect(img.className).toContain("w-full");
    expect(img.className).toContain("object-cover");
    expect(img.className).not.toContain("w-10");
    expect(img.className).toContain("max-h-24");
    expect(img.className).toContain("shrink-0");
    expect((img.parentElement as HTMLElement).className).not.toContain("p-4");
  });

  it("previews the CROP the organiser saved, at the shape it will publish", () => {
    const { container } = render(() => (
      <SectionSample
        {...props}
        imageUrl="/api/organiser/weddings/wed_1/invite/image/footer?v=7"
        imageCrop={{ x: 0.1, y: 0.1, w: 0.5, h: 0.5, natW: 1000, natH: 500 }}
      />
    ));
    const band = container.querySelector("[role='img']") as HTMLElement;

    expect(container.querySelector("img")).toBeNull();
    expect(band.style.getPropertyValue("background-image")).toContain(
      "https://api.test/api/organiser/weddings/wed_1/invite/image/footer?v=7&variant=card",
    );
    expect(band.style.getPropertyValue("background-size")).toBe("200.0000%");
    expect(band.style.getPropertyValue("aspect-ratio")).toBe("2 / 1");
    expect(band.className).toContain("w-full");
    expect((band.parentElement as HTMLElement).className).not.toContain("p-4");
  });

  it("bounds a tall preview crop by width, so the framing is never clipped", () => {
    const { container } = render(() => (
      <SectionSample
        {...props}
        imageUrl="/api/organiser/weddings/wed_1/invite/image/footer?v=7"
        imageCrop={{ x: 0, y: 0, w: 0.4, h: 0.5, natW: 1000, natH: 1000 }}
      />
    ));
    const band = container.querySelector("[role='img']") as HTMLElement;

    expect(band.className).toContain("w-full");
    expect(band.style.getPropertyValue("max-width")).toMatch(/^calc\(.*rem.*\)$/);
    expect(band.style.getPropertyValue("max-height")).toBe("");
  });

  it("previews a legacy dims-less crop at the same shape the invite falls back to", () => {
    const { container } = render(() => (
      <SectionSample
        {...props}
        imageUrl="/api/organiser/weddings/wed_1/invite/image/footer?v=7"
        imageCrop={{ x: 0, y: 0, w: 0.5, h: 0.5 }}
      />
    ));
    const band = container.querySelector("[role='img']") as HTMLElement;
    expect(band.style.getPropertyValue("aspect-ratio")).toBe(`${16 / 9} / 1`);
  });

  it("keeps the closing band's fallback shape in step with the crop editor", () => {
    expect(LEGACY_CROP_ASPECT).toBe(CROP_ASPECT.footer);
  });

  it("names the closing image identically whether or not a crop is saved", () => {
    const cropped = render(() => (
      <SectionSample
        {...props}
        imageUrl="/api/organiser/weddings/wed_1/invite/image/footer?v=7"
        imageCrop={{ x: 0.1, y: 0.1, w: 0.5, h: 0.5, natW: 1000, natH: 500 }}
      />
    ));
    expect(
      (cropped.container.querySelector("[role='img']") as HTMLElement).getAttribute("aria-label"),
    ).toBe("Closing section artwork");
    cleanup();

    const plain = render(() => (
      <SectionSample {...props} imageUrl="/api/organiser/weddings/wed_1/invite/image/footer?v=7" />
    ));
    expect((plain.container.querySelector("img") as HTMLElement).getAttribute("alt")).toBe(
      "Closing section artwork",
    );
  });

  it("keeps the sample's padding on the content block, not on the band", () => {
    const { container } = render(() => <SectionSample {...props} />);
    const content = screen.getByText(props.body).parentElement as HTMLElement;
    expect(content.className).toContain("p-4");
    expect(content.className).toContain("text-center");
    expect(content.className).toContain("items-center");
    expect((container.firstElementChild as HTMLElement).className).not.toContain("p-4");
  });
});

describe("HeroSample", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("follows the heading variables on the title, fallbacks intact", () => {
    const styles = captureDeclaredStyles();
    const { container } = render(() => (
      <HeroSample
        imageUrl={null}
        title="Anita & Ben"
        heroBlur={28}
        backdropOpacity={0}
        backdropBlur={0}
        surface="var(--color-bg)"
      />
    ));
    const title = screen.getByText("Anita & Ben");
    const style = styles.of(title);

    expect(style["font-size"]).toBe(headingSizeCss("clamp(1.25rem,9cqi,2rem)"));
    expect(style["font-weight"]).toBe(typographyVar("headingWeight"));
    expect(style["font-style"]).toBe(typographyVar("headingStyle"));
    expect(title.className).not.toContain("italic");
    expect(container.firstElementChild?.className).toContain("@container");
    expect(title.className).not.toContain("font-light");
  });
});

describe("frame-aware shape", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const hero = {
    imageUrl: null,
    title: "Anita & Ben",
    heroBlur: 28,
    backdropOpacity: 0,
    backdropBlur: 0,
    surface: "var(--color-bg)",
  };
  const section = {
    surface: "var(--color-bg)",
    eyebrow: "Celebrate With Us",
    heading: "Your Events",
    body: "Your events, from the spreadsheet import.",
  };

  it("centres classic's hero title, anchors gala's bottom-left, and draws atelier's arch", () => {
    const classic = render(() => <HeroSample {...hero} frame="classic" />);
    expect(classic.container.firstElementChild?.className).toContain("items-center");
    expect(classic.container.querySelector("[data-preview-arch]")).toBeNull();
    cleanup();

    const gala = render(() => <HeroSample {...hero} frame="gala" />);
    const frame = gala.container.firstElementChild!.className;
    expect(frame).toContain("items-start");
    expect(frame).toContain("justify-end");
    expect(frame).not.toContain("items-center");
    expect(screen.getByText("Anita & Ben").className).toContain("text-left");
    cleanup();

    const atelier = render(() => <HeroSample {...hero} frame="atelier" />);
    expect(atelier.container.firstElementChild?.className).toContain("items-center");
    expect(atelier.container.querySelector("[data-preview-arch]")).toBeTruthy();
  });

  it("previews an unknown or absent frame as the default pack, never as nothing", () => {
    const { container } = render(() => <HeroSample {...hero} frame="not-a-frame" />);
    expect(container.firstElementChild?.className).toContain("items-center");
    cleanup();
    const bare = render(() => <HeroSample {...hero} />);
    expect(bare.container.firstElementChild?.className).toContain("items-center");
  });

  it("centres classic's and atelier's section copy and left-aligns gala's", () => {
    const classic = render(() => <SectionSample {...section} frame="classic" />);
    expect(classic.container.querySelector(".text-center")).toBeTruthy();
    cleanup();

    const atelier = render(() => <SectionSample {...section} frame="atelier" />);
    expect(atelier.container.querySelector(".text-center")).toBeTruthy();
    cleanup();

    const gala = render(() => <SectionSample {...section} frame="gala" />);
    expect(gala.container.querySelector(".text-left")).toBeTruthy();
    expect(gala.container.querySelector(".text-center")).toBeNull();
  });

  it("draws the events hairline only for packs that have one", () => {
    const classic = render(() => <SectionSample {...section} frame="classic" rule />);
    expect(classic.container.querySelector("hr")).toBeNull();
    cleanup();

    const gala = render(() => <SectionSample {...section} frame="gala" rule />);
    expect(gala.container.querySelector("hr")).toBeTruthy();
    cleanup();

    const atelier = render(() => <SectionSample {...section} frame="atelier" rule />);
    expect(atelier.container.querySelector("hr")).toBeTruthy();
    cleanup();

    const galaStory = render(() => <SectionSample {...section} frame="gala" />);
    expect(galaStory.container.querySelector("hr")).toBeNull();
  });

  it("insets gala's and atelier's code-entry blocks as cards, leaving classic's a full band", () => {
    const classic = render(() => <SectionSample {...section} frame="classic" panel />);
    const classicBlock = classic.getByText(section.heading).parentElement!;
    expect(classicBlock.classList.contains("p-4")).toBe(true);
    expect(classicBlock.className).not.toContain("border");
    cleanup();

    const gala = render(() => <SectionSample {...section} frame="gala" panel />);
    const galaBlock = gala.getByText(section.heading).parentElement!;
    expect(galaBlock.classList.contains("border")).toBe(true);
    expect(galaBlock.classList.contains("m-4")).toBe(true);
    expect(galaBlock.classList.contains("rounded-ui-lg")).toBe(true);
    cleanup();

    const atelier = render(() => <SectionSample {...section} frame="atelier" panel />);
    const atelierBlock = atelier.getByText(section.heading).parentElement!;
    expect(atelierBlock.classList.contains("border")).toBe(true);
    expect(atelierBlock.classList.contains("mx-auto")).toBe(true);
    expect(atelierBlock.classList.contains("rounded-ui-lg")).toBe(true);
  });
});

describe("inline preview wrappers forward the frame", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("HeroPreview renders gala's bottom-left hero, not classic's centred one", () => {
    render(() => (
      <HeroPreview
        imageUrl={null}
        title="Anita & Ben"
        heroBlur={28}
        backdropOpacity={0}
        backdropBlur={0}
        tokens={{}}
        surface="var(--color-bg)"
        frame="gala"
      />
    ));
    const frame = screen.getByLabelText("Hero preview");
    expect(frame.querySelector(".items-start")).toBeTruthy();
    expect(frame.querySelector(".justify-end")).toBeTruthy();
    expect(within(frame).getByText("Anita & Ben").className).toContain("text-left");
  });

  it("HeroPreview still centres for classic", () => {
    render(() => (
      <HeroPreview
        imageUrl={null}
        title="Anita & Ben"
        heroBlur={28}
        backdropOpacity={0}
        backdropBlur={0}
        tokens={{}}
        surface="var(--color-bg)"
        frame="classic"
      />
    ));
    const frame = screen.getByLabelText("Hero preview");
    expect(frame.querySelector(".items-center")).toBeTruthy();
    expect(frame.querySelector(".justify-end")).toBeNull();
  });

  it("SectionPreview forwards design + rule (gala's events hairline)", () => {
    render(() => (
      <SectionPreview
        label="Events Section"
        tokens={{}}
        surface="var(--color-bg)"
        eyebrow="Celebrate With Us"
        heading="Your Events"
        body="Your events, from the spreadsheet import."
        frame="gala"
        rule
      />
    ));
    const frame = screen.getByLabelText("Events Section preview");
    expect(frame.querySelector(".text-left")).toBeTruthy();
    expect(frame.querySelector("hr")).toBeTruthy();
  });

  it("SectionPreview forwards panel (gala's inset code-entry card)", () => {
    render(() => (
      <SectionPreview
        label="Code Entry & Welcome"
        tokens={{}}
        surface="var(--color-bg)"
        eyebrow="Your Invitation"
        heading="Enter your code"
        body="We are delighted to invite you."
        frame="gala"
        panel
      />
    ));
    const block = screen.getByLabelText("Code Entry & Welcome preview").querySelector(".m-4")!;
    expect(block.className).toContain("border");
  });

  it("SectionPreview leaves classic a full band with no rule", () => {
    render(() => (
      <SectionPreview
        label="Events Section"
        tokens={{}}
        surface="var(--color-bg)"
        eyebrow="Celebrate With Us"
        heading="Your Events"
        body="Your events, from the spreadsheet import."
        frame="classic"
        rule
        panel
      />
    ));
    const frame = screen.getByLabelText("Events Section preview");
    expect(frame.querySelector("hr")).toBeNull();
    expect(frame.querySelector(".m-4")).toBeNull();
  });
});
