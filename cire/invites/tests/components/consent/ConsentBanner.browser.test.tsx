import { Modal } from "@shared/ui/ui/modal";
import { cleanup, render, within } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../../src/styles/page.css";
import { ConsentBanner } from "../../../src/components/consent/ConsentBanner";
import { readConsentFromDocument } from "../../../src/lib/consent/cookie";
import { resetConsentForTest } from "../../test-support/consent";

type Viewport = readonly [width: number, height: number];

const PHONE: Viewport = [390, 844];
const NARROW_PHONE: Viewport = [320, 568];
const DESKTOP: Viewport = [1440, 900];
const DEFAULT: Viewport = [414, 896];

const banner = () => document.querySelector<HTMLElement>('section[aria-label="Privacy choices"]');
const dialog = () => document.querySelector("dialog");

const dialogWith = (button: "Accept all" | "Save choices") =>
  [...document.querySelectorAll("dialog")].find((candidate) =>
    [...candidate.querySelectorAll("button")].some((each) => each.textContent?.trim() === button),
  ) ?? null;

const afterTheCloseEvent = () => new Promise((resolve) => setTimeout(resolve, 0));

async function openPrompt(): Promise<HTMLDialogElement> {
  const found = await vi.waitFor(() => {
    const element = dialogWith("Accept all");
    if (!element?.matches(":modal")) throw new Error("the prompt has not opened");
    return element;
  });
  await new Promise(requestAnimationFrame);
  await Promise.allSettled(found.getAnimations({ subtree: true }).map((a) => a.finished));
  return found;
}

const visibleCentre = (rect: DOMRect) => ({
  x: (Math.max(rect.left, 0) + Math.min(rect.right, window.innerWidth)) / 2,
  y: (Math.max(rect.top, 0) + Math.min(rect.bottom, window.innerHeight)) / 2,
});

beforeEach(resetConsentForTest);

afterEach(async () => {
  cleanup();
  resetConsentForTest();
  await page.viewport(...DEFAULT);
});

describe.each([
  { name: "phone", size: PHONE },
  { name: "desktop", size: DESKTOP },
])("the prompt on a $name", ({ size }) => {
  it("is a modal dialog, with nothing at the foot of the screen", async () => {
    await page.viewport(...size);
    render(() => <ConsentBanner />);
    await openPrompt();

    expect(banner()).toBeNull();
  });

  it("opens on its heading and keeps focus inside itself", async () => {
    await page.viewport(...size);
    const { getByText } = render(() => (
      <>
        <button type="button">Behind the prompt</button>
        <ConsentBanner />
      </>
    ));
    const prompt = await openPrompt();

    expect(document.activeElement?.tagName).toBe("H2");
    expect(prompt.contains(document.activeElement)).toBe(true);

    const behind = getByText("Behind the prompt");
    behind.focus();
    expect(document.activeElement).not.toBe(behind);

    const visited: string[] = [];
    for (let i = 0; i < 5; i++) {
      await userEvent.keyboard("{Tab}");
      expect(prompt.contains(document.activeElement)).toBe(true);
      visited.push((document.activeElement?.textContent ?? "").trim());
    }
    expect(visited).toEqual(["Privacy notice", "Terms", "Accept all", "Reject all", "Choose"]);
  });

  it("keeps both legal links on screen and reachable", async () => {
    await page.viewport(...size);
    render(() => <ConsentBanner />);
    const prompt = await openPrompt();

    for (const href of ["/privacy/", "/terms/"]) {
      const link = prompt.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)!;
      const rect = link.getBoundingClientRect();
      expect(rect.top).toBeGreaterThanOrEqual(0);
      expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
      for (const line of link.getClientRects()) {
        const point = visibleCentre(line);
        expect(link.contains(document.elementFromPoint(point.x, point.y))).toBe(true);
      }
    }
  });
});

describe("nothing but an answer closes the prompt", () => {
  it("ignores Escape — the close request never reaches it", async () => {
    await page.viewport(...PHONE);
    render(() => <ConsentBanner />);
    const before = await openPrompt();
    let cancels = 0;
    before.addEventListener("cancel", () => cancels++);

    await userEvent.keyboard("{Escape}");
    await afterTheCloseEvent();
    await userEvent.keyboard("{Escape}");
    await afterTheCloseEvent();

    expect(cancels).toBe(0);
    expect(dialog()).toBe(before);
    expect(before.matches(":modal")).toBe(true);
    expect(readConsentFromDocument()).toBeNull();
    expect(banner()).toBeNull();
  });

  it("ignores a click outside it", async () => {
    await page.viewport(...PHONE);
    render(() => <ConsentBanner />);
    const before = await openPrompt();
    const box = before.getBoundingClientRect();
    expect(box.top).toBeGreaterThan(20);

    before.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: box.left + 10, clientY: box.top - 20 }),
    );
    await afterTheCloseEvent();

    expect(dialog()).toBe(before);
    expect(before.matches(":modal")).toBe(true);
    expect(readConsentFromDocument()).toBeNull();
  });

  it("opens again at once, on its heading, if the browser closes it anyway", async () => {
    await page.viewport(...PHONE);
    render(() => <ConsentBanner />);
    const before = await openPrompt();

    before.close();
    await afterTheCloseEvent();

    const after = await openPrompt();
    expect(after).not.toBe(before);
    expect(document.activeElement?.tagName).toBe("H2");
    expect(after.contains(document.activeElement)).toBe(true);
    expect(readConsentFromDocument()).toBeNull();
    expect(banner()).toBeNull();
  });

  it("closes on an answer, and does not come back", async () => {
    await page.viewport(...PHONE);
    render(() => <ConsentBanner />);
    const prompt = await openPrompt();

    within(prompt).getByText("Reject all").click();
    await afterTheCloseEvent();

    expect(dialog()).toBeNull();
    expect(readConsentFromDocument()?.grants.pinterest).toBe(false);
  });
});

describe.each([
  { name: "narrow phone", size: NARROW_PHONE },
  { name: "phone", size: PHONE },
  { name: "desktop", size: DESKTOP },
])("the answers on a $name", ({ size }) => {
  it("paint all three answers alike, in the order Accept all, Reject all, Choose", async () => {
    await page.viewport(...size);
    render(() => <ConsentBanner />);
    const prompt = await openPrompt();
    const button = (label: string) => within(prompt).getByText(label).closest("button")!;
    const answers = ["Accept all", "Reject all", "Choose"].map(button);
    const rects = answers.map((answer) => answer.getBoundingClientRect());

    for (let i = 1; i < rects.length; i++) {
      const before = rects[i - 1]!;
      const after = rects[i]!;
      expect(
        before.top <= after.top && (before.top < after.top || before.right <= after.left),
      ).toBe(true);
    }
    for (const rect of rects) expect(rect.height).toBe(rects[0]!.height);
    const panel = prompt.getBoundingClientRect();
    for (const rect of rects) {
      expect(rect.left).toBeGreaterThanOrEqual(panel.left);
      expect(rect.right).toBeLessThanOrEqual(panel.right);
    }

    const looks = (el: HTMLElement) => {
      const s = getComputedStyle(el);
      return [
        s.fontFamily,
        s.fontSize,
        s.fontWeight,
        s.textTransform,
        s.paddingTop,
        s.paddingLeft,
        s.borderTopWidth,
        s.color,
        s.borderTopColor,
        s.backgroundColor,
      ];
    };
    for (const answer of answers) expect(looks(answer)).toEqual(looks(answers[0]!));
  });
});

describe("the legal pages' banner", () => {
  function mountLegalPage() {
    return render(() => (
      <>
        <main>
          {Array.from({ length: 60 }, (_, i) => (
            <p style={{ margin: "0", padding: "8px 0" }}>
              <a href={`#clause-${i}`}>Clause {i + 1}</a>
            </p>
          ))}
        </main>
        <footer style={{ padding: "24px 0" }}>
          <button type="button">Privacy choices</button>
        </footer>
        <ConsentBanner prompt="banner" />
      </>
    ));
  }

  it.each([
    { name: "narrow phone", size: NARROW_PHONE },
    { name: "phone", size: PHONE },
  ])("covers nothing at the end of the page on a $name", async ({ size }) => {
    await page.viewport(...size);
    const { getByText } = mountLegalPage();
    const panel = await vi.waitFor(() => {
      const found = banner();
      if (!found) throw new Error("the banner has not appeared");
      return found;
    });

    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    await new Promise(requestAnimationFrame);

    const choices = getByText("Privacy choices");
    const rect = choices.getBoundingClientRect();
    expect(rect.bottom).toBeLessThanOrEqual(panel.getBoundingClientRect().top);
    expect(
      document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2),
    ).toBe(choices);
    window.scrollTo({ top: 0, behavior: "instant" });
  });

  it("keeps what Tab reaches clear of it (WCAG 2.4.11)", async () => {
    await page.viewport(...PHONE);
    mountLegalPage();
    const panel = await vi.waitFor(() => {
      const found = banner();
      if (!found) throw new Error("the banner has not appeared");
      return found;
    });
    await new Promise(requestAnimationFrame);

    for (let i = 0; i < 30; i++) {
      await userEvent.keyboard("{Tab}");
      const focused = document.activeElement as HTMLElement;
      if (panel.contains(focused)) break;
      expect(focused.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        panel.getBoundingClientRect().top,
      );
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  });
});

describe("handing focus on", () => {
  it.each([
    { name: "phone", size: PHONE },
    { name: "desktop", size: DESKTOP },
  ])(
    "hands over to the preferences dialog on 'Choose', and back on its Escape, on a $name",
    async ({ size }) => {
      await page.viewport(...size);
      render(() => <ConsentBanner />);
      const prompt = await openPrompt();
      const promptWidth = prompt.getBoundingClientRect().width;

      await userEvent.click(within(prompt).getByText("Choose"));
      const preferences = await vi.waitFor(() => {
        const found = dialogWith("Save choices");
        if (!found?.matches(":modal")) throw new Error("the preferences dialog has not opened");
        return found;
      });
      await new Promise(requestAnimationFrame);
      await Promise.allSettled(preferences.getAnimations({ subtree: true }).map((a) => a.finished));

      expect(document.querySelectorAll("dialog:modal")).toHaveLength(1);
      expect(preferences.contains(document.activeElement)).toBe(true);
      expect(preferences.getBoundingClientRect().width).toBeCloseTo(promptWidth, 0);

      await userEvent.keyboard("{Escape}");
      await afterTheCloseEvent();
      await openPrompt();
      expect(document.querySelectorAll("dialog:modal")).toHaveLength(1);
      expect(document.activeElement?.tagName).toBe("H2");
      expect(readConsentFromDocument()).toBeNull();
    },
  );

  it("gives focus back to where it was once the guest answers", async () => {
    await page.viewport(...PHONE);
    const code = render(() => <input aria-label="Your code" />).getByLabelText("Your code");
    code.focus();
    render(() => <ConsentBanner />);
    const prompt = await openPrompt();
    expect(document.activeElement?.tagName).toBe("H2");

    await userEvent.click(within(prompt).getByText("Reject all"));
    await afterTheCloseEvent();

    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(code);
  });

  it("gives focus back to where it was after 'Choose' and 'Save choices' too", async () => {
    await page.viewport(...PHONE);
    const code = render(() => <input aria-label="Your code" />).getByLabelText("Your code");
    code.focus();
    render(() => <ConsentBanner />);
    const prompt = await openPrompt();

    await userEvent.click(within(prompt).getByText("Choose"));
    const preferences = await vi.waitFor(() => {
      const found = dialogWith("Save choices");
      if (!found?.matches(":modal")) throw new Error("the preferences dialog has not opened");
      return found;
    });
    await userEvent.click(within(preferences).getByText("Save choices"));
    await afterTheCloseEvent();

    expect(dialog()).toBeNull();
    expect(readConsentFromDocument()).not.toBeNull();
    expect(document.activeElement).toBe(code);
  });

  it("opens above a sheet the guest already has open, and leaves the sheet working", async () => {
    await page.viewport(...PHONE);
    const { getByText } = render(() => (
      <>
        <Modal open onClose={() => {}} label="Sheet" presentation="sheet">
          <button type="button">In the sheet</button>
        </Modal>
        <ConsentBanner />
      </>
    ));
    const sheet = document.querySelector<HTMLDialogElement>('dialog[aria-label="Sheet"]')!;
    expect(sheet.matches(":modal")).toBe(true);
    const prompt = await openPrompt();
    expect(prompt).not.toBe(sheet);

    expect(document.activeElement?.tagName).toBe("H2");
    expect(prompt.contains(document.activeElement)).toBe(true);
    const inSheet = getByText("In the sheet");
    const point = inSheet.getBoundingClientRect();
    const hit = document.elementFromPoint(
      (point.left + point.right) / 2,
      (point.top + point.bottom) / 2,
    );
    expect(hit).not.toBe(inSheet);

    await userEvent.click(within(prompt).getByText("Reject all"));
    await afterTheCloseEvent();

    expect(dialogWith("Accept all")).toBeNull();
    expect(sheet.matches(":modal")).toBe(true);
    inSheet.focus();
    expect(document.activeElement).toBe(inSheet);
  });
});
