import { render, cleanup, fireEvent, within } from "@tools/solid-testing";
import { flush } from "solid-js";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";

import { MapPreview } from "../../src/components/MapPreview";
import type { EventSummary } from "../../src/components/types";
import { defaultGrants } from "../../src/lib/consent/record";
import { grantCategory, saveConsent, setReloadPageForTest } from "../../src/lib/consent/store";
import { resetConsentForTest, seedConsentForTest } from "../test-support/consent";

const baseEvent: EventSummary = {
  id: "9f7a2c14-1b3d-4e5f-8a01-000000000001",
  name: "Mehndi",
  description: "An evening of henna",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane, Strathfield",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

function openMaps(container: HTMLElement): Record<string, HTMLAnchorElement> {
  fireEvent.click(within(container).getByRole("button", { name: "Open in maps" }));
  return Object.fromEntries(
    within(container)
      .getAllByRole("menuitem")
      .map((item) => [item.textContent ?? "", item as HTMLAnchorElement]),
  );
}

const GOOGLE_SEARCH = "https://www.google.com/maps/search/?api=1&query=";

describe("MapPreview", () => {
  beforeEach(resetConsentForTest);

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    resetConsentForTest();
  });

  it("shows the address alone when it already starts with the venue's name", () => {
    const paragraphs = (venueName: string, address: string) =>
      [
        ...render(() => (
          <MapPreview event={{ ...baseEvent, venueName, address }} />
        )).container.querySelectorAll("p"),
      ].map((p) => p.textContent);

    expect(paragraphs("the grounds", "The Grounds of Alexandria, 7a Huntley St")).toEqual([
      "The Grounds of Alexandria, 7a Huntley St",
    ]);
    cleanup();
    expect(paragraphs("Hall", "Hallstrom Rd, Willoughby")).toEqual([
      "Hall",
      "Hallstrom Rd, Willoughby",
    ]);
  });

  it("has one control for the venue in both branches, and the drawn card is not one", () => {
    const card = render(() => <MapPreview event={baseEvent} />);
    expect(card.container.querySelectorAll("a, button")).toHaveLength(1);
    const drawn = card.container.querySelector('[aria-hidden="true"].h-24');
    expect(drawn, "the drawn card").not.toBeNull();
    expect(drawn!.closest("a, button")).toBeNull();
    cleanup();

    vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", "test-embed-key");
    seedConsentForTest({ maps: true });
    const embed = render(() => <MapPreview event={baseEvent} />);
    expect(embed.container.querySelector("iframe")).not.toBeNull();
    expect(embed.container.querySelectorAll("a, button")).toHaveLength(1);
  });

  it("names the trigger by its visible words, in both branches, with no arrow", () => {
    const card = render(() => <MapPreview event={baseEvent} />);
    const trigger = card.getByRole("button", { name: "Open in maps" });
    expect(trigger.getAttribute("aria-label")).toBeNull();
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger.textContent).toBe("Open in maps");
    cleanup();

    vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", "test-embed-key");
    seedConsentForTest({ maps: true });
    const embed = render(() => <MapPreview event={baseEvent} />);
    expect(
      embed.getByRole("button", { name: "Open in maps" }).getAttribute("aria-label"),
    ).toBeNull();
  });

  it("renders nothing when there is no address or mapsUrl", () => {
    const { container } = render(() => (
      <MapPreview event={{ ...baseEvent, address: null, mapsUrl: null }} />
    ));
    expect(container.querySelector("a")).toBeNull();
  });

  it("still renders when the address is absent but a mapsUrl is supplied", () => {
    const url = "https://maps.google.com/?q=somewhere";
    const { getByRole, container } = render(() => (
      <MapPreview event={{ ...baseEvent, address: null, mapsUrl: url }} />
    ));
    const link = getByRole("link", { name: "Open in maps" }) as HTMLAnchorElement;
    expect(link.href).toBe(url);
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer");
    expect(link.querySelector('[aria-hidden="true"]')?.textContent).toBe("↗");
    expect(container.querySelector("button")).toBeNull();
    expect(container.querySelector("p")).toBeNull();
  });

  it("names the venue when it has a name and no address, and searches for the name", () => {
    const { container } = render(() => (
      <MapPreview event={{ ...baseEvent, venueName: "The Glasshouse", address: null }} />
    ));
    expect([...container.querySelectorAll("p")].map((p) => p.textContent)).toEqual([
      "The Glasshouse",
    ]);
    expect(openMaps(container)["Google Maps"]!.href).toBe(
      `${GOOGLE_SEARCH}${encodeURIComponent("The Glasshouse")}`,
    );
  });

  it("never renders a javascript: mapsUrl, falling back to the safe maps searches", () => {
    const { container } = render(() => (
      <MapPreview event={{ ...baseEvent, mapsUrl: "javascript:alert(1)" }} />
    ));
    const items = openMaps(container);
    expect(Object.keys(items)).toEqual(["Google Maps", "Apple Maps", "Waze"]);
    for (const item of Object.values(items)) {
      expect(item.href.startsWith("https://")).toBe(true);
      expect(item.href).not.toContain("javascript:");
    }
    expect(items["Google Maps"]!.href).toBe(
      `${GOOGLE_SEARCH}${encodeURIComponent("12 Banksia Lane, Strathfield")}`,
    );
    expect(container.querySelector('[href^="javascript:"]')).toBeNull();
  });

  describe("with PUBLIC_GOOGLE_MAPS_EMBED_KEY configured, third-party content ALLOWED", () => {
    const KEY = "test-embed-key";

    beforeEach(() => seedConsentForTest({ maps: true }));

    it("renders a Google Maps Embed iframe keyed on the encoded address", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container } = render(() => <MapPreview event={baseEvent} />);

      const iframe = container.querySelector("iframe");
      expect(iframe).not.toBeNull();
      const src = iframe!.getAttribute("src") ?? "";
      expect(src).toContain("https://www.google.com/maps/embed/v1/place?");
      expect(src).toContain(`key=${encodeURIComponent(KEY)}`);
      expect(src).toContain(`q=${encodeURIComponent("12 Banksia Lane, Strathfield")}`);
    });

    it("gives the iframe an accessible title, lazy loading, and a safe referrerpolicy", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container } = render(() => <MapPreview event={baseEvent} />);

      const iframe = container.querySelector("iframe")!;
      expect(iframe.getAttribute("title")).toBe("Map of 12 Banksia Lane, Strathfield");
      expect(iframe.getAttribute("loading")).toBe("lazy");
      expect(iframe.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
      const sandbox = iframe.getAttribute("sandbox") ?? "";
      expect(sandbox).toContain("allow-scripts");
      expect(sandbox).toContain("allow-same-origin");
      expect(sandbox).not.toContain("allow-top-navigation");
    });

    it("names the map after the venue when it has a name", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container } = render(() => (
        <MapPreview event={{ ...baseEvent, venueName: "The Glasshouse" }} />
      ));
      expect(container.querySelector("iframe")!.getAttribute("title")).toBe(
        "Map of The Glasshouse",
      );
    });

    it("keeps the maps menu beside the iframe, with every map app", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container, getByText } = render(() => <MapPreview event={baseEvent} />);

      expect(container.querySelector("iframe")).not.toBeNull();
      const items = openMaps(container);
      expect(Object.keys(items)).toEqual(["Google Maps", "Apple Maps", "Waze"]);
      expect(items["Google Maps"]!.href).toBe(
        `${GOOGLE_SEARCH}${encodeURIComponent("12 Banksia Lane, Strathfield")}`,
      );
      expect(items["Google Maps"]!.target).toBe("_blank");
      expect(items["Google Maps"]!.rel).toBe("noopener noreferrer");
      expect(getByText("12 Banksia Lane, Strathfield")).toBeTruthy();
    });

    it("offers the organiser's mapsUrl beside the iframe", () => {
      const url = "https://maps.apple.com/?address=12+Banksia+Lane";
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container } = render(() => <MapPreview event={{ ...baseEvent, mapsUrl: url }} />);

      expect(container.querySelector("iframe")).not.toBeNull();
      expect(openMaps(container)["Apple Maps"]!.href).toBe(url);
    });

    it("falls back to the CSS card (no iframe) when there is no address to query", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container, getByRole } = render(() => (
        <MapPreview
          event={{
            ...baseEvent,
            address: null,
            mapsUrl: "https://maps.google.com/?q=somewhere",
          }}
        />
      ));
      expect(container.querySelector("iframe")).toBeNull();
      expect(getByRole("link")).toBeTruthy();
    });
  });

  describe("with PUBLIC_GOOGLE_MAPS_EMBED_KEY configured, no decision made yet", () => {
    const KEY = "test-embed-key";

    it("makes NO request to Google before the guest has allowed third-party content", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container } = render(() => <MapPreview event={baseEvent} />);

      expect(container.querySelector("iframe")).toBeNull();
    });

    it("shows the CSS map card meanwhile, with the venue and its maps menu", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container, getByText } = render(() => <MapPreview event={baseEvent} />);

      expect(getByText("12 Banksia Lane, Strathfield")).toBeTruthy();
      expect(openMaps(container)["Google Maps"]!.href.startsWith(GOOGLE_SEARCH)).toBe(true);
    });

    it("still renders nothing when no key is configured", () => {
      const { container } = render(() => <MapPreview event={baseEvent} />);
      expect(container.querySelector("iframe")).toBeNull();
    });
  });

  describe("with PUBLIC_GOOGLE_MAPS_EMBED_KEY configured, third-party content REFUSED", () => {
    const KEY = "test-embed-key";

    beforeEach(() => seedConsentForTest({ maps: false }));

    it("makes NO request to Google once the guest has switched it off", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container } = render(() => <MapPreview event={baseEvent} />);

      expect(container.querySelector("iframe")).toBeNull();
    });

    it("falls back to the CSS map card, not a bare permission notice", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container, getByText } = render(() => <MapPreview event={baseEvent} />);

      expect(getByText("12 Banksia Lane, Strathfield")).toBeTruthy();
      expect(openMaps(container)["Google Maps"]!.href.startsWith(GOOGLE_SEARCH)).toBe(true);
    });

    it("swaps the CSS card for the live embed on the ALREADY-MOUNTED component", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container } = render(() => <MapPreview event={baseEvent} />);
      expect(container.querySelector("iframe")).toBeNull();

      grantCategory("maps");
      flush();

      expect(container.querySelector("iframe")).not.toBeNull();
    });

    it("tears the embed back down when consent is withdrawn from the live store", () => {
      seedConsentForTest({ maps: true });
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const { container } = render(() => <MapPreview event={baseEvent} />);
      expect(container.querySelector("iframe")).not.toBeNull();

      saveConsent({ ...defaultGrants(), maps: false });
      flush();

      expect(container.querySelector("iframe")).toBeNull();
    });

    it("does not reload the page when consent is withdrawn — the unmount already cleared the map", () => {
      seedConsentForTest({ maps: true });
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      const reload = vi.fn();
      setReloadPageForTest(reload);
      const { container } = render(() => <MapPreview event={baseEvent} />);
      expect(container.querySelector("iframe")).not.toBeNull();

      saveConsent({ ...defaultGrants(), maps: false });
      flush();

      expect(container.querySelector("iframe")).toBeNull();
      expect(reload).not.toHaveBeenCalled();
    });
  });

  describe("the venue line's wrapping contract", () => {
    const KEY = "test-embed-key";

    const addressClasses = (container: HTMLElement) => {
      const line = [...container.querySelectorAll("p")].find(
        (el) => el.textContent === "12 Banksia Lane, Strathfield",
      );
      expect(line, "no element carries the venue address").toBeTruthy();
      return line!.className;
    };

    it("lets the address wrap and bounds it, in the drawn-card branch", () => {
      const { container } = render(() => <MapPreview event={baseEvent} />);
      const classes = addressClasses(container);

      expect(classes).not.toMatch(/(^|\s)truncate(\s|$)/);
      expect(classes).toContain("wrap-anywhere");
      expect(classes).toContain("line-clamp-4");
    });

    it("lets the address wrap and bounds it, in the iframe branch", () => {
      vi.stubEnv("PUBLIC_GOOGLE_MAPS_EMBED_KEY", KEY);
      seedConsentForTest({ maps: true });
      const { container } = render(() => <MapPreview event={baseEvent} />);
      expect(container.querySelector("iframe")).not.toBeNull();

      const classes = addressClasses(container);
      expect(classes).not.toMatch(/(^|\s)truncate(\s|$)/);
      expect(classes).toContain("wrap-anywhere");
      expect(classes).toContain("line-clamp-4");
    });
  });
});
