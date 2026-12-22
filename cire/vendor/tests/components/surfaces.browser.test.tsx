import { eyebrowClass } from "@cire/ui/eyebrow";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

vi.mock("@shared/rp-auth/solid", async () => {
  const { SESSION, surfacesFetch } = await import("../test-support/dashboard");
  return {
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => ({
      session: () => SESSION,
      activeProfileId: () => SESSION.osnProfileId,
      authFetch: surfacesFetch,
      logout: async () => {},
      sessionError: () => null,
      refresh: async () => SESSION,
    }),
  };
});
vi.mock("../../src/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/api")>()),
  redirectToLogin: () => {},
  signOutToLogin: async () => {},
}));

import {
  signInCardClass,
  signInFrameClass,
  signInHeaderClass,
  signInTitleClass,
} from "@cire/ui/sign-in-card-class";
import cardSource from "@cire/ui/sign-in-card.astro?raw";
import SignInPanel, { type SignInAuth } from "@cire/ui/sign-in-panel";

import VendorApp from "../../src/components/VendorApp";
import { setThemePreference } from "../../src/lib/preferences";
import { ENQUIRY } from "../test-support/dashboard";
import { useFallbackFonts } from "../test-support/fonts";

const VIEWPORTS = [
  { name: "390", width: 390, height: 844 },
  { name: "1440", width: 1440, height: 900 },
] as const;
const THEMES = ["light", "dark"] as const;

const shot = (name: string) => `../../../../e2e-artifacts/cire-surfaces/vendor/${name}.png`;

const box = (el: Element) => {
  const style = getComputedStyle(el);
  return {
    corner: style.borderTopLeftRadius,
    padding: style.paddingTop,
    border: style.borderTopColor,
    fill: style.backgroundColor,
  };
};

function painted(token: string, property: "color" | "backgroundColor" = "color"): string {
  const probe = document.createElement("span");
  probe.style[property] = `var(${token})`;
  document.body.append(probe);
  const value = getComputedStyle(probe)[property];
  probe.remove();
  return value;
}

function replaceOnce(text: string, find: string | RegExp, by: string): string {
  const hits =
    typeof find === "string"
      ? text.split(find).length - 1
      : (text.match(new RegExp(find.source, "g")) ?? []).length;
  expect(hits, `sign-in-card.astro no longer holds ${String(find)} once`).toBe(1);
  return text.replace(find, by);
}

function vendorSignInCard(): string {
  const label = /vendor: "([^"]+)"/.exec(cardSource)?.[1];
  expect(label, "sign-in-card.astro has no vendor label").toBeDefined();
  let html = cardSource.slice(cardSource.indexOf("---", 3) + 3);
  html = replaceOnce(html, "class={signInFrameClass}", `class="${signInFrameClass}"`);
  html = replaceOnce(html, "class={signInHeaderClass}", `class="${signInHeaderClass}"`);
  html = replaceOnce(
    html,
    "class={`${signInTitleClass} leading-ui-none`}",
    `class="${signInTitleClass} leading-ui-none"`,
  );
  html = replaceOnce(html, "class={eyebrowClass()}", `class="${eyebrowClass()}"`);
  html = replaceOnce(html, "{LABEL[portal]}", label!);
  html = replaceOnce(
    html,
    "class={signInCardClass}",
    `class="${signInCardClass}" data-testid="login-card"`,
  );
  html = replaceOnce(
    html,
    /<SignInPanel client:only="solid-js" apiBase=\{apiBase\} \/>/,
    "<div data-island></div>",
  );
  expect(html, "an expression in the template is left unrendered").not.toMatch(/[{}]/);
  return html;
}

async function settle() {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})));
}

async function pictureWholePage(name: string, width: number) {
  await page.viewport(width, document.documentElement.scrollHeight);
  await page.screenshot({ path: shot(name) });
}

afterEach(() => {
  cleanup();
  setThemePreference("system");
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  history.replaceState(null, "", "/");
});

describe("the vendor portal's cards", () => {
  for (const viewport of VIEWPORTS) {
    for (const theme of THEMES) {
      it(`draws the inbox row and the quote form from the card, ${viewport.name}px ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        setThemePreference(theme);
        useFallbackFonts();
        history.replaceState(null, "", "/#/enquiries");
        render(() => (
          <div class="@container/frame">
            <VendorApp />
          </div>
        ));

        const row = await screen.findByRole(
          "button",
          { name: new RegExp(ENQUIRY.weddingName) },
          { timeout: 5_000 },
        );
        await settle();
        expect(box(row)).toMatchObject({ corner: "16px", padding: "16px" });
        await pictureWholePage(`inbox-${viewport.name}-${theme}`, viewport.width);

        await page.viewport(viewport.width, viewport.height);
        await userEvent.hover(row);
        await settle();
        expect(getComputedStyle(row).borderTopColor).toBe(painted("--ui-accent-soft"));
        await userEvent.unhover(row);
        row.click();
        const quote = await screen.findByText("Send a quote", {}, { timeout: 5_000 });
        await settle();
        const form = quote.parentElement!;
        expect(box(form)).toEqual({
          corner: "6px",
          padding: "16px",
          border: painted("--ui-hairline"),
          fill: "rgba(0, 0, 0, 0)",
        });
        const label = getComputedStyle(quote);
        expect(label.color).toBe(painted("--ui-accent-ink"));
        expect(Number.parseFloat(label.letterSpacing)).toBeCloseTo(
          Number.parseFloat(label.fontSize) * 0.16,
          2,
        );
        await pictureWholePage(`thread-${viewport.name}-${theme}`, viewport.width);
      });

      it(`draws the sign-in card at the largest step, ${viewport.name}px ${theme}`, async () => {
        await page.viewport(viewport.width, viewport.height);
        setThemePreference(theme);
        useFallbackFonts();
        const stay: SignInAuth = {
          startSignIn: () => {},
          resumeSession: () => Promise.resolve(false),
          readAuthError: () => null,
          clearAuthError: () => {},
        };
        const frame = document.createElement("div");
        frame.className = "@container/frame";
        frame.innerHTML = vendorSignInCard();
        document.body.append(frame);
        onTestFinished(() => frame.remove());
        render(() => <SignInPanel apiBase="https://api.cire.test" auth={stay} />, {
          container: frame.querySelector<HTMLElement>("[data-island]")!,
        });
        await settle();
        expect(screen.getByText("Cire · Vendor portal")).toBeTruthy();
        const card = screen.getByTestId("login-card");
        expect(box(card)).toMatchObject({ corner: "16px", padding: "32px" });
        expect(getComputedStyle(card).boxShadow).toContain("inset");
        expect(box(card).fill).toBe(painted("--ui-surface", "backgroundColor"));
        await page.screenshot({ path: shot(`login-${viewport.name}-${theme}`) });
      });
    }
  }
});
