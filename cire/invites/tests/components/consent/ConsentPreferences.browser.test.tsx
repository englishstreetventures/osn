import { cleanup, render } from "@tools/solid-testing";
import { Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../../src/styles/page.css";
import { ConsentPreferences } from "../../../src/components/consent/ConsentPreferences";
import { readConsentFromDocument } from "../../../src/lib/consent/cookie";
import { consentPreferencesOpen, openConsentPreferences } from "../../../src/lib/consent/store";
import { resetConsentForTest } from "../../test-support/consent";
import { onEscape } from "../../test-support/on-escape";

describe("the consent dialog's dismissal gestures", () => {
  afterEach(() => {
    cleanup();
    resetConsentForTest();
  });

  const afterTheCloseEvent = () => new Promise((resolve) => setTimeout(resolve, 0));

  function open() {
    resetConsentForTest();
    openConsentPreferences();
    render(() => (
      <Show when={consentPreferencesOpen()}>
        <ConsentPreferences />
      </Show>
    ));
    const dialog = document.querySelector("dialog")!;
    expect(dialog.matches(":modal")).toBe(true);
    return dialog;
  }

  it("closes on Escape, and saves nothing", async () => {
    const dialog = open();

    const closing = onEscape(() => dialog.hasAttribute("data-closing"));
    await userEvent.keyboard("{Escape}");
    expect(await closing).toBe(true);

    await vi.waitFor(() => expect(dialog.isConnected).toBe(false));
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
    expect(dialog.hasAttribute("data-closing")).toBe(true);

    await vi.waitFor(() => expect(consentPreferencesOpen()).toBe(false));
    expect(readConsentFromDocument()).toBeNull();
  });
});
