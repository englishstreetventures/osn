import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ConsentBanner,
  ConsentPreferencesLink,
} from "../../../src/components/consent/ConsentBanner";
import { readConsentFromDocument, writeConsentToDocument } from "../../../src/lib/consent/cookie";
import {
  CONSENT_POLICY_VERSION,
  allGrants,
  defaultGrants,
  encodeConsentRecord,
  makeConsentRecord,
} from "../../../src/lib/consent/record";
import { consentPreferencesOpen, consentRecord } from "../../../src/lib/consent/store";
import { browserCloses } from "../../test-support/browser-close";
import { resetConsentForTest, seedConsentForTest } from "../../test-support/consent";
import { onSecureOriginWithJar } from "../../test-support/secure-origin";

const bannerOf = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('section[aria-label="Privacy choices"]');

const dialog = () => document.querySelector("dialog");

const prompt = () =>
  [...document.querySelectorAll("dialog")].find((candidate) =>
    buttonLabels(candidate).includes("Accept all"),
  ) ?? null;

const buttonLabels = (root: HTMLElement) =>
  [...root.querySelectorAll("button")].map((button) => (button.textContent ?? "").trim());

const buttonOf = (root: HTMLElement, label: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;

function sharedPromptContract(mount: () => HTMLElement) {
  it("tells the guest third-party content stays off until they allow it, and names who gets the data", () => {
    const text = mount().textContent ?? "";

    expect(text).toContain("Google");
    expect(text).toContain("Pinterest");
    expect(text).toContain("IP address");
    expect(text.toLowerCase()).toContain("stay off until you allow them");
  });

  it("names the answer that allows it", () => {
    expect(mount().querySelector("p")?.textContent).toContain("“Accept all”");
  });

  it("says visits are counted, by whom, and which answer switches that off", () => {
    const text = mount().querySelector("p")?.textContent ?? "";
    expect(text).toContain("We count visits with Cloudflare Web Analytics");
    expect(text).toContain("“Reject all”");
  });

  it("links to both legal pages from the prompt itself", () => {
    const root = mount();
    expect(root.querySelector('a[href="/privacy/"]')).not.toBeNull();
    expect(root.querySelector('a[href="/terms/"]')).not.toBeNull();
  });

  it("offers 'Accept all', 'Reject all' and 'Choose', in that order, all three alike", () => {
    const root = mount();
    expect(buttonLabels(root)).toEqual(["Accept all", "Reject all", "Choose"]);
    const all = buttonOf(root, "Accept all");
    const reject = buttonOf(root, "Reject all");
    const choose = buttonOf(root, "Choose");
    expect(reject.className).toBe(all.className);
    expect(choose.className).toBe(all.className);
    expect(reject.tagName).toBe(all.tagName);
  });

  it("records a refusal on 'Reject all' — writing a record, not just closing", () => {
    fireEvent.click(buttonOf(mount(), "Reject all"));

    const record = readConsentFromDocument();
    expect(record).not.toBeNull();
    expect(record!.grants.pinterest).toBe(false);
    expect(record!.grants.maps).toBe(false);
    expect(record!.grants.visits).toBe(false);
    expect(record!.grants.necessary).toBe(true);
    expect(bannerOf(document.body)).toBeNull();
    expect(prompt()).toBeNull();
  });

  it("records every category on 'Accept all' and goes away", () => {
    fireEvent.click(buttonOf(mount(), "Accept all"));

    const record = readConsentFromDocument()!;
    expect(record.grants.pinterest).toBe(true);
    expect(record.grants.maps).toBe(true);
    expect(record.grants.visits).toBe(true);
    expect(bannerOf(document.body)).toBeNull();
    expect(prompt()).toBeNull();
  });

  it("stamps the decision with a timestamp and the current policy version", () => {
    fireEvent.click(buttonOf(mount(), "Reject all"));

    const record = readConsentFromDocument()!;
    expect(Number.isNaN(isoToEpochMilliseconds(record.decidedAt))).toBe(false);
    expect(record.policy).toBe(CONSENT_POLICY_VERSION);
  });

  it("hands over to the preferences dialog on 'Choose', leaving one dialog", () => {
    fireEvent.click(buttonOf(mount(), "Choose"));

    expect(consentPreferencesOpen()).toBe(true);
    expect(bannerOf(document.body)).toBeNull();
    expect(prompt()).toBeNull();
    expect(document.querySelectorAll("dialog")).toHaveLength(1);
  });
}

describe("ConsentBanner as a dialog (every invite page)", () => {
  beforeEach(resetConsentForTest);

  afterEach(() => {
    cleanup();
    resetConsentForTest();
  });

  const mount = () => {
    render(() => <ConsentBanner />);
    return prompt()!;
  };

  sharedPromptContract(mount);

  it("asks in a dialog, with no banner, at whatever width", () => {
    const { container } = render(() => <ConsentBanner />);
    expect(prompt()).not.toBeNull();
    expect(bannerOf(container)).toBeNull();
  });

  it("is named by its visible heading and described by the notice itself", () => {
    const panel = mount();
    const heading = panel.querySelector(`#${cssEscape(panel.getAttribute("aria-labelledby")!)}`);
    expect(heading?.textContent).toBe("Privacy choices");
    const description = panel.querySelector(
      `#${cssEscape(panel.getAttribute("aria-describedby")!)}`,
    );
    expect(description?.textContent).toContain("Google");
  });

  it("asks the browser not to close it on Escape or the back gesture", () => {
    expect(mount().getAttribute("closedby")).toBe("none");
  });

  it("refuses the cancel that Escape fires, where the browser lets it", () => {
    const cancel = new Event("cancel", { cancelable: true });
    mount().dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
  });

  it("comes straight back if the browser closes it anyway, and records nothing", () => {
    const { container } = render(() => <ConsentBanner />);
    const first = prompt()!;
    browserCloses(first);

    const second = prompt();
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(readConsentFromDocument()).toBeNull();
    expect(bannerOf(container)).toBeNull();
  });

  it("comes back when the preferences dialog is dismissed without saving", () => {
    fireEvent.click(buttonOf(mount(), "Choose"));
    browserCloses(dialog()!);

    expect(consentPreferencesOpen()).toBe(false);
    expect(prompt()).not.toBeNull();
  });

  it("shows nothing to a guest who already decided", () => {
    seedConsentForTest({ pinterest: false });
    const { container } = render(() => <ConsentBanner />);
    expect(prompt()).toBeNull();
    expect(bannerOf(container)).toBeNull();
  });

  it("asks on https even when a bare cookie says the guest decided", () => {
    const planted = encodeConsentRecord(makeConsentRecord(allGrants(), epochMilliseconds()));
    onSecureOriginWithJar(`cire_consent=${planted}`, () => {
      render(() => <ConsentBanner />);
      expect(prompt()).not.toBeNull();
    });
  });

  it("goes away on a page restored from the back/forward cache if the guest answered elsewhere", () => {
    render(() => <ConsentBanner />);
    expect(prompt()).not.toBeNull();
    writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds()));

    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));

    expect(prompt()).toBeNull();
  });

  it("does not re-read the cookie on an ordinary page show", () => {
    render(() => <ConsentBanner />);
    writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds()));

    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));

    expect(prompt()).not.toBeNull();
  });

  it("does not re-read the cookie on a restored page once it has left the page", () => {
    render(() => <ConsentBanner />);
    cleanup();
    writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds()));

    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));

    expect(consentRecord()).toBeNull();
  });
});

describe("ConsentBanner as a banner (the legal pages)", () => {
  beforeEach(resetConsentForTest);

  afterEach(() => {
    cleanup();
    resetConsentForTest();
  });

  const mount = () => bannerOf(render(() => <ConsentBanner prompt="banner" />).container)!;

  sharedPromptContract(mount);

  it("shows the banner, and no dialog, to a guest who has not decided", () => {
    expect(mount()).not.toBeNull();
    expect(dialog()).toBeNull();
  });

  it("does NOT show the banner to a guest who already accepted", () => {
    seedConsentForTest({ pinterest: true });
    expect(mount()).toBeNull();
  });

  it("does NOT show the banner to a guest who already REFUSED", () => {
    seedConsentForTest({ pinterest: false });
    expect(mount()).toBeNull();
  });
});

describe("ConsentPreferences dialog", () => {
  beforeEach(() => {
    resetConsentForTest();
    render(() => <ConsentBanner />);
    fireEvent.click(within(prompt()!).getByText("Choose"));
  });

  afterEach(() => {
    cleanup();
    resetConsentForTest();
  });

  it("is a dialog named by its own visible heading", () => {
    const panel = dialog()!;
    expect(panel.tagName).toBe("DIALOG");
    const labelId = panel.getAttribute("aria-labelledby")!;
    expect(panel.querySelector(`#${labelId}`)?.textContent).toBe("Privacy choices");
  });

  it("says withdrawal stops a vendor without claiming to take back what it received", () => {
    const text = dialog()!.textContent ?? "";
    expect(text).toContain("What you turn off stops when you save, and the page may reload.");
    expect(text).toContain("Data already sent can't be recalled.");
    expect(text).not.toMatch(/\b(removed|cleared|deleted)\b/i);
  });

  it("offers exactly the three switches and Save", () => {
    const panel = dialog()!;
    const names = within(panel)
      .getAllByRole("checkbox")
      .map((box) => box.getAttribute("aria-labelledby"))
      .map((id) => panel.querySelector(`#${cssEscape(id!)}`)?.textContent);
    expect(names).toEqual(["Pinterest moodboards", "Google Maps", "Visit counts"]);
    expect(panel.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
    expect(buttonLabels(panel)).toEqual(["Save choices"]);
  });

  it("shows an undecided guest what is in effect: the embeds off, the visit count on", () => {
    const panel = dialog()!;
    expect(switchOf(panel, "Pinterest moodboards").checked).toBe(false);
    expect(switchOf(panel, "Google Maps").checked).toBe(false);
    expect(switchOf(panel, "Visit counts").checked).toBe(true);
  });

  it("does not persist a switch until Save is pressed", () => {
    fireEvent.click(switchOf(dialog()!, "Google Maps"));

    expect(readConsentFromDocument()).toBeNull();
  });

  it("saves each switch on its own", () => {
    const panel = dialog()!;
    fireEvent.click(switchOf(panel, "Google Maps"));
    fireEvent.click(within(panel).getByText("Save choices"));

    const grants = readConsentFromDocument()!.grants;
    expect(grants.maps).toBe(true);
    expect(grants.pinterest).toBe(false);
  });

  it("saves the other switch on its own too", () => {
    const panel = dialog()!;
    fireEvent.click(switchOf(panel, "Pinterest moodboards"));
    fireEvent.click(within(panel).getByText("Save choices"));

    const grants = readConsentFromDocument()!.grants;
    expect(grants.pinterest).toBe(true);
    expect(grants.maps).toBe(false);
  });

  it("keeps a refusal made in another tab when the guest saves only another switch", () => {
    cleanup();
    seedConsentForTest({ visits: true });
    render(() => (
      <>
        <ConsentPreferencesLink />
        <ConsentBanner />
      </>
    ));
    fireEvent.click(within(document.body).getByText("Privacy choices"));
    const panel = dialog()!;
    expect(switchOf(panel, "Visit counts").checked).toBe(true);
    writeConsentToDocument(makeConsentRecord(defaultGrants(), epochMilliseconds()));
    fireEvent.click(switchOf(panel, "Google Maps"));
    fireEvent.click(within(panel).getByText("Save choices"));

    expect(readConsentFromDocument()!.grants).toEqual({ ...defaultGrants(), maps: true });
  });

  it("saves the visit count switched off, and the rest as they were", () => {
    const panel = dialog()!;
    fireEvent.click(switchOf(panel, "Visit counts"));
    fireEvent.click(within(panel).getByText("Save choices"));

    expect(readConsentFromDocument()!.grants).toEqual(defaultGrants());
  });

  it("names each switch's company and links its privacy policy", () => {
    const panel = dialog()!;
    const text = panel.textContent ?? "";
    expect(text).toContain("Pinterest");
    expect(text).toContain("Google");
    expect(
      panel.querySelector('a[href="https://policy.pinterest.com/privacy-policy"]'),
    ).not.toBeNull();
    expect(panel.querySelector('a[href="https://policies.google.com/privacy"]')).not.toBeNull();
    expect(
      within(panel).getAllByRole("link", { name: /^privacy policy ?\(opens in a new tab\)$/ }),
    ).toHaveLength(3);
  });

  it("treats a dismissal as no decision at all, whatever dismissed it", () => {
    const panel = dialog()!;
    fireEvent.click(switchOf(panel, "Pinterest moodboards"));

    browserCloses(panel);

    expect(consentPreferencesOpen()).toBe(false);
    expect(readConsentFromDocument()).toBeNull();
  });
});

describe("ConsentPreferencesLink", () => {
  beforeEach(resetConsentForTest);

  afterEach(() => {
    cleanup();
    resetConsentForTest();
  });

  const renderLinkAndBanner = () =>
    render(() => (
      <>
        <ConsentPreferencesLink />
        <ConsentBanner prompt="banner" />
      </>
    ));

  it("opens the dialog for a guest who already decided", () => {
    seedConsentForTest({ pinterest: true });
    const { getByText } = renderLinkAndBanner();

    fireEvent.click(getByText("Privacy choices"));
    expect(dialog()).not.toBeNull();
  });

  it("shows the guest's stored choices, so an allowed switch can be switched off", () => {
    seedConsentForTest({ pinterest: true });
    const { getByText } = renderLinkAndBanner();
    fireEvent.click(getByText("Privacy choices"));

    const panel = dialog()!;
    const pinterest = switchOf(panel, "Pinterest moodboards");
    expect(pinterest.checked).toBe(true);

    fireEvent.click(pinterest);
    fireEvent.click(within(panel).getByText("Save choices"));

    expect(readConsentFromDocument()!.grants.pinterest).toBe(false);
  });

  it("shows the visit count off to a guest who refused everything", () => {
    seedConsentForTest({});
    const { getByText } = renderLinkAndBanner();
    fireEvent.click(getByText("Privacy choices"));
    expect(switchOf(dialog()!, "Visit counts").checked).toBe(false);
  });

  it("draws no dialog of its own: the page's banner draws the only one", () => {
    const { getByText } = render(() => <ConsentPreferencesLink />);
    fireEvent.click(getByText("Privacy choices"));
    expect(dialog()).toBeNull();

    render(() => <ConsentBanner prompt="banner" />);
    expect(document.querySelectorAll("dialog")).toHaveLength(1);
  });

  it("shows the stored choices when pressed before the banner is ready", () => {
    seedConsentForTest({ pinterest: true });
    const { getByText } = render(() => <ConsentPreferencesLink />);
    fireEvent.click(getByText("Privacy choices"));

    render(() => <ConsentBanner prompt="banner" />);
    const panel = dialog()!;
    expect(switchOf(panel, "Pinterest moodboards").checked).toBe(true);
    expect(switchOf(panel, "Visit counts").checked).toBe(false);
  });
});

function switchOf(panel: HTMLElement, label: string): HTMLInputElement {
  return within(panel).getByRole("checkbox", { name: label }) as HTMLInputElement;
}

function cssEscape(id: string): string {
  return id.replace(/([^\w-])/g, "\\$1");
}
