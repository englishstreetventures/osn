import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import "../../../src/styles/global.css";
import { ConsentPreferences } from "../../../src/components/consent/ConsentPreferences";
import { readConsentFromDocument } from "../../../src/lib/consent/cookie";
import { consentPreferencesOpen, openConsentPreferences } from "../../../src/lib/consent/store";
import { resetConsentForTest } from "../../test-support/consent";

describe("the consent dialog's dismissal gestures", () => {
  afterEach(() => {
    cleanup();
    resetConsentForTest();
  });

  const afterTheCloseEvent = () => new Promise((resolve) => setTimeout(resolve, 0));

  function open() {
    resetConsentForTest();
    openConsentPreferences();
    render(() => <ConsentPreferences />);
    const dialog = document.querySelector("dialog")!;
    expect(dialog.matches(":modal")).toBe(true);
    return dialog;
  }

  it("closes on Escape, and saves nothing", async () => {
    const dialog = open();

    await userEvent.keyboard("{Escape}");
    await afterTheCloseEvent();

    expect(dialog.open).toBe(false);
    expect(consentPreferencesOpen()).toBe(false);
    expect(readConsentFromDocument()).toBeNull();
  });

  it("closes on a backdrop click, and saves nothing", async () => {
    const dialog = open();
    const box = dialog.getBoundingClientRect();
    expect(box.width).toBeGreaterThan(0);

    dialog.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        clientX: Math.max(0, box.left - 20),
        clientY: Math.max(0, box.top - 20),
      }),
    );
    await afterTheCloseEvent();

    expect(consentPreferencesOpen()).toBe(false);
    expect(readConsentFromDocument()).toBeNull();
  });
});
