import { AuthHeader } from "@osn/auth-ui/AuthHeader";
import { Button } from "@shared/ui/ui/button";
import { Dialog } from "@shared/ui/ui/dialog";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { ResponsiveDialogContent } from "../../src/components/ResponsiveDialogContent";

import "../../src/App.css";

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

const SHOTS = "../../../../e2e-artifacts/musubi-auth-header";

const LONG_TITLE = "Create your MusubiForOrganisationsAndCommunities account";

async function settle() {
  await vi.waitFor(() => expect(document.querySelector("[data-starting-style]")).toBeNull());
  const ending = document
    .getAnimations()
    .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? 0));
  await Promise.all(ending.map((a) => a.finished.catch(() => {})));
}

function renderDialogHost(title: string) {
  render(() => (
    <Dialog open onOpenChange={() => {}}>
      <ResponsiveDialogContent>
        <div>
          <AuthHeader host="dialog" title={title} />
        </div>
      </ResponsiveDialogContent>
    </Dialog>
  ));
}

function PageHost(props: { title: string }) {
  return (
    <main data-testid="column" class="mx-auto w-full max-w-md px-6 py-10">
      <AuthHeader
        host="page"
        title={props.title}
        cancelLabel="Sign in instead"
        onCancel={() => {}}
      />
    </main>
  );
}

function textBox(element: Element): DOMRect {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect();
}

const THEMES = ["light", "dark"] as const;

function setTheme(theme: (typeof THEMES)[number]) {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

describe("AuthHeader in Musubi's sheet", () => {
  it.each(THEMES)(
    "centres a long title alone, wrapping inside the sheet at 320px (%s)",
    async (theme) => {
      setTheme(theme);
      await page.viewport(320, 640);
      renderDialogHost(LONG_TITLE);
      const sheet = await waitFor(() => screen.getByRole("dialog", { name: LONG_TITLE }));
      await settle();

      const box = sheet.getBoundingClientRect();
      expect(box.width).toBeCloseTo(320, 1);
      expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);

      const heading = within(sheet).getByRole("heading", { level: 2, name: LONG_TITLE });
      expect(heading.parentElement!.querySelectorAll("button")).toHaveLength(0);
      expect(getComputedStyle(heading).textAlign).toBe("center");
      const text = textBox(heading);
      expect(text.left).toBeGreaterThanOrEqual(box.left + 16 - 0.5);
      expect(text.right).toBeLessThanOrEqual(box.right - 16 + 0.5);
      expect(text.height).toBeGreaterThan(Number.parseFloat(getComputedStyle(heading).lineHeight));
      expect(Math.abs(text.left + text.width / 2 - (box.left + box.width / 2))).toBeLessThanOrEqual(
        1,
      );
      await page.screenshot({ path: `${SHOTS}/dialog-long-title-320-${theme}.png` });
    },
  );
});

describe("AuthHeader on /authorize's column", () => {
  it.each(THEMES)(
    "wraps a long title beside 'Sign in instead' at 320px, with nothing scrolling sideways (%s)",
    async (theme) => {
      setTheme(theme);
      await page.viewport(320, 640);
      render(() => <PageHost title={LONG_TITLE} />);
      const column = screen.getByTestId("column");
      const cancel = screen.getByRole("button", { name: "Sign in instead" });
      const heading = screen.getByRole("heading", { level: 2, name: LONG_TITLE });

      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        document.documentElement.clientWidth,
      );
      const button = cancel.getBoundingClientRect();
      expect(button.height).toBeCloseTo(40, 0);
      expect(cancel.scrollWidth).toBeLessThanOrEqual(cancel.clientWidth);
      expect(button.right).toBeLessThanOrEqual(column.getBoundingClientRect().right - 24 + 0.5);
      expect(heading.getBoundingClientRect().right).toBeLessThanOrEqual(button.left);
      await page.screenshot({ path: `${SHOTS}/page-long-title-320-${theme}.png` });
    },
  );
});

describe("AuthHeader's two hosts", () => {
  it.each(THEMES)("draw the title in the same type and colour, 14px at 500 (%s)", async (theme) => {
    setTheme(theme);
    await page.viewport(1440, 900);
    render(() => (
      <>
        <PageHost title="Sign in to Musubi" />
        <Dialog open onOpenChange={() => {}}>
          <ResponsiveDialogContent>
            <div>
              <AuthHeader host="dialog" title="Sign in to Musubi" />
            </div>
          </ResponsiveDialogContent>
        </Dialog>
      </>
    ));
    const sheet = await waitFor(() => screen.getByRole("dialog", { name: "Sign in to Musubi" }));
    const inDialog = within(sheet).getByRole("heading", { level: 2 });
    const onPage = within(screen.getByTestId("column")).getByRole("heading", {
      level: 2,
      hidden: true,
    });

    const type = (element: Element) => {
      const style = getComputedStyle(element);
      return {
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        letterSpacing: style.letterSpacing,
        color: style.color,
      };
    };
    expect(type(onPage)).toEqual(type(inDialog));
    expect(type(inDialog)).toMatchObject({ fontSize: "14px", fontWeight: "500" });
  });

  it.each(THEMES)("draws Cancel on a page as a ghost Button (%s)", async (theme) => {
    setTheme(theme);
    await page.viewport(1440, 900);
    render(() => (
      <>
        <PageHost title="Create your Musubi account" />
        <Button variant="secondary" size="sm">
          Probe secondary
        </Button>
        <Button variant="ghost" size="sm">
          Probe ghost
        </Button>
      </>
    ));
    const look = (element: Element) => {
      const style = getComputedStyle(element);
      return {
        backgroundColor: style.backgroundColor,
        color: style.color,
        borderTopColor: style.borderTopColor,
        borderTopWidth: style.borderTopWidth,
      };
    };
    const secondary = look(screen.getByRole("button", { name: "Probe secondary" }));
    const ghost = look(screen.getByRole("button", { name: "Probe ghost" }));
    expect(secondary.backgroundColor).not.toBe(ghost.backgroundColor);
    expect(look(screen.getByRole("button", { name: "Sign in instead" }))).toEqual(ghost);
  });
});
