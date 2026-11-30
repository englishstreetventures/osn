/**
 * Musubi's `/authorize`, signed out, end to end: osn-api's own page for a
 * request it cannot hand to Musubi, then a sign-in Pulse starts, the sign-up
 * half and back, a Cancel osn-api refuses with a 429 and one it takes (held
 * first, to read Cancel busy and the panel inert), which returns the person
 * to Pulse with `access_denied`, and the spent request
 * opened again, which ends on the one sentence for a request used or expired,
 * with its way to Musubi. Each screen is shot at 320, 768 and 1440px in light
 * and dark (`screenshots/musubi-surfaces/authorize-*`), and each names its tab
 * (`AUTHORIZE_TITLES`). The screens that need an account (the account screen,
 * the picker, consent) ride on `musubi-passkey`'s sign-in, and the deletion
 * screen on `musubi-account-deletion`'s, so this flow signs nobody in.
 *
 * Its legal links are read here too: at the foot of `/authorize`, each in a
 * tab of its own, and at the foot of the rail once the flow is in Musubi.
 *
 * It spends two of osn-api's `/authorize` a minute (the error page, Pulse's
 * start), one decline of the decision's ten, and two of Pulse's sign-in
 * starts (its start and its callback); the 429 is answered in the page.
 */

import { ORIGINS, PULSE_OIDC } from "../../src/config";
import { expect, holdMethod, refuse, test } from "../support/fixtures";
import {
  AUTHORIZE_TITLES,
  authorizeErrorPageSurfaces,
  authorizeShots,
  authorizeSignInSurfaces,
  busyButtonHeld,
} from "../support/musubi-surfaces";

/** `describeAuthError`'s sentence for a 429 (`osn/client/src/error-copy.ts`). */
const WAIT = "Too many attempts. Wait a while, then try again.";

/** The one sentence for a request used or expired (`AuthorizePage.tsx`). */
const USED_OR_EXPIRED = "This request has already been used or has expired.";

// Musubi's sign-in loads Turnstile, which the fixtures stand in for.
test.use({ turnstile: true });

test("musubi-authorize", async ({ page, flow }) => {
  flow.check(
    "every /authorize screen names its tab differently",
    Object.keys(AUTHORIZE_TITLES).length,
    new Set(Object.values(AUTHORIZE_TITLES)).size,
  );

  // An unknown client: osn-api cannot trust any redirect URI yet, so it
  // renders its own page rather than send the browser anywhere.
  const unknownClient = "cid_unknown_e2e";
  const errorPage = await flow.step("open /authorize for a client osn-api does not know", () => {
    const request = new URLSearchParams({
      client_id: unknownClient,
      redirect_uri: "https://unknown.example/callback",
      response_type: "code",
      scope: "openid",
      state: "e2e-unknown",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    });
    return page.goto(`${ORIGINS.osnApi}/authorize?${request}`);
  });
  flow.check("the error page answers 401", 401, errorPage?.status() ?? 0);
  await authorizeErrorPageSurfaces(flow, page, errorPage!, "invalid_client");
  flow.check(
    "no Content-Security-Policy message on osn-api's error page",
    "",
    flow.cspMessages(ORIGINS.osnApi).join("\n"),
  );

  // Signed out, Pulse's sign-in lands on Musubi's sign-in screen.
  const parked = page.waitForRequest((request) =>
    request.url().startsWith(`${ORIGINS.osnApi}/authorize?`),
  );
  const signInHeading = page.getByRole("heading", { name: "Sign in to Musubi", exact: true });
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  await flow.step("open Musubi's /authorize from Pulse, signed out", async () => {
    await page.goto(ORIGINS.pulseWeb);
    await page.getByRole("button", { name: "Continue with musubi" }).click();
    await expect(signInHeading).toBeVisible();
    await expect(cancel).toBeVisible();
  });
  const state = new URL((await parked).url()).searchParams.get("state") ?? "";
  const authorizeUrl = page.url();
  flow.check("the sign-in screen names its tab", AUTHORIZE_TITLES.signIn, await page.title());
  flow.check("the sign-in screen offers one Cancel", 1, await cancel.count());
  // At 320 by 640 the screen is taller than the viewport: it scrolls, and
  // Cancel keeps its touch height rather than being squeezed.
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  flow.check(
    "at 320px, the sign-in screen's Cancel is 44px tall",
    "44px",
    await cancel.evaluate((el) => getComputedStyle(el).height),
  );
  if (viewport) await page.setViewportSize(viewport);
  const foot = page.locator("main > footer");
  for (const [name, href] of [
    ["Terms", "/terms"],
    ["Privacy", "/privacy"],
  ] as const) {
    const link = foot.getByRole("link", { name, exact: true });
    flow.check(`/authorize's foot links ${name}`, href, (await link.getAttribute("href")) ?? "");
    flow.check(
      `/authorize's foot opens ${name} in a tab of its own`,
      "_blank noopener noreferrer",
      `${await link.getAttribute("target")} ${await link.getAttribute("rel")}`,
    );
  }
  await authorizeSignInSurfaces(flow, page);

  // The sign-up half: its own "Sign in instead" is the way back, and the
  // page offers no Cancel beside it.
  const signInInstead = page.getByRole("button", { name: "Sign in instead", exact: true });
  await flow.step("open the sign-up half", async () => {
    await page.getByRole("button", { name: "Create one" }).click();
    await expect(signInInstead).toBeVisible();
  });
  flow.check("the sign-up half names its tab", AUTHORIZE_TITLES.signUp, await page.title());
  flow.check("the sign-up half offers no page Cancel", 0, await cancel.count());
  flow.check(
    "the sign-up half links /terms and /privacy in its agreement line",
    "/terms /privacy",
    [
      await page.getByRole("link", { name: "Terms of Service", exact: true }).getAttribute("href"),
      await page.getByRole("link", { name: "Privacy Notice", exact: true }).getAttribute("href"),
    ].join(" "),
  );
  await authorizeShots(flow, page, "sign-up", signInInstead);
  await flow.step("back to sign-in with Sign in instead", async () => {
    await signInInstead.click();
    await expect(signInHeading).toBeVisible();
    await expect(cancel).toBeVisible();
  });
  flow.check("back on sign-in, the tab says so", AUTHORIZE_TITLES.signIn, await page.title());

  // A decline osn-api turns away for now: the screen says so in its notice
  // slot, and Cancel is there to press again.
  const declineUrl = `${ORIGINS.osnApi}/authorize/decline`;
  const refused = refuse("POST", 429, "rate_limited");
  await page.route(declineUrl, refused);
  try {
    await flow.step("Cancel, refused with a 429", async () => {
      await cancel.click();
      await expect(page.getByRole("alert").filter({ hasText: WAIT })).toBeVisible();
      await expect(cancel).toBeEnabled();
    });
  } finally {
    await page.unroute(declineUrl, refused);
  }
  flow.check(
    "the refused Cancel's sentence is the copy map's, in the slot above the panel",
    `Error: ${WAIT}`,
    ((await page.getByRole("alert").filter({ hasText: WAIT }).textContent()) ?? "").trim(),
  );

  // Cancel again, and osn-api takes it: held first, so the wait shows — Cancel
  // busy, the sign-in panel inert — then the browser goes back through Pulse's
  // callback with `access_denied` and the request's own `state`, and Pulse
  // says nothing was shared.
  const callback = page.waitForRequest((request) =>
    request.url().startsWith(`${PULSE_OIDC.redirectUri}?`),
  );
  const declineHeld = holdMethod("POST");
  await page.route(declineUrl, declineHeld.handler);
  try {
    await flow.step("Cancel, held", async () => {
      await cancel.click();
      await expect(page.getByRole("button", { name: "Cancelling…" })).toBeVisible();
    });
    await busyButtonHeld(
      flow,
      page.getByRole("button", { name: "Cancelling…" }),
      "Cancelling…",
      "cancel busy",
    );
    flow.check(
      "cancel busy: the sign-in panel is inert",
      true,
      await page.getByLabel("Email or @handle").evaluate((el) => el.closest("[inert]") !== null),
    );
    await flow.step("Cancel: back to Pulse with access_denied", async () => {
      declineHeld.release();
      await expect(
        page.getByText("Sign-in was cancelled. Nothing was shared with Pulse."),
      ).toBeVisible();
    });
  } finally {
    declineHeld.release();
    await page.unroute(declineUrl, declineHeld.handler);
  }
  const back = new URL((await callback).url()).searchParams;
  flow.check("the decline was taken", true, flow.saw("POST osn-api /authorize/decline 200"));
  flow.check("Pulse hears access_denied", "access_denied", back.get("error") ?? "");
  // The comparison, not the value: Pulse's `state` is random per run.
  flow.check("Pulse hears its own state back", true, back.get("state") === state);
  flow.check("the state was the request's", true, state.length > 0);
  flow.check("no code reaches Pulse", false, back.has("code"));

  // The spent request, opened again: the one sentence, no retry, and a way
  // to Musubi.
  const ended = page.getByRole("heading", { level: 1, name: USED_OR_EXPIRED });
  const toMusubi = page.getByRole("link", { name: "Go to Musubi", exact: true });
  await flow.step("open the spent request again", async () => {
    await page.goto(authorizeUrl);
    await expect(ended).toBeVisible();
  });
  flow.check("the ending names its tab", AUTHORIZE_TITLES.ended, await page.title());
  flow.check(
    "the ending says what to do",
    "Go back to the app you came from and start again.",
    ((await ended.locator("xpath=following-sibling::p").textContent()) ?? "").trim(),
  );
  flow.check("the ending offers no retry", 0, await page.getByRole("button").count());
  flow.check("Go to Musubi goes home", "/", (await toMusubi.getAttribute("href")) ?? "");
  await authorizeShots(flow, page, "used-or-expired", ended);

  await flow.step("Go to Musubi", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await toMusubi.click();
    await expect(page).toHaveURL(`${ORIGINS.musubi}/`);
    await expect(page.locator("aside")).toBeVisible();
  });
  const railFoot = page.locator("aside");
  for (const [name, href] of [
    ["Terms", "/terms"],
    ["Privacy", "/privacy"],
  ] as const) {
    flow.check(
      `the rail links ${name}`,
      href,
      (await railFoot.getByRole("link", { name, exact: true }).getAttribute("href")) ?? "",
    );
  }
  // DESIGN.md §Layout: the rail's foot sits 8px under the account, its links
  // 32px tall, and stays on screen on the shortest windows the rail shows in.
  const railTerms = railFoot.getByRole("link", { name: "Terms", exact: true });
  flow.check(
    "the rail's foot sits 8px under the account",
    8,
    await railTerms.evaluate((link) => {
      const links = link.parentElement!;
      return Math.round(
        links.getBoundingClientRect().top -
          links.previousElementSibling!.getBoundingClientRect().bottom,
      );
    }),
  );
  flow.check(
    "the rail's legal links are 32px tall",
    "32 32",
    await railFoot
      .getByRole("link")
      .filter({ hasText: /^(Terms|Privacy)$/ })
      .evaluateAll((links) => links.map((link) => link.getBoundingClientRect().height).join(" ")),
  );
  for (const [width, height] of [
    [1024, 600],
    [844, 390],
  ] as const) {
    await page.setViewportSize({ width, height });
    flow.check(
      `at ${width} by ${height}, the rail's foot is on screen`,
      true,
      await railTerms.evaluate((link) => link.getBoundingClientRect().bottom <= window.innerHeight),
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  flow.check(
    "no Content-Security-Policy message on a Musubi page",
    "",
    flow.cspMessages(ORIGINS.musubi).join("\n"),
  );
});
