import { CONSENT_VENDORS } from "@cire/ui/consent-vendors";
import { cleanup, fireEvent, render } from "@tools/solid-testing";
import { flush, onCleanup } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConsentGate } from "../../../src/components/consent/ConsentGate";
import { readConsentFromDocument } from "../../../src/lib/consent/cookie";
import { defaultGrants } from "../../../src/lib/consent/record";
import {
  consentPreferencesOpen,
  hydrateConsent,
  isCategoryGranted,
  saveConsent,
} from "../../../src/lib/consent/store";
import { resetConsentForTest, seedConsentForTest } from "../../test-support/consent";

function makeSpyChild() {
  const mounted = vi.fn();
  const Child = () => {
    mounted();
    return <div data-testid="gated">gated content</div>;
  };
  return { Child, mounted };
}

describe("ConsentGate", () => {
  beforeEach(resetConsentForTest);

  afterEach(() => {
    cleanup();
    resetConsentForTest();
  });

  it("does NOT construct its children for an undecided guest: an embed waits to be allowed", () => {
    const { Child, mounted } = makeSpyChild();
    const { queryByTestId } = render(() => (
      <ConsentGate category="pinterest" vendor="pinterest">
        <Child />
      </ConsentGate>
    ));

    expect(mounted).not.toHaveBeenCalled();
    expect(queryByTestId("gated")).toBeNull();
    expect(readConsentFromDocument()).toBeNull();
  });

  it("DOES construct its children once the guest has allowed the category", () => {
    seedConsentForTest({ pinterest: true });
    const { Child, mounted } = makeSpyChild();
    const { getByTestId } = render(() => (
      <ConsentGate category="pinterest" vendor="pinterest">
        <Child />
      </ConsentGate>
    ));

    expect(mounted).toHaveBeenCalledTimes(1);
    expect(getByTestId("gated")).toBeTruthy();
  });

  it("does not construct its children when the guest refused", () => {
    seedConsentForTest({ pinterest: false });
    const { Child, mounted } = makeSpyChild();
    render(() => (
      <ConsentGate category="pinterest" vendor="pinterest">
        <Child />
      </ConsentGate>
    ));

    expect(mounted).not.toHaveBeenCalled();
  });

  it("checks the switch it was given, not just any granted switch", () => {
    seedConsentForTest({ pinterest: true, maps: false });
    const { Child, mounted } = makeSpyChild();
    render(() => (
      <ConsentGate category="maps" vendor="google-maps">
        <Child />
      </ConsentGate>
    ));

    expect(mounted).not.toHaveBeenCalled();
  });

  describe("the default placeholder", () => {
    beforeEach(() => seedConsentForTest({ pinterest: false }));

    it("names the vendor and what it would do, in a sentence that reads", () => {
      const { container } = render(() => (
        <ConsentGate category="pinterest" vendor="pinterest">
          <div>content</div>
        </ConsentGate>
      ));

      expect(container.querySelector("p")?.textContent).toBe(
        "Content from Pinterest would appear here. It shows the couple's inspiration moodboard for an event's dress code.",
      );
      expect(container.textContent ?? "").toContain("IP address");
    });

    it("can say what every vendor does after “It”", () => {
      const firstWords = CONSENT_VENDORS.map((vendor) => vendor.purpose.split(" ")[0] ?? "");
      expect(firstWords.filter((word) => !/^[A-Z][a-z]+s$/.test(word))).toEqual([]);
    });

    it("offers allowing as a quiet choice, at a 44px target, beside Privacy choices", () => {
      const { getByRole } = render(() => (
        <ConsentGate category="pinterest" vendor="pinterest">
          <div>content</div>
        </ConsentGate>
      ));
      const allow = getByRole("button", { name: "Allow Pinterest moodboards" });
      expect(allow.className).not.toContain("base:hover:bg-ui-accent");
      expect(allow.className.split(/\s+/)).toContain("min-h-11");
      expect(getByRole("button", { name: "Privacy choices" }).className.split(/\s+/)).toContain(
        "min-h-11",
      );
    });

    it("grants the category — and persists it — when the allow button is clicked", () => {
      const { container, getByTestId } = render(() => (
        <ConsentGate category="pinterest" vendor="pinterest">
          <div data-testid="gated">content</div>
        </ConsentGate>
      ));

      fireEvent.click(container.querySelector("button")!);

      expect(getByTestId("gated")).toBeTruthy();
      expect(readConsentFromDocument()?.grants.pinterest).toBe(true);
    });

    it("grants ONLY the category it names", () => {
      const { container } = render(() => (
        <ConsentGate category="pinterest" vendor="pinterest">
          <div>content</div>
        </ConsentGate>
      ));
      fireEvent.click(container.querySelector("button")!);

      const grants = readConsentFromDocument()!.grants;
      expect(grants.pinterest).toBe(true);
      expect(grants.maps).toBe(false);
    });

    it("offers the preferences dialog as an alternative to one-click accept", () => {
      const { getByText } = render(() => (
        <ConsentGate category="pinterest" vendor="pinterest">
          <div>content</div>
        </ConsentGate>
      ));

      expect(consentPreferencesOpen()).toBe(false);
      fireEvent.click(getByText("Privacy choices"));
      expect(consentPreferencesOpen()).toBe(true);
    });

    it("degrades to a neutral notice for an unknown vendor id", () => {
      const { container } = render(() => (
        <ConsentGate category="pinterest" vendor="not-in-the-registry">
          <div>content</div>
        </ConsentGate>
      ));
      expect(container.textContent ?? "").toContain("This content");
    });
  });

  describe("a custom fallback", () => {
    it("replaces the placeholder entirely", () => {
      seedConsentForTest({ pinterest: false });
      const { getByTestId, container } = render(() => (
        <ConsentGate
          category="pinterest"
          vendor="google-maps"
          fallback={<div data-testid="fallback">a perfectly good map card</div>}
        >
          <div data-testid="gated">the real embed</div>
        </ConsentGate>
      ));

      expect(getByTestId("fallback")).toBeTruthy();
      expect(container.textContent ?? "").not.toContain("Allow third-party content");
    });

    it("is dropped once consent is granted", () => {
      seedConsentForTest({ pinterest: true });
      const { getByTestId, queryByTestId } = render(() => (
        <ConsentGate
          category="pinterest"
          vendor="google-maps"
          fallback={<div data-testid="fallback">card</div>}
        >
          <div data-testid="gated">embed</div>
        </ConsentGate>
      ));

      expect(getByTestId("gated")).toBeTruthy();
      expect(queryByTestId("fallback")).toBeNull();
    });
  });

  it("reveals gated content across independent gates of the same switch the moment it is allowed", () => {
    seedConsentForTest({ pinterest: false });
    const a = render(() => (
      <ConsentGate category="pinterest" vendor="pinterest">
        <div data-testid="a">A</div>
      </ConsentGate>
    ));
    const b = render(() => (
      <ConsentGate category="pinterest" vendor="pinterest">
        <div data-testid="b">B</div>
      </ConsentGate>
    ));

    expect(a.queryByTestId("a")).toBeNull();
    expect(b.queryByTestId("b")).toBeNull();

    fireEvent.click(a.container.querySelector("button")!);

    expect(a.getByTestId("a")).toBeTruthy();
    expect(b.getByTestId("b")).toBeTruthy();
  });

  it("leaves the other switch's gates closed when one is allowed", () => {
    const moodboard = render(() => (
      <ConsentGate category="pinterest" vendor="pinterest">
        <div data-testid="moodboard">A</div>
      </ConsentGate>
    ));
    const map = render(() => (
      <ConsentGate category="maps" vendor="google-maps">
        <div data-testid="map">B</div>
      </ConsentGate>
    ));

    fireEvent.click(moodboard.container.querySelector("button")!);

    expect(moodboard.getByTestId("moodboard")).toBeTruthy();
    expect(map.queryByTestId("map")).toBeNull();
  });

  it("DISPOSES gated children when consent is withdrawn on a mounted tree", () => {
    seedConsentForTest({ pinterest: true });
    const disposed = vi.fn();
    const Child = () => {
      onCleanup(disposed);
      return <div data-testid="gated">content</div>;
    };

    const { queryByTestId, getByTestId } = render(() => (
      <ConsentGate category="pinterest" vendor="pinterest">
        <Child />
      </ConsentGate>
    ));
    expect(getByTestId("gated")).toBeTruthy();

    saveConsent({ ...defaultGrants(), pinterest: false });
    flush();

    expect(disposed).toHaveBeenCalledTimes(1);
    expect(queryByTestId("gated")).toBeNull();
  });

  it("holds at the FLOOR before hydration, even for a guest who allowed the switch", () => {
    seedConsentForTest({ pinterest: true });
    expect(isCategoryGranted("pinterest")).toBe(false);
    expect(isCategoryGranted("necessary")).toBe(true);

    hydrateConsent();
    expect(isCategoryGranted("pinterest")).toBe(true);
    expect(isCategoryGranted("maps")).toBe(false);
  });
});
