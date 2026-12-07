/**
 * Musubi: create an account through the emailed link — confirmed in a second
 * browser, picking the number the first shows (a wrong pick on a first link
 * before it) — then a passkey; sign out,
 * sign back in with the passkey (a rate-limited try first), keep the session
 * across a reload, add a second profile from the account menu's "Add a
 * profile" and switch to it and back from the same menu, keep the shell when the profile list or a page
 * fails to load, add an authenticator app behind a passkey step-up and remove
 * it behind a step-up with the app's own code, keep the session past its
 * access token's expiry, list the connected apps (then authorise Pulse
 * through the API and revoke it there), approve a phone's cross-device
 * sign-in through the API, sign the page out — and say so — when the issuer
 * refuses to renew it; signed in again, sign the phone out from its row in
 * Settings' sessions and every other device after it, and acknowledge the
 * security banner's events behind a passkey step-up; sign out a
 * reload that has no cookie, sign in to Pulse through Musubi's `/authorize` —
 * the profile picker, with none chosen until a pick, then consent, Change
 * back to the picker for the other profile, and Allow as it, busy while its
 * decision is held — then open a third-party client's consent screen through
 * its account screen (`prompt=select_account`), and leave it undecided.
 * `/authorize`'s picker and account screens are shot at 320, 768 and 1440px,
 * and each screen's tab title read; the signed-out screens are
 * `musubi-authorize`'s.
 * Signed in, before the authenticator steps, it measures and shoots Musubi's
 * base styles and the notices the shell draws (`musubi-surfaces.ts`); signed
 * out by the refused renewal, the signed-out note's Sign in; on Pulse's
 * consent screen, its first-party mark and the chosen profile's name; on the
 * third-party one, its "Third-party app" chip and its scope rows. On the way it
 * reads the shared parts the auth views draw: the create-account dialog's
 * plain field labels and the date of birth's hint, its "Terms of Service"
 * opening the terms in a tab of their own with the typed address kept, the
 * sign-in dialog's label
 * and its standalone "Lost your passkey?" link, Continue busy while
 * `/login/passkey/begin` is held, and Discover's "Search for someone" inside
 * its empty note. It
 * holds the register send and enrol calls, the step-up's begin, the
 * authenticator's confirm and Pulse's revoke long enough to read each busy
 * button and see the ways out beside it disabled, and reads the authenticator
 * setup's two span labels. The step-up's first begin is never answered: past
 * the client's deadline the page aborts it, the step-up says it could not
 * connect and gives Cancel back, and the next try passes.
 *
 * The failures are made by answering one osn-api route in the page
 * (`refuse`), so no limiter or session on the stack is spent on them. Every
 * error line reads a sentence from `describeAuthError`, never the error's own
 * text.
 *
 * Musubi is served as it deploys, its Content-Security-Policy included
 * (`appSpecs` in `src/stack.ts`): the flow checks the policy it is served and
 * that no Musubi page logs a refusal under it, Turnstile's widget among them.
 * Access tokens live only in the page's memory; the flow checks that storage
 * never holds one.
 *
 * The first sign-up link is spent the wrong way: a `GET` on its routes
 * approves nothing, and a number that is not the one shown ends the request.
 * The link's page says so; the waiting tab keeps waiting, as it would for an
 * address nobody was mailed. Then a new tab of the same browser starts again
 * for the same address: it has none of the first tab's `sessionStorage`, so
 * the `previous` its begin sends comes from the entry the browser keeps for
 * its tabs in `localStorage` (the request, a secret that can only retire it
 * and the expiry — nothing about the address, and never the claim secret),
 * and osn-api retires the first request since the address is the same. The new link, with a new
 * number, is the one confirmed, after its page's first read fails once, and
 * the entry goes once the account is made.
 *
 * The session cookie is set by osn-api (`localhost:4000`) on responses to
 * Musubi's (`localhost:1422`) cross-origin fetches, so it only lands — and only
 * rides on later calls — when those fetches pass `credentials: "include"`.
 */

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { devices, type Locator, type Request, type Response, type Route } from "@playwright/test";

import {
  DB_FILES,
  MUSUBI_SECOND_PROFILE,
  ORIGINS,
  PEOPLE,
  PULSE_OIDC,
  SCREENSHOT_DIR,
  THIRD_PARTY_OIDC,
  TURNSTILE_ORIGIN,
} from "../../src/config";
import { type Drawn, watchDraws } from "../support/draw-watch";
import {
  addVirtualAuthenticator,
  cookieNamed,
  expect,
  confirmLinkOnPage,
  holdMethod,
  linkFor,
  mailFor,
  offeredNumbers,
  pickWrongNumberOnPage,
  queryOne,
  refuse,
  test,
  totpCode,
  waitingScreenNumber,
  writeRow,
} from "../support/fixtures";
import {
  AUTHORIZE_TITLES,
  authorizeShots,
  authorizeThirdPartySurfaces,
  authorizeVerifiedSurfaces,
  busyButtonHeld,
  busyButtonSurfaces,
  discoverEmptySurfaces,
  musubiNotice,
  musubiSurfaces,
  onPhone,
  otpDigitSurfaces,
  phoneTall,
  registerFieldSurfaces,
  removalSheetSurfaces,
  securityBannerSurfaces,
  securityLoadingSurfaces,
  sessionsSheetSurfaces,
  sessionsSurfaces,
  signedOutSurfaces,
  signInLinkSurfaces,
  totpSetupSurfaces,
} from "../support/musubi-surfaces";

const ada = PEOPLE.musubi;
/** The profile Settings adds to Ada's account part-way through. */
const second = MUSUBI_SECOND_PROFILE;

/**
 * The device name osn-api gives a session begun from a Pixel 7's browser
 * (`deriveUaLabel`, `osn/api/src/lib/ua-label.ts`): the phone that signs in
 * through a cross-device request.
 */
const PHONE = "Chrome on Android";

/** Where `@osn/client` keeps the stored account: never a token. */
const ACCOUNT_KEY = "@osn/client:account_session";

/** The stored account: whether a session is held, the profile the page is on and the sign-in's id, nothing else. */
const STORED_ACCOUNT =
  /^\{"hasSession":true,"activeProfileId":"usr_[a-z0-9_]+","signInId":"[0-9a-f-]{36}"\}$/;

/** A JSON Web Token, as any access or ID token osn-api issues is written. */
const JWT = /eyJ[\w-]+\.[\w-]+\./;

/**
 * The access-token lifetime osn-api issues on this stack, which sets no
 * `OSN_ACCESS_TOKEN_TTL` (`osn/api/src/build-deps.ts`).
 */
const ACCESS_TOKEN_TTL_MS = 300_000;

/**
 * How long a step-up call waits before `@osn/client` gives up on it
 * (`STEP_UP_DEADLINE_MS` in `osn/client/src/step-up.ts`; `flows.test.ts`
 * holds the two equal).
 */
const STEP_UP_DEADLINE_MS = 15_000;

/**
 * The policy the build writes (`contentSecurityPolicy` in
 * `musubi/social/vite.config.ts`), with each inline-script hash written as
 * `'sha256-…'`: scripts from Musubi itself, its one inline script (the theme
 * script in `musubi/social/index.html`, as C7 in
 * `musubi/social/tests/csp.test.ts` counts) and Turnstile; connections to
 * Musubi itself and osn-api.
 */
const MUSUBI_POLICY = `frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; script-src 'self' 'sha256-…' ${TURNSTILE_ORIGIN}; connect-src 'self' ${ORIGINS.osnApi}`;

/** `describeAuthError`'s sentences the flow reads (`osn/client/src/error-copy.ts`). */
const WAIT = "Too many attempts. Wait a while, then try again.";
const CONNECTION = "We couldn't connect. Check your connection and try again.";

// Musubi's forms load Turnstile, which the fixtures stand in for.
test.use({ turnstile: true });

test("musubi-passkey", async ({ page, context, browser, flow }) => {
  const authenticator = await addVirtualAuthenticator(page);
  // The shell's Sign in, in the rail or the top bar: a signed-out page draws
  // its own in its note as well.
  const shellSignIn = () => page.locator("aside, header").getByRole("button", { name: "Sign in" });
  /** A toast on screen, by its words. */
  const toast = (text: string) => page.locator("[data-toast-id]").getByText(text, { exact: true });
  // The virtual authenticator answers a conditional-UI (autofill) request on
  // its own, which a person never does: it would sign in the moment the dialog
  // opens, racing the "@handle → Continue" path this flow drives. Report
  // conditional mediation as unavailable, as on a browser without it.
  await page.addInitScript(() => {
    PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
  });

  let servedPolicy = "";
  await flow.step("open Musubi", async () => {
    const response = await page.goto(ORIGINS.musubi);
    servedPolicy = (await response?.headerValue("content-security-policy")) ?? "";
    await expect(page.getByRole("button", { name: "Create account" }).first()).toBeVisible();
    // The page names the tab once it has rendered; the shell can land first.
    await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeVisible();
  });
  flow.check("tab title", "Connections · Musubi", await page.title());
  flow.check(
    "Musubi is served the policy its build wrote",
    MUSUBI_POLICY,
    servedPolicy.replace(/'sha256-[A-Za-z0-9+/]+=*'/g, "'sha256-…'"),
  );

  // Every value Musubi keeps in the browser's storage, none of which may be a token.
  const storedValues = () =>
    page.evaluate(() => [...Object.values(localStorage), ...Object.values(sessionStorage)]);
  const storedAccount = () => page.evaluate((key) => localStorage.getItem(key) ?? "", ACCOUNT_KEY);

  // The narrowest phone: the signed-out top bar must hold the wordmark, the
  // theme toggle, "Sign in" and "Create account" without running off the right
  // edge.
  const viewport = page.viewportSize();
  let createAccountRight = Number.POSITIVE_INFINITY;
  await flow.step("signed-out top bar at 320px", async () => {
    await page.setViewportSize({ width: 320, height: 640 });
    const box = await page
      .getByRole("button", { name: "Create account" })
      .filter({ visible: true })
      .boundingBox();
    createAccountRight = box ? box.x + box.width : createAccountRight;
    if (viewport) await page.setViewportSize(viewport);
  });
  flow.check("Create account fits a 320px screen", true, createAccountRight <= 320);

  await flow.step("register: open the dialog", async () => {
    await page.getByRole("button", { name: "Create account" }).first().click();
    await expect(page.getByLabel("Date of birth")).toBeVisible();
  });
  await registerFieldSurfaces(flow, page);

  // Each register call below is held until its busy button has been read: the
  // button keeps focus through the wait, and the dialog's ways out wait too.
  const registerDialog = page.getByRole("dialog");
  const registerCancel = registerDialog.getByRole("button", { name: "Cancel", exact: true });
  const registerBegin = `${ORIGINS.osnApi}/register/begin`;
  const sendHeld = holdMethod("POST");
  await page.route(registerBegin, sendHeld.handler);
  try {
    await flow.step("register: type the address", async () => {
      await page.getByLabel("Email").fill(ada.email);
    });
    // The agreement line's "Terms of Service" opens the terms in a tab of its
    // own, so the form keeps what was typed while they are read.
    const termsTab = await flow.step("register: read the terms in a tab of their own", async () => {
      const link = registerDialog.getByRole("link", { name: "Terms of Service", exact: true });
      await expect(link).toBeVisible();
      const [opened] = await Promise.all([page.waitForEvent("popup"), link.click()]);
      const heading = opened.getByRole("heading", { level: 1 });
      await expect(heading).toHaveText("Terms of Service");
      const read = { path: new URL(opened.url()).pathname, heading: await heading.innerText() };
      await opened.close();
      return read;
    });
    flow.check("register: the Terms link opens /terms", "/terms", termsTab.path);
    flow.check("register: the new tab is the terms", "Terms of Service", termsTab.heading);
    flow.check(
      "register: the address is still typed after reading the terms",
      ada.email,
      await page.getByLabel("Email").inputValue(),
    );
    flow.check(
      "register: the Privacy Notice link points at /privacy",
      "/privacy",
      (await registerDialog
        .getByRole("link", { name: "Privacy Notice", exact: true })
        .getAttribute("href")) ?? "",
    );
    await flow.step("register: details", async () => {
      await page.getByLabel("Handle").fill(ada.handle);
      await page.getByLabel("Date of birth").fill("1990-01-01");
      await page.getByLabel("Display name (optional)").fill(ada.name);
      await page.getByRole("button", { name: "Send verification link" }).click();
      await expect(registerDialog.getByRole("button", { name: "Sending…" })).toBeVisible();
    });
    await busyButtonHeld(
      flow,
      registerDialog.getByRole("button", { name: "Sending…" }),
      "Sending…",
      "register send busy",
    );
    flow.check("register send busy: Cancel waits", true, await registerCancel.isDisabled());
  } finally {
    sendHeld.release();
    await page.unroute(registerBegin, sendHeld.handler);
  }

  await flow.step("register: the link is sent", async () => {
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  });
  const dialogAlert = page.getByRole("dialog").getByRole("alert");

  // The number the waiting screen shows, which the link's page asks for.
  const pairingCode = await flow.step("register: read the number on the waiting screen", () =>
    waitingScreenNumber(page),
  );
  flow.check("the waiting screen shows a two-digit number", true, /^\d{2}$/.test(pairingCode));

  // What this browser keeps for its other tabs, beside this tab's own wait.
  const liveEntry = () => page.evaluate(() => localStorage.getItem("osn.signup.live"));
  await expect.poll(liveEntry).not.toBeNull();
  const shared = (await liveEntry()) ?? "{}";
  const ownWait = (await page.evaluate(() => sessionStorage.getItem("osn.signup.pending"))) ?? "{}";
  const firstClaim = (JSON.parse(ownWait) as { claimSecret?: string }).claimSecret ?? "";
  flow.check("this tab keeps its claim secret", true, /^[a-f0-9]{64}$/.test(firstClaim));
  flow.check(
    "the shared entry holds the request, its retire secret and its expiry",
    "expiresAt,requestId,retireSecret",
    Object.keys(JSON.parse(shared) as object)
      .toSorted()
      .join(","),
  );
  flow.check("the shared entry holds no address", false, shared.includes(ada.email.toLowerCase()));
  flow.check("the shared entry holds no claim secret", false, shared.includes(firstClaim));

  const link = await linkFor(ada.email);
  const [verification] = await mailFor(ada.email);
  flow.check(
    "registration email subject",
    "Confirm your Musubi email",
    verification?.subject ?? "",
  );
  flow.check(
    "the email names the handle",
    true,
    verification?.text.includes(`@${ada.handle}`) ?? false,
  );
  flow.check(
    "the link opens Musubi",
    true,
    link.url.startsWith(`${ORIGINS.musubi}/verify/signup_`),
  );
  flow.check("the secret rides in the fragment", false, link.url.includes("?"));

  // A second browser: the device the email is opened on.
  const phoneContext = await browser.newContext();
  const phone = await flow.newPage(phoneContext);
  const confirms = () => flow.count("POST osn-api /email-link/:id/confirm");

  await flow.step(
    "phone: a link cut short and an unknown link are dead, and confirm nothing",
    async () => {
      await phone.goto(link.url.slice(0, link.url.indexOf("#")));
      await expect(phone.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
      await phone.goto(`${ORIGINS.musubi}/verify/nothing_here`);
      await expect(phone.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
    },
  );
  flow.check("no confirm sent for a dead link", 0, confirms());

  await flow.step("phone: open the link", async () => {
    await phone.goto(link.url);
    await expect(phone.getByRole("heading", { name: "Confirm this email" })).toBeVisible();
  });
  flow.check("the secret left the address bar", false, phone.url().includes("#"));
  flow.check("opening the link confirmed nothing", 0, confirms());
  flow.check(
    "the page offers the waiting screen's number",
    1,
    await phone.getByRole("button", { name: pairingCode, exact: true }).count(),
  );

  // A mail scanner fetches what it finds; no route of the link's answers a GET.
  const getStatuses = await flow.step("phone: a GET on the link's routes", async () => {
    const statuses: number[] = [];
    for (const route of ["confirm", "candidates"]) {
      const url = `${ORIGINS.osnApi}/email-link/${link.requestId}/${route}`;
      // oxlint-disable-next-line no-await-in-loop -- one request after the other
      const response = await phone.request.get(url);
      flow.recordRequest("GET", url, response.status());
      statuses.push(response.status());
    }
    return statuses;
  });
  flow.check("a GET on the confirm route is not found", 404, getStatuses[0] ?? 0);
  flow.check("a GET on the candidates route is not found", 404, getStatuses[1] ?? 0);
  flow.check("the GETs confirmed nothing", 0, confirms());
  flow.check(
    "the first browser still waits",
    true,
    await page.getByRole("heading", { name: "Check your email" }).isVisible(),
  );

  const wrong = await flow.step("phone: pick a number that is not the one shown", async () => {
    const picked = await pickWrongNumberOnPage(phone, pairingCode);
    await expect(phone.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
    return picked;
  });
  flow.check("the number picked was not the one shown", true, wrong !== pairingCode);
  flow.check(
    "the wrong pick was answered",
    true,
    flow.saw("POST osn-api /email-link/:id/confirm 200"),
  );

  const statusPolls = "POST osn-api /register/:id/status";
  const pollsBeforeWait = flow.count(statusPolls);
  await flow.step("register: the first browser polls again and still waits", async () => {
    await expect
      .poll(() => flow.count(statusPolls) > pollsBeforeWait, { timeout: 20_000 })
      .toBe(true);
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  });
  flow.check(
    "the waiting tab is not told of the wrong pick",
    0,
    await page.getByRole("heading", { name: "Your link has expired" }).count(),
  );
  flow.check(
    "a wrong pick made no account",
    false,
    flow.saw("POST osn-api /register/:id/status 201"),
  );

  // The first request after the wrong pick is over, but reads `pending` to its
  // claim secret, as one nobody acted on, until it expires or is retired.
  const firstStatus = async () => {
    const url = `${ORIGINS.osnApi}/register/${link.requestId}/status`;
    const response = await page.request.post(url, {
      // As the page sends it: osn-api checks the Origin of every POST.
      headers: { Origin: ORIGINS.musubi },
      data: { claimSecret: firstClaim },
    });
    flow.recordRequest("POST", url, response.status());
    return ((await response.json()) as { status?: string }).status ?? "";
  };
  flow.check("the first request reads pending before the restart", "pending", await firstStatus());

  const restart = await flow.step(
    "register: a new tab of this browser starts again for the same address",
    async () => {
      // A new tab shares the browser's `localStorage` and none of this tab's
      // `sessionStorage`: this tab with its own storage gone and reloaded.
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      await page.getByRole("button", { name: "Create account" }).first().click();
      await page.getByLabel("Email").fill(ada.email);
      await page.getByLabel("Handle").fill(ada.handle);
      await page.getByLabel("Date of birth").fill("1990-01-01");
      await page.getByLabel("Display name (optional)").fill(ada.name);
      await expect(page.getByRole("button", { name: "Send verification link" })).toBeEnabled();
      const sent = page.waitForRequest(
        (request) => request.url() === registerBegin && request.method() === "POST",
      );
      await page.getByRole("button", { name: "Send verification link" }).click();
      const body = (await sent).postDataJSON() as { previous?: { requestId?: string } };
      await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
      return body;
    },
  );
  flow.check(
    "the restart's previous carries the request and its retire secret, nothing else",
    "requestId,retireSecret",
    Object.keys(restart.previous ?? {})
      .toSorted()
      .join(","),
  );
  flow.check(
    "the restart's previous names the first request",
    true,
    restart.previous?.requestId === link.requestId,
  );
  flow.check("the restart retired the first request", "expired", await firstStatus());
  const secondCode = await flow.step("register: read the new number", () =>
    waitingScreenNumber(page),
  );
  flow.check("the new waiting screen shows a two-digit number", true, /^\d{2}$/.test(secondCode));

  // A reload loses the tab's page state; the stored wait brings it back, with
  // the number the poll gives again.
  await flow.step("register: a reload returns to the same wait", async () => {
    await page.reload();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  });
  // The number is drawn at random per request, so the record holds whether
  // the two match, never the number: a rerun must write the same results.
  flow.check(
    "the reloaded waiting screen shows the same number",
    true,
    (await waitingScreenNumber(page)) === secondCode,
  );
  const secondLink = await linkFor(ada.email, 1);
  flow.check("the new link is a new request", true, secondLink.requestId !== link.requestId);

  // The first candidates read fails with a 503; the page says so, and Try
  // again reads once more. The route stays installed (it passes every later
  // request on), and only the first read is refused.
  let refusedReads = 0;
  await phone.route("**/email-link/*/candidates", async (route) => {
    if (route.request().method() !== "POST" || refusedReads > 0) return route.fallback();
    refusedReads += 1;
    return route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
  });
  await flow.step("phone: open the new link, and read again after a failed read", async () => {
    await phone.goto(secondLink.url);
    await expect(
      phone.getByRole("heading", { name: "We couldn't open this link just now" }),
    ).toBeVisible();
    await phone.getByRole("button", { name: "Try again" }).click();
    await expect(phone.getByRole("heading", { name: "Confirm this email" })).toBeVisible();
  });
  flow.check("the failed read was refused once", 1, refusedReads);

  await flow.step("phone: pick the number and confirm", async () => {
    await confirmLinkOnPage(phone, secondCode);
    await expect(phone.getByRole("heading", { name: "Confirmed" })).toBeVisible();
  });

  // The same link again, after the request is confirmed: a fresh page load
  // (the address differs from the open page's only by its fragment, which
  // would not reload it), one candidates read and no pick offered.
  await flow.step("phone: the same link again says Confirmed and offers no number", async () => {
    await phone.goto("about:blank");
    await phone.goto(secondLink.url);
    await expect(phone.getByRole("heading", { name: "Confirmed" })).toBeVisible();
  });
  flow.check("a confirmed link offers no number", 0, await offeredNumbers(phone).count());
  flow.check(
    "the phone is offered no Continue",
    0,
    await phone.getByRole("button", { name: "Continue" }).count(),
  );
  flow.check(
    "the phone holds no session",
    false,
    (await cookieNamed(phoneContext, ORIGINS.osnApi, "osn_session")) !== undefined,
  );

  await flow.step("register: the first browser finishes on its own", async () => {
    await expect(page.getByRole("button", { name: "Add a passkey" })).toBeVisible({
      timeout: 20_000,
    });
  });
  flow.check(
    "account created by the waiting tab",
    true,
    flow.saw("POST osn-api /register/:id/status 201"),
  );
  flow.check("sign-up begun twice", 2, flow.count("POST osn-api /register/begin "));
  flow.check("the shared entry goes once the account is made", true, (await liveEntry()) === null);
  flow.check(
    "the first browser holds the session cookie",
    true,
    (await cookieNamed(context, ORIGINS.osnApi, "osn_session")) !== undefined,
  );
  await phoneContext.close();

  // Until the passkey is in, the session is restricted: a reload publishes
  // none, and the dialog comes back on the step that adds one.
  const grantsBeforePasskeyReload = flow.count("POST osn-api /token 200");
  await flow.step("register: a reload on the passkey step comes back to it", async () => {
    await page.reload();
    await expect(registerDialog.getByRole("button", { name: "Add a passkey" })).toBeVisible();
    await expect(registerDialog.getByText(`@${ada.handle}`)).toBeVisible();
  });
  flow.check(
    "the reload renewed the cookie",
    true,
    flow.count("POST osn-api /token 200") > grantsBeforePasskeyReload,
  );
  flow.check("the reload published no session", "", await storedAccount());

  const passkeyRegisterBegin = `${ORIGINS.osnApi}/passkey/register/begin`;
  const enrollHeld = holdMethod("POST");
  await page.route(passkeyRegisterBegin, enrollHeld.handler);
  try {
    await flow.step("register: enroll passkey waits on begin", async () => {
      await page.getByRole("button", { name: "Add a passkey" }).click();
      await expect(
        registerDialog.getByRole("button", { name: "Waiting for your passkey…" }),
      ).toBeVisible();
    });
    await busyButtonHeld(
      flow,
      registerDialog.getByRole("button", { name: "Waiting for your passkey…" }),
      "Waiting for your passkey…",
      "register enroll busy",
    );
    flow.check("register enroll busy: Cancel waits", true, await registerCancel.isDisabled());
  } finally {
    enrollHeld.release();
    await page.unroute(passkeyRegisterBegin, enrollHeld.handler);
  }
  await flow.step("register: enroll passkey", async () => {
    await expect(page.getByRole("button", { name: `@${ada.handle}` })).toBeVisible();
  });

  const notices = await mailFor(ada.email, (m) => m.subject.startsWith("A passkey was added"));
  flow.check(
    "passkey-added notice subject",
    "A passkey was added to your Musubi account",
    notices.find((m) => m.subject.startsWith("A passkey was added"))?.subject ?? "",
  );

  const credentials = await authenticator.credentials();
  flow.check("authenticator holds one passkey", 1, credentials.length);
  flow.check("passkey RP ID", "localhost", credentials[0]?.rpId ?? "");

  await flow.step("sign out", async () => {
    await page.getByRole("button", { name: `@${ada.handle}` }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(shellSignIn()).toBeVisible();
    await expect(toast("Signed out")).toBeVisible();
  });
  flow.check("sign-out says so in one toast", 1, await toast("Signed out").count());
  flow.check(
    "session cookie cleared on sign-out",
    false,
    (await cookieNamed(context, ORIGINS.osnApi, "osn_session")) !== undefined,
  );

  const passkeyBegin = `${ORIGINS.osnApi}/login/passkey/begin`;
  const identifierField = page.getByLabel("Email or @handle");
  let rateLimitedLine = "";
  let describedByLine = false;
  await flow.step("sign in: open the dialog", async () => {
    await shellSignIn().click();
    await expect(identifierField).toBeVisible();
  });
  await signInLinkSurfaces(flow, page);

  await flow.step("sign in: a rate-limited try says to wait", async () => {
    const handler = refuse("POST", 429, "rate_limited");
    await page.route(passkeyBegin, handler);
    try {
      await identifierField.fill(`@${ada.handle}`);
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(dialogAlert).toContainText(WAIT);
      // Read with the field, not only announced when it appears.
      await expect(identifierField).toHaveAccessibleDescription(
        `Error: ${WAIT} Lost your passkey?`,
      );
      rateLimitedLine = (await dialogAlert.textContent()) ?? "";
      const lineId = (await dialogAlert.getAttribute("id")) ?? "";
      describedByLine =
        lineId !== "" &&
        ((await identifierField.getAttribute("aria-describedby")) ?? "")
          .split(" ")
          .includes(lineId);
    } finally {
      await page.unroute(passkeyBegin, handler);
    }
  });
  flow.check(
    "a rate-limited sign-in reads the wait sentence, beside the way out",
    `Error: ${WAIT} Lost your passkey?`,
    rateLimitedLine,
  );
  flow.check("the line is the field's description", true, describedByLine);
  flow.check(
    "the way out is a button inside the line",
    1,
    await dialogAlert.getByRole("button", { name: "Lost your passkey?" }).count(),
  );
  flow.check(
    "no toast repeats the error",
    0,
    await page.locator('[data-toast-id][data-tone="error"]').count(),
  );

  // Begin is held until the busy button has been read and shot, then goes on
  // to osn-api; the preflight is never held.
  let releaseBegin = () => {};
  const beginHeld = new Promise<void>((resolve) => (releaseBegin = resolve));
  const holdBegin = async (route: Route) => {
    if (route.request().method() === "POST") await beginHeld;
    await route.fallback();
  };
  const verifying = page.getByRole("dialog").getByRole("button", { name: "Verifying…" });
  await page.route(passkeyBegin, holdBegin);
  try {
    await flow.step("sign in with passkey: Continue waits on begin", async () => {
      // The refused try spent the verification token; the widget hands the
      // form a fresh one before Continue works again.
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(verifying).toBeVisible();
    });
    await busyButtonSurfaces(flow, page, verifying, "Verifying…");
  } finally {
    releaseBegin();
    await page.unroute(passkeyBegin, holdBegin);
  }
  await flow.step("sign in with passkey", async () => {
    await expect(page.getByRole("button", { name: `@${ada.handle}` })).toBeVisible();
  });

  const cookie = await cookieNamed(context, ORIGINS.osnApi, "osn_session");
  flow.check("osn_session cookie set by osn-api", true, cookie !== undefined);
  flow.check("osn_session is HttpOnly", true, cookie?.httpOnly ?? false);
  flow.check("osn_session is SameSite=Lax", "Lax", cookie?.sameSite ?? "");
  flow.check(
    "signed in, no stored value holds a token",
    false,
    (await storedValues()).some((v) => JWT.test(v)),
  );
  flow.check(
    "the stored account is its two fields",
    true,
    STORED_ACCOUNT.test(await storedAccount()),
  );

  const grantsBeforeReload = flow.count("POST osn-api /token 200");
  await flow.step("reload restores the session from the cookie alone", async () => {
    // The stored account holds no token, so the only way back to a session is
    // the HttpOnly cookie riding on a credentialed `POST /token`.
    await page.reload();
    await expect(page.getByRole("button", { name: `@${ada.handle}` })).toBeVisible();
  });
  flow.check(
    "one POST /token restores the session",
    1,
    flow.count("POST osn-api /token 200") - grantsBeforeReload,
  );

  // Signed in. The surfaces move inside the app and load no page, so they list
  // no profiles.
  await musubiSurfaces(flow, page, ada.name);

  // A second profile, made from the account menu's "Add a profile", on
  // Settings; no sign-in. The account menu then switches to it and back
  // through the real provider, and `/authorize` below offers the two as a
  // choice. The add-a-profile card opens the same sheet; the surfaces above
  // open and close it from there, never submitting it.
  // First the account's cap drops to one, the one profile it holds, while the
  // page's list still carries sign-up's five: a tab left open while another
  // device made a profile. The menu and Settings still offer "Add a profile",
  // osn-api refuses the create, and the sheet says the account has reached its
  // limit rather than asking for the details again, with the handle not marked
  // wrong. The refusal lists the profiles again, so behind the open sheet
  // Settings' profiles give way to the limit's line. The refusal and the create
  // list once each: the two lists the surfaces leave unspent by reaching
  // /privacy and /terms inside the app (the check at the flow's end).
  const accountCap = (cap: number) =>
    writeRow(
      DB_FILES.osn,
      "UPDATE accounts SET max_profiles = ? WHERE id = (SELECT account_id FROM users WHERE handle = ?)",
      cap,
      ada.handle,
    );
  const createSheet = page.getByRole("dialog", { name: "Create a new profile" });
  const create = createSheet.getByRole("button", { name: "Create profile" });
  const limitLine = "You've reached this account's limit of profiles.";
  // Settings' profiles, found by text: behind the open sheet the page is
  // hidden from the accessibility tree, which the role engine skips.
  const settingsAdd = page.locator("main").getByText("Add a profile", { exact: true });
  // Any cap, so the check below reads the number the page shows.
  const settingsCapLine = page
    .locator("main")
    .getByText(/^You've reached this account's limit of \d/);
  accountCap(1);
  const listsBeforeRefusal = flow.count("GET osn-api /profiles/list 200");
  await flow.step("a create past the account's cap says it has reached its limit", async () => {
    await page.getByRole("link", { name: "Settings" }).first().click();
    // The list the page holds predates the cap, so Settings still offers one.
    await expect(settingsAdd).toHaveCount(1);
    await page.locator("aside").getByRole("button", { name: /@/ }).click();
    await page.getByRole("menuitem", { name: "Add a profile" }).click();
    await createSheet.getByLabel("Handle").fill(second.handle);
    await createSheet.getByLabel("Display name (optional)").fill(second.name);
    await expect(create).toBeEnabled();
    await create.click();
    await expect(createSheet.getByRole("alert")).toContainText(limitLine);
    await expect(settingsCapLine).toBeVisible();
    const shots = join(SCREENSHOT_DIR, "musubi-profile-cap");
    mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: join(shots, "refused-create.png") });
    // The line sits below the fold: scrolled to the foot of the view, under the
    // centred sheet, so the second shot holds both.
    await settingsCapLine.evaluate((el) => el.scrollIntoView({ block: "end" }));
    await page.screenshot({ path: join(shots, "refused-create-settings.png") });
  });
  flow.check(
    "past the cap: the sheet says the account has reached its limit",
    `Error: ${limitLine}`,
    ((await createSheet.getByRole("alert").textContent()) ?? "").trim(),
  );
  flow.check(
    "past the cap: the handle is not marked wrong",
    "",
    (await createSheet.getByLabel("Handle").getAttribute("aria-invalid")) ?? "",
  );
  flow.check(
    "past the cap: behind the open sheet, Settings' profiles read the account's limit",
    "1 You've reached this account's limit of 1 profile.",
    `${await createSheet.count()} ${(await settingsCapLine.textContent()) ?? ""}`,
  );
  flow.check("past the cap: Settings offers no Add a profile", 0, await settingsAdd.count());
  flow.check(
    "past the cap: osn-api refused one create",
    1,
    flow.count("POST osn-api /profiles/create 400"),
  );
  flow.check(
    "past the cap: the account still holds one profile",
    1,
    queryOne<{ n: number }>(
      DB_FILES.osn,
      "SELECT COUNT(*) AS n FROM users WHERE account_id = (SELECT account_id FROM users WHERE handle = ?)",
      ada.handle,
    )?.n ?? -1,
  );

  // Then the account may hold two, and the same sheet makes the second
  // profile, which reaches the cap: the list the create makes carries the
  // account's own cap, and the menu below then offers no add. Two, not
  // sign-up's five, so the check reads the row.
  accountCap(2);
  await flow.step("the same sheet makes a second profile once the cap is two", async () => {
    await create.click();
    await expect(toast(`Profile @${second.handle} created`)).toBeVisible();
    await expect(createSheet).toHaveCount(0);
  });
  // The refusal lists the profiles before its line shows, and the create before
  // its toast shows, so every list the two presses started has answered: one
  // each.
  flow.check(
    "a refused create and a made one list the profiles once each",
    2,
    flow.count("GET osn-api /profiles/list 200") - listsBeforeRefusal,
  );
  flow.check(
    "the account holds both profiles",
    `${ada.handle} ${second.handle}`,
    queryOne<{ handles: string }>(
      DB_FILES.osn,
      `SELECT group_concat(handle, ' ') AS handles FROM (
         SELECT handle FROM users
         WHERE account_id = (SELECT account_id FROM users WHERE handle = ?)
         ORDER BY handle
       )`,
      ada.handle,
    )?.handles ?? "",
  );

  const accountMenu = page.locator("aside").getByRole("button", { name: /@/ });
  // Kobalte hides `<body>` from the accessibility tree for a frame or two as a
  // menu opens or unmounts, and the role engine skips a hidden tree, so the
  // menu and its rows are found by their `role` attributes instead.
  const menu = page.locator('[role="menu"]');
  const profileRows = menu.locator('[role="menuitemradio"]');
  const rowOf = (handle: string) => profileRows.filter({ hasText: `@${handle}` });
  const rowsChecked = async () =>
    (
      await profileRows.evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-checked")))
    ).join(" ");
  const switches = () => flow.count("POST osn-api /profiles/switch ");
  const capLine = menu.locator('[role="menuitem"]', {
    hasText: "You've reached this account's limit of 2 profiles.",
  });
  await flow.step("account menu: open it on two profiles", async () => {
    await accountMenu.click();
    await expect(profileRows).toHaveCount(2);
    await expect(capLine).toHaveCount(1);
  });
  flow.check("account menu: a radio row per profile", 2, await profileRows.count());
  flow.check(
    "account menu: at the account's cap of two, no Add a profile",
    0,
    await menu.locator('[role="menuitem"]', { hasText: "Add a profile" }).count(),
  );
  flow.check(
    "account menu: the cap's line is a row that cannot be chosen",
    "true",
    (await capLine.getAttribute("aria-disabled")) ?? "",
  );
  flow.check(
    "account menu: the profile in force is the checked row",
    "true false",
    await rowsChecked(),
  );
  await flow.step("account menu: choose the second profile", async () => {
    await rowOf(second.handle).click();
    await expect(toast(`Switched to @${second.handle}`)).toBeVisible();
    await expect(menu).toHaveCount(0);
  });
  await flow.step("account menu: reopen it after the switch", async () => {
    await accountMenu.click();
    await expect(profileRows).toHaveCount(2);
  });
  flow.check("account menu: the switch moved the checked row", "false true", await rowsChecked());
  flow.check("account menu: one switch sent", 1, switches());
  // Back to the first profile, so the steps below run as the person signed
  // in at the start.
  await flow.step("account menu: switch back to the first profile", async () => {
    await rowOf(ada.handle).click();
    await expect(toast(`Switched to @${ada.handle}`)).toBeVisible();
    await expect(menu).toHaveCount(0);
    await accountMenu.click();
    await expect(profileRows).toHaveCount(2);
  });
  flow.check(
    "account menu: switched back, the first row checked",
    "true false",
    await rowsChecked(),
  );
  flow.check("account menu: two switches sent in all", 2, switches());
  await flow.step("account menu: close it", async () => {
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  });

  const nav = page.getByRole("link", { name: "Settings" }).first();
  const profilesList = `${ORIGINS.osnApi}/profiles/list`;
  const profilesNotice = page.getByRole("alert").filter({ hasText: "Your profiles didn't load." });
  await flow.step("a failed profile list keeps the shell", async () => {
    const handler = refuse("GET", 500, "internal_error");
    await page.route(profilesList, handler);
    try {
      await page.reload();
      await expect(profilesNotice).toBeVisible();
      await expect(nav).toBeVisible();
    } finally {
      await page.unroute(profilesList, handler);
    }
  });
  flow.check(
    "the failed list says so, and nothing more for a 500",
    "Error: Your profiles didn't load. Try again",
    (await profilesNotice.textContent()) ?? "",
  );
  await musubiNotice(flow, page, "profiles-failed", profilesNotice, "--ui-danger");
  let rateLimitedList = "";
  await flow.step("a rate-limited retry of the profile list says to wait", async () => {
    const handler = refuse("GET", 429, "rate_limited");
    await page.route(profilesList, handler);
    try {
      await profilesNotice.getByRole("button", { name: "Try again" }).click();
      await expect(profilesNotice).toContainText(WAIT);
      // Try again is back once the retry has settled.
      await expect(profilesNotice.getByRole("button", { name: "Try again" })).toBeVisible();
      rateLimitedList = (await profilesNotice.textContent()) ?? "";
    } finally {
      await page.unroute(profilesList, handler);
    }
  });
  flow.check(
    "a rate-limited list names the wait",
    `Error: Your profiles didn't load. ${WAIT} Try again`,
    rateLimitedList,
  );
  const listsBeforeRetry = flow.count("GET osn-api /profiles/list 200");
  await flow.step("the profile list's Try again lists again", async () => {
    await profilesNotice.getByRole("button", { name: "Try again" }).click();
    await expect(profilesNotice).toHaveCount(0);
  });
  flow.check(
    "Try again sent one list",
    1,
    flow.count("GET osn-api /profiles/list 200") - listsBeforeRetry,
  );

  // `ConnectionsPage` reads its list without catching, so a failed list
  // throws while the page renders: the case the shell's boundary is for.
  const connectionsList = `${ORIGINS.osnApi}/graph/connections`;
  const pageNotice = page.getByRole("alert").filter({ hasText: "This page didn't load." });
  const connectionsLink = page.getByRole("link", { name: "Connections" }).first();
  let pageLine = "";
  await flow.step("a failed page keeps the shell, and the nav leaves it", async () => {
    const handler = refuse("GET", 500, "internal_error");
    await page.route(connectionsList, handler);
    try {
      await connectionsLink.click();
      await expect(pageNotice).toBeVisible();
      await expect(nav).toBeVisible();
      pageLine = (await pageNotice.textContent()) ?? "";
      await musubiNotice(flow, page, "page-failed", pageNotice, "--ui-danger");
      await nav.click();
      await expect(page.getByText("Handles cannot be changed.", { exact: true })).toBeVisible();
      await connectionsLink.click();
      await expect(pageNotice).toBeVisible();
    } finally {
      await page.unroute(connectionsList, handler);
    }
    await pageNotice.getByRole("button", { name: "Try again" }).click();
    await expect(pageNotice).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Connection filters" })).toBeVisible();
  });
  flow.check(
    "the failed page says so in its own words, with Try again",
    "Error: This page didn't load. Try again",
    pageLine,
  );

  // A new account shares no organisation and has no connection, so Discover
  // has nothing to suggest and points at search.
  await flow.step("Discover with nothing to suggest", async () => {
    await page.getByRole("link", { name: "Discover" }).first().click();
    await expect(page.getByText("No suggestions yet.", { exact: false })).toBeVisible();
  });
  await discoverEmptySurfaces(flow, page);

  const settingsTab = (name: string) =>
    page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name, exact: true });

  // The passkey list's read, held: the list's own placeholder is on screen in
  // its place, not Settings' fallback for the whole tab.
  const passkeysList = `${ORIGINS.osnApi}/passkeys`;
  const listHeld = holdMethod("GET");
  let placeholderHeight = "";
  await page.route(passkeysList, listHeld.handler);
  try {
    await flow.step("Settings → Security while the passkey list loads", async () => {
      await page.getByRole("link", { name: "Settings" }).first().click();
      await settingsTab("Security").click();
      await expect(page.getByRole("heading", { name: "Passkeys", exact: true })).toBeVisible();
    });
    placeholderHeight = await securityLoadingSurfaces(flow, page);
  } finally {
    listHeld.release();
    await page.unroute(passkeysList, listHeld.handler);
  }
  let rowHeight = "";
  // The passkey's name as the list shows it, read off its Rename.
  let passkeyName = "";
  // A passkey row. A signed-in session's row can carry the same
  // browser-and-system name the passkey started with, so checks that a name
  // is gone, or was never drawn, look only here.
  const passkeyRow = 'li:has(button[aria-label^="Rename "])';
  await flow.step("Settings → Security once the passkey list lands", async () => {
    await expect(page.getByRole("button", { name: "Rename" })).toBeVisible();
    passkeyName = (
      (await page.getByRole("button", { name: /^Rename / }).getAttribute("aria-label")) ?? ""
    ).replace(/^Rename /, "");
    rowHeight = await page
      .locator("li")
      .filter({ has: page.getByRole("button", { name: "Rename" }) })
      .evaluate((el) => getComputedStyle(el).height);
  });
  // Nothing below the list moves when it lands.
  flow.check("a passkey row is as tall as its loading placeholder", placeholderHeight, rowHeight);
  // osn-api named the sign-up's passkey after the browser that enrolled it:
  // the suite's Chromium, on whichever system runs it.
  flow.check(
    "the passkey is named after the browser that added it",
    true,
    /^Chrome on (Linux|macOS|Windows)$/.test(passkeyName),
  );

  // The enrolment's step-up is a passkey assertion the virtual authenticator
  // answers; the removal's is a code from the app itself. Each code is
  // computed from the setup key the page shows, on the suite clock the
  // servers run on.
  // The step-up's first begin is never answered: the page clock is moved
  // past the client's deadline, and the step-up then passes on the next try.
  // The enrolment's confirm is held until the button that started it has
  // been read.
  const stepUpBegin = `${ORIGINS.osnApi}/step-up/passkey/begin`;
  const stepUpCancel = page.getByRole("button", { name: "Cancel", exact: true });
  const emailFactor = page.getByRole("button", { name: "Email me a link" });
  // The emailed link, as far as its wait: one step-up email begin and no
  // confirm, so the run's confirm budget is untouched (flows.test.ts). Back to
  // the factors, focus lands on the factor just left.
  await flow.step("add an authenticator app: the emailed link's wait, and back", async () => {
    await page.getByRole("link", { name: "Settings" }).first().click();
    await settingsTab("Security").click();
    await page.getByRole("button", { name: "Add an authenticator app" }).click();
    // Pressed by its words, which `flows.test.ts` counts against the limit.
    await page.getByRole("button", { name: "Email me a link" }).click();
    await expect(page.getByRole("button", { name: /^Resend in \d+s$/ })).toBeDisabled();
    await page.getByRole("button", { name: "Use another method" }).click();
    await expect(emailFactor).toBeFocused();
  });
  flow.check(
    "the emailed link was asked for once",
    1,
    flow.count("POST osn-api /step-up/email/begin 200"),
  );
  const stepUpLine = page.getByRole("alert").filter({ hasText: "couldn't connect" });
  // Kept, never answered, so it never reaches osn-api; the preflight and any
  // other method go on.
  let stalledBegin: Route | undefined;
  const stallBegin = async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    stalledBegin = route;
  };
  const pageNow = () => page.evaluate(() => Date.now());
  await page.route(stepUpBegin, stallBegin);
  try {
    // The page's time just before the begin leaves: its deadline falls no
    // earlier than this plus `STEP_UP_DEADLINE_MS`.
    let sentBy = 0;
    await flow.step("add an authenticator app: the step-up waits on begin", async () => {
      sentBy = await pageNow();
      await page.getByRole("button", { name: "Use passkey" }).click();
      await expect(page.getByRole("button", { name: "Waiting for your passkey…" })).toBeVisible();
    });
    await busyButtonHeld(
      flow,
      page.getByRole("button", { name: "Waiting for your passkey…" }),
      "Waiting for your passkey…",
      "step-up passkey busy",
    );
    flow.check("step-up passkey busy: Cancel waits", true, await stepUpCancel.isDisabled());
    await flow.step("add an authenticator app: a second before the deadline", async () => {
      await page.clock.fastForward(
        Math.max(0, sentBy + STEP_UP_DEADLINE_MS - 1_000 - (await pageNow())),
      );
    });
    flow.check(
      "step-up passkey busy: Cancel still waits a second before the deadline",
      true,
      await stepUpCancel.isDisabled(),
    );
    // Only the client's abort can fail the begin inside this step: the route
    // lets it go only in `finally`, below. Chromium names a request the page
    // aborted `net::ERR_ABORTED`; the route's own `abort()` would read
    // `net::ERR_FAILED`.
    let beginFailure = "";
    await flow.step("add an authenticator app: the begin runs out its deadline", async () => {
      const failed = page.waitForEvent("requestfailed", {
        predicate: (request) => request.url() === stepUpBegin && request.method() === "POST",
      });
      await page.clock.fastForward(2_000);
      beginFailure = (await failed).failure()?.errorText ?? "";
      await expect(stepUpLine).toHaveText(`Error: ${CONNECTION}`);
      await expect(stepUpCancel).toBeEnabled();
    });
    flow.check(
      "step-up past its deadline: the page aborted the begin",
      "net::ERR_ABORTED",
      beginFailure,
    );
    flow.check(
      "step-up past its deadline: the line says it could not connect",
      `Error: ${CONNECTION}`,
      (await stepUpLine.textContent()) ?? "",
    );
    flow.check(
      "step-up past its deadline: Cancel works again",
      false,
      await stepUpCancel.isDisabled(),
    );
  } finally {
    // The page has aborted it by now unless a step above failed first, so
    // Playwright may count it as gone.
    await stalledBegin?.abort().catch(() => undefined);
    await page.unroute(stepUpBegin, stallBegin);
  }
  await flow.step("add an authenticator app: the step-up again", async () => {
    await page.getByRole("button", { name: "Use passkey" }).click();
  });
  let secret = "";
  await flow.step("add an authenticator app: the setup key", async () => {
    // The figure its caption names holds the key, in fours; `totpCode` takes
    // the spaces out.
    secret =
      (await page
        .getByRole("figure", { name: "Or enter this setup key by hand" })
        .locator("code")
        .textContent()) ?? "";
  });
  flow.check(
    "totp: the setup key reads in groups of four",
    true,
    /^(?:[A-Z2-7]{4} ){7}[A-Z2-7]{4}$/.test(secret),
  );
  await totpSetupSurfaces(flow, page);
  await otpDigitSurfaces(
    flow,
    page,
    page.getByRole("textbox", { name: "Code from the app Digit 1" }),
  );
  const totpConfirm = `${ORIGINS.osnApi}/totp/enroll/complete`;
  const confirmHeld = holdMethod("POST");
  await page.route(totpConfirm, confirmHeld.handler);
  try {
    await flow.step("add an authenticator app: Confirm waits on the check", async () => {
      // Named after the label above the boxes, so Playwright's `getByLabel`
      // does not find it by its own "Digit 1".
      await page
        .getByRole("textbox", { name: "Code from the app Digit 1" })
        .pressSequentially(totpCode(secret));
      await page.getByRole("button", { name: "Confirm" }).click();
      await expect(page.getByRole("button", { name: "Checking…" })).toBeVisible();
    });
    await busyButtonHeld(
      flow,
      page.getByRole("button", { name: "Checking…" }),
      "Checking…",
      "totp confirm busy",
    );
    flow.check("totp confirm busy: Cancel waits", true, await stepUpCancel.isDisabled());
  } finally {
    confirmHeld.release();
    await page.unroute(totpConfirm, confirmHeld.handler);
  }
  // Left unnamed, so the row and its removal call it "Authenticator app".
  const removeApp = page.getByRole("button", { name: "Remove Authenticator app", exact: true });
  await flow.step("add an authenticator app", async () => {
    await expect(removeApp).toBeVisible();
  });
  flow.check(
    "the authenticator app was enrolled",
    true,
    flow.saw("POST osn-api /totp/enroll/complete 200"),
  );
  // The row's two lines, from the server's real status: a day in the suite's
  // locale, never a time, and the passkey rows' words. Booleans only, so the
  // record holds no date.
  const appRow = removeApp.locator("xpath=../..");
  const appAdded = (await appRow.getByText(/^Added /).textContent()) ?? "";
  const appUsed = (await appRow.getByText(/^(Last used |Never used)/).textContent()) ?? "";
  flow.check(
    "totp: the row says the day it was added",
    true,
    /^Added \d{1,2} [A-Z][a-z]{2,3} \d{4}$/.test(appAdded),
  );
  flow.check(
    "totp: the row says when it was last used, in days",
    true,
    /^(Last used [a-z0-9 ]+|Never used)$/.test(appUsed),
  );

  // The step-up sheet asks first, with no browser dialog: titled with the
  // app, described by what removing it costs.
  const removal = page.getByRole("dialog", { name: "Remove Authenticator app?", exact: true });
  let removalDescription = "";
  await flow.step("remove the authenticator app: the sheet asks first", async () => {
    await removeApp.click();
    await expect(removal).toBeVisible();
    removalDescription = await removal.evaluate((el) =>
      (el.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" "),
    );
  });
  flow.check(
    "the removal sheet is described by its warning",
    true,
    removalDescription.includes("You'll lose it as a way back into your account."),
  );
  await removalSheetSurfaces(flow, page, removal);
  // The tab's four reads, each a GET, all read on every visit. A write on the
  // tab that runs a step-up reads the first three again; the sessions only
  // after a passkey's write, which signs every other device out.
  const securityReads = ["/passkeys", "/totp/status", "/recovery/status", "/sessions"].map(
    (path) => `${ORIGINS.osnApi}${path}`,
  );
  const factorReads = securityReads.slice(0, 3);
  const answered = (url: string) =>
    page.waitForResponse(
      (response) => response.url() === url && response.request().method() === "GET",
    );
  // The app authorises its own removal. The sheet offers it once its own read
  // of `/totp/status` has landed, and its code is the next step's, since the
  // enrolment spent this one.
  await flow.step("remove the authenticator app: step up with its code", async () => {
    await removal.getByRole("button", { name: "Use your authenticator app" }).click();
    // The code's first box takes focus as it mounts; typing before that loses
    // the first digits to the move.
    const firstDigit = removal.getByRole("textbox", {
      name: "Code from your authenticator app Digit 1",
    });
    await expect(firstDigit).toBeFocused();
    await firstDigit.pressSequentially(totpCode(secret, 1));
  });
  await flow.step("remove the authenticator app", async () => {
    // The write reads the three factors again; each is waited for here, so no
    // later step's hold or count meets one of them. Armed after the sheet's
    // own status read, which the factor above waited for.
    const reread = Promise.all(factorReads.map(answered));
    await removal.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByRole("button", { name: "Add an authenticator app" })).toBeVisible();
    await reread;
    // Leave the Security tab, so the next step's visit mounts its views again.
    await settingsTab("Profile").click();
  });
  flow.check("the authenticator app was removed", true, flow.saw("DELETE osn-api /totp 200"));
  flow.check(
    "the enrolment's step-up passed with the passkey",
    1,
    flow.count("POST osn-api /step-up/passkey/complete 200"),
  );
  flow.check(
    "the removal's step-up passed with the authenticator app",
    1,
    flow.count("POST osn-api /step-up/totp/complete 200"),
  );

  // Musubi's page cache holds the tab (`musubi/social/src/lib/security-data.ts`).
  // Shown again with its four reads held, it draws what it had at once, with
  // no placeholder, and the removed authenticator nowhere; the reads still go
  // out behind it. The return is shot as
  // `screenshots/musubi-page-cache/security-return.png`.
  const recoveryLine = "any recovery codes yet";
  const returnHolds = securityReads.map(() => holdMethod("GET"));
  for (const [i, url] of securityReads.entries()) await page.route(url, returnHolds[i]!.handler);
  let drawnWhileHeld = false;
  let busyWhileHeld = -1;
  let returnDrawn: Drawn | undefined;
  try {
    await flow.step("Security again: drawn at once while its reads are held", async () => {
      const watch = await watchDraws(page, {
        words: [passkeyName, "Add an authenticator app", recoveryLine, "This device"],
        heading: "Passkeys",
      });
      const sent = Promise.all(
        securityReads.map((url) =>
          page.waitForRequest((request) => request.url() === url && request.method() === "GET"),
        ),
      );
      await settingsTab("Security").click();
      await sent;
      await expect(page.getByRole("button", { name: `Rename ${passkeyName}` })).toBeVisible();
      drawnWhileHeld = true;
      busyWhileHeld = await page.locator('main [aria-busy="true"]').count();
      const shots = join(SCREENSHOT_DIR, "musubi-page-cache");
      mkdirSync(shots, { recursive: true });
      // The tab whole, the recovery panel below the fold included.
      await page.locator("main").screenshot({ path: join(shots, "security-return.png") });
      returnDrawn = await watch.stop();
    });
  } finally {
    for (const [i, url] of securityReads.entries()) {
      returnHolds[i]!.release();
      await page.unroute(url, returnHolds[i]!.handler);
    }
  }
  flow.check("security return: drawn while its reads are held", true, drawnWhileHeld);
  flow.check(
    "security return: the first frame holds the passkey, the authenticator's Add, the recovery line and this device",
    [passkeyName, "Add an authenticator app", recoveryLine, "This device"].toSorted().join(" | "),
    [...(returnDrawn?.firstFrame?.words ?? [])].toSorted().join(" | "),
  );
  flow.check(
    "security return: the first frame holds no placeholder",
    false,
    returnDrawn?.firstFrame?.placeholder ?? true,
  );
  flow.check("security return: no placeholder drawn", false, returnDrawn?.placeholder ?? true);
  flow.check("security return: nothing marked busy while its reads are held", 0, busyWhileHeld);
  await flow.step("Security again: its reads land", async () => {
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
  });

  // A rename writes the new name into the list at once; its read again is
  // held. Leaving the tab and coming back while it is out draws the new name,
  // and the old one never.
  const newName = "Ada's laptop";
  const renameReread = holdMethod("GET");
  const passkeysUrl = securityReads[0]!;
  let renamedDrawn: Drawn | undefined;
  await page.route(passkeysUrl, renameReread.handler);
  try {
    await flow.step("rename the passkey, its read again held", async () => {
      await page.getByRole("button", { name: `Rename ${passkeyName}` }).click();
      await page.getByRole("textbox", { name: "Passkey name" }).fill(newName);
      const reread = page.waitForRequest(
        (request) => request.url() === passkeysUrl && request.method() === "GET",
      );
      // The other three reads the rename starts answer at once: the factors, and
      // the sessions a passkey's write reads again.
      const others = Promise.all(securityReads.slice(1).map(answered));
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Use passkey" }).click();
      await reread;
      await others;
      await expect(page.getByText(newName, { exact: true })).toBeVisible();
    });
    await flow.step("leave and come back while the read is out: the new name", async () => {
      const watch = await watchDraws(page, { words: [passkeyName, newName], within: passkeyRow });
      // The show joins the passkeys' read still out, and reads the other three.
      const others = Promise.all(securityReads.slice(1).map(answered));
      await settingsTab("Profile").click();
      await settingsTab("Security").click();
      await expect(page.getByText(newName, { exact: true })).toBeVisible();
      renamedDrawn = await watch.stop();
      await others;
    });
  } finally {
    renameReread.release();
    await page.unroute(passkeysUrl, renameReread.handler);
  }
  flow.check("the rename was sent", true, flow.saw("PATCH osn-api /passkeys/:id 200"));
  flow.check(
    "after the rename, coming back draws only the new name",
    newName,
    (renamedDrawn?.words ?? []).join(" | "),
  );
  await flow.step("the rename's read lands", async () => {
    await expect(page.getByRole("button", { name: `Rename ${newName}` })).toBeVisible();
    await expect(page.locator(passkeyRow).getByText(passkeyName, { exact: true })).toHaveCount(0);
  });
  flow.check(
    "no stored value holds the passkey's name",
    false,
    (await storedValues()).some((v) => v.includes(newName)),
  );
  // The rename's step-up and its four reads are done before the next step counts.
  await settingsTab("Profile").click();

  // Settings → Profile changes the profile's display name where it is shown:
  // one PATCH, no list read again, and the new name at once in the card's
  // head, the rail's account trigger and its menu row. The card and the open
  // menu are shot into `screenshots/musubi-profile-name/`.
  const newDisplayName = "Ada Lovelace E2E";
  const listsBeforeRename = flow.count("GET osn-api /profiles/list 200");
  await flow.step("Settings → Profile: change the display name", async () => {
    await page.getByRole("button", { name: "Edit name", exact: true }).click();
    const field = page.getByRole("textbox", { name: "Display name" });
    await expect(field).toHaveValue(ada.name);
    await field.fill(newDisplayName);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(toast("Display name updated")).toBeVisible();
    await expect(field).toHaveCount(0);
    await expect(
      page.locator("main").getByText(newDisplayName, { exact: true }).first(),
    ).toBeVisible();
    await expect(accountMenu).toContainText(newDisplayName);
    const shots = join(SCREENSHOT_DIR, "musubi-profile-name");
    mkdirSync(shots, { recursive: true });
    await page.locator("main").screenshot({ path: join(shots, "settings-renamed.png") });
    await accountMenu.click();
    await expect(rowOf(ada.handle)).toContainText(newDisplayName);
    await page.screenshot({ path: join(shots, "account-menu-renamed.png") });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  });
  flow.check(
    "display name: the change was sent",
    true,
    flow.saw("PATCH osn-api /profiles/:id 200"),
  );
  flow.check(
    "display name: no profile list read for it",
    listsBeforeRename,
    flow.count("GET osn-api /profiles/list 200"),
  );

  // The page's clock has run about 16 s ahead of the servers' since the
  // step-up's deadline above; from here it runs far ahead. osn-api still takes
  // the old access token, so only the client can know it is stale. Each step
  // moves the page past its token's expiry and opens the Security tab, whose
  // four views each make an authenticated GET. The checks are counts and
  // sets, never request order across the four, which varies by run.
  const SECURITY_GETS = ["/passkeys", "/totp/status", "/recovery/status", "/sessions"];
  const securityGets = (suffix = "") =>
    SECURITY_GETS.map((path) => flow.count(`GET osn-api ${path}${suffix}`));
  const sum = (counts: number[]) => counts.reduce((a, b) => a + b, 0);
  // The token lives only in the page's memory, so its expiry cannot be read;
  // any token the page holds was issued at or before the page's now.
  const pastExpiry = () => page.clock.fastForward(ACCESS_TOKEN_TTL_MS + 60_000);
  const grantsBefore = flow.count("POST osn-api /token 200");
  const okBefore = securityGets(" 200");
  const refusedGetsBefore = sum(securityGets(" 401"));
  // Whether the grant answered before any of the four GETs left the page.
  const seen: string[] = [];
  const onRequest = (request: Request) => {
    const url = new URL(request.url());
    if (url.origin === ORIGINS.osnApi && SECURITY_GETS.includes(url.pathname)) seen.push("get");
  };
  const onResponse = (response: Response) => {
    const url = new URL(response.url());
    if (url.origin === ORIGINS.osnApi && url.pathname === "/token") seen.push("grant");
  };
  await flow.step("the session outlives its access token", async () => {
    page.on("request", onRequest);
    page.on("response", onResponse);
    await pastExpiry();
    // The tab is drawn from memory at once; its reads go out behind it.
    const reads = Promise.all(securityReads.map(answered));
    await page.getByRole("link", { name: "Settings" }).first().click();
    await settingsTab("Security").click();
    await expect(page.getByRole("button", { name: "Rename" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recovery codes" })).toBeVisible();
    await reads;
    page.off("request", onRequest);
    page.off("response", onResponse);
  });
  flow.check(
    "one grant renews the stale token",
    1,
    flow.count("POST osn-api /token 200") - grantsBefore,
  );
  flow.check(
    "each Security GET answered 200",
    true,
    securityGets(" 200").every((n, i) => n > okBefore[i]!),
  );
  flow.check("no Security GET refused", 0, sum(securityGets(" 401")) - refusedGetsBefore);
  flow.check("the grant answered before any GET left", "grant", seen[0] ?? "");

  // New recovery codes are the only copy, so the browser's Back asks before it
  // leaves them unsaved. Only the real router runs a leave guard for Back and
  // Forward: `RecoveryCodesView` hands Settings its question, Cancel undoes the
  // move, and Leave runs it again once the sheet has gone. The account has no
  // codes yet, so Generate goes straight to the step-up. Back from the tab
  // returns to Profile, the entry the Settings link pushed before the tab
  // replaced it.
  const code = page.getByRole("listitem").filter({ hasText: /^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/ });
  const where = () => {
    const url = new URL(page.url());
    return `${url.pathname}${url.hash}`;
  };
  const leaveQuestion = page.getByRole("dialog", { name: "Leave without saving your codes?" });
  await flow.step("new recovery codes: Back asks before leaving them unsaved", async () => {
    await page.getByRole("button", { name: "Generate recovery codes" }).click();
    await page
      .getByRole("dialog", { name: "Confirm it's you" })
      .getByRole("button", { name: "Use passkey" })
      .click();
    await expect(code).toHaveCount(10);
    await page.goBack();
    await expect(leaveQuestion).toBeVisible();
    await leaveQuestion.getByRole("button", { name: "Cancel" }).click();
    await expect(leaveQuestion).toBeHidden();
    await expect(code).toHaveCount(10);
  });
  flow.check("Cancel keeps the page where the codes are", "/settings#security", where());
  await flow.step("new recovery codes: Leave runs the Back", async () => {
    await page.goBack();
    await expect(leaveQuestion).toBeVisible();
    await leaveQuestion.getByRole("button", { name: "Leave" }).click();
    await expect(leaveQuestion).toBeHidden();
    await expect(page.getByRole("heading", { name: "Recovery codes" })).toBeHidden();
    await expect(code).toHaveCount(0);
  });
  flow.check("Leave runs the Back", "/settings#profile", where());
  await flow.step("new recovery codes: Forward returns, asking nothing", async () => {
    await page.goForward();
    await expect(page.getByText(/^10 of 10 codes unused/)).toBeVisible();
    await expect(leaveQuestion).toBeHidden();
    await expect(code).toHaveCount(0);
  });
  flow.check("Forward returns to Security", "/settings#security", where());

  await flow.step("list the connected apps", async () => {
    await settingsTab("Connected apps").click();
    await expect(
      page.getByText("You haven't connected any apps to your Musubi account yet."),
    ).toBeVisible();
  });
  flow.check(
    "connected apps listed through authFetch",
    true,
    flow.saw("GET osn-api /oidc/connections 200"),
  );
  // What the page stores while signed in, kept for the no-cookie reload below.
  const signedInAccount = await storedAccount();
  flow.check(
    "renewed, no stored value holds a token",
    false,
    (await storedValues()).some((v) => JWT.test(v)),
  );
  flow.check("still the stored account's three fields", true, STORED_ACCOUNT.test(signedInAccount));

  // Pulse is first-party, so a signed-in `/authorize` records its consent and
  // answers with a code, no screen shown. It is asked from the browser's cookie
  // jar rather than the page, so no page load lists profiles again (the budget
  // at the end), and the code is never redeemed. Connected apps then lists
  // Pulse, and the revoke's DELETE is held until Revoke has been read busy at
  // the phone width.
  await flow.step("authorise Pulse through the API", async () => {
    const request = new URLSearchParams({
      client_id: PULSE_OIDC.clientId,
      redirect_uri: PULSE_OIDC.redirectUri,
      response_type: "code",
      scope: "openid profile",
      state: "e2e-revoke",
      nonce: "e2e-revoke",
      // RFC 7636's example challenge, as the third-party request below.
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    });
    const url = `${ORIGINS.osnApi}/authorize?${request}`;
    const response = await context.request.get(url, { maxRedirects: 0 });
    flow.recordRequest("GET", url, response.status());
    const location = response.headers()["location"] ?? "";
    expect(location.startsWith(`${PULSE_OIDC.redirectUri}?`), location).toBe(true);
    expect(new URL(location).searchParams.has("code"), location).toBe(true);
  });
  // The page's own access token, read off the list's request, approves a phone's
  // sign-in below: the token lives only in the page's memory, and a grant of
  // its own would renew the session once more.
  let pageBearer = "";
  await flow.step("Connected apps lists Pulse", async () => {
    const listed = page.waitForRequest(
      (request) =>
        request.url() === `${ORIGINS.osnApi}/oidc/connections` && request.method() === "GET",
    );
    await settingsTab("Profile").click();
    await settingsTab("Connected apps").click();
    pageBearer = (await (await listed).headerValue("authorization")) ?? "";
    await expect(page.getByText("Pulse", { exact: true })).toBeVisible();
  });
  const pulseConnection = `${ORIGINS.osnApi}/oidc/connections/${PULSE_OIDC.clientId}`;
  const appsList = `${ORIGINS.osnApi}/oidc/connections`;
  const revokeHeld = holdMethod("DELETE");
  const rereadHeld = holdMethod("GET");
  await page.route(pulseConnection, revokeHeld.handler);
  await page.route(appsList, rereadHeld.handler);
  try {
    await onPhone(page, async () => {
      await phoneTall(flow, page.getByRole("button", { name: "Revoke" }), "revoke");
      await flow.step("revoke Pulse: Revoke waits on the DELETE", async () => {
        await page.getByRole("button", { name: "Revoke" }).click();
        await expect(page.getByRole("button", { name: "Revoking…" })).toBeVisible();
      });
      const revoking = page.getByRole("button", { name: "Revoking…" });
      await busyButtonHeld(flow, revoking, "Revoking…", "revoke busy");
      await phoneTall(flow, revoking, "revoke busy");
      // The DELETE lands and the list is read again: the row stays, its
      // Revoke still busy, and no placeholder takes its place.
      await flow.step("revoke Pulse: the row stays while the list is read again", async () => {
        const reread = page.waitForRequest(
          (request) => request.url() === appsList && request.method() === "GET",
        );
        revokeHeld.release();
        await reread;
        await expect(revoking).toBeVisible();
      });
      flow.check(
        "revoke Pulse: no placeholder while the list is read again",
        0,
        await page
          .getByText(/^Apps you have signed in to/)
          .locator("..")
          .locator('div[aria-hidden="true"]')
          .count(),
      );
    });
  } finally {
    revokeHeld.release();
    rereadHeld.release();
    await page.unroute(pulseConnection, revokeHeld.handler);
    await page.unroute(appsList, rereadHeld.handler);
  }
  await flow.step("revoke Pulse", async () => {
    await expect(
      page.getByText("You haven't connected any apps to your Musubi account yet."),
    ).toBeVisible();
  });
  flow.check(
    "one revoke sent for Pulse",
    1,
    flow.count(`DELETE osn-api /oidc/connections/${PULSE_OIDC.clientId} `),
  );

  // A phone signs in with no passkey of its own: it asks osn-api for a
  // cross-device sign-in, this browser approves it from its live session, and
  // the phone's next poll gets a session of its own. No app starts this
  // sign-in, so the flow drives it through the API, from a context that
  // loads no page and so lists no profiles. The phone's session is the third
  // the sessions list shows below, which signs it out from its own row, and
  // its sign-in is an event the security banner names. osn-api's origin guard
  // refuses a POST that names no `Origin`, so each call names Musubi's.
  const crossDevicePhone = await browser.newContext({ userAgent: devices["Pixel 7"].userAgent });
  const crossDevice = `${ORIGINS.osnApi}/login/cross-device`;
  const fromMusubi = { origin: ORIGINS.musubi };
  type Poll = { status: string; uaLabel?: string | null; profile?: { handle: string } };
  const phonePoll = async (requestId: string, cdlSecret: string): Promise<Poll> => {
    const url = `${crossDevice}/${requestId}/status`;
    const response = await crossDevicePhone.request.post(url, {
      headers: fromMusubi,
      data: { secret: cdlSecret },
    });
    flow.recordRequest("POST", url, response.status());
    expect(response.status(), "cross-device poll").toBe(200);
    return (await response.json()) as Poll;
  };
  /**
   * The phone renews its session with the cookie it holds: the status osn-api
   * answers, and the error it names when it refuses.
   */
  const phoneGrant = async (): Promise<string> => {
    const url = `${ORIGINS.osnApi}/token`;
    const response = await crossDevicePhone.request.post(url, {
      headers: fromMusubi,
      form: { grant_type: "refresh_token" },
    });
    flow.recordRequest("POST", url, response.status());
    const { error } = (await response.json()) as { error?: string };
    return error === undefined ? `${response.status()}` : `${response.status()} ${error}`;
  };
  const asked = await flow.step("cross-device: the phone asks to sign in", async () => {
    const url = `${crossDevice}/begin`;
    const response = await crossDevicePhone.request.post(url, { headers: fromMusubi });
    flow.recordRequest("POST", url, response.status());
    expect(response.status(), "cross-device begin").toBe(200);
    const begun = (await response.json()) as { requestId: string; cdlSecret: string };
    return {
      requestId: begun.requestId,
      secret: begun.cdlSecret,
      waiting: await phonePoll(begun.requestId, begun.cdlSecret),
    };
  });
  flow.check(
    "cross-device: the phone's poll waits, naming the phone",
    `pending ${PHONE}`,
    `${asked.waiting.status} ${asked.waiting.uaLabel}`,
  );
  const approval = await flow.step("cross-device: this browser approves the phone", async () => {
    const url = `${crossDevice}/${asked.requestId}/approve`;
    const response = await context.request.post(url, {
      headers: { ...fromMusubi, authorization: pageBearer },
      data: { secret: asked.secret },
    });
    flow.recordRequest("POST", url, response.status());
    return response.status();
  });
  flow.check("cross-device: osn-api takes the approval from this browser", 200, approval);
  const signedIn = await flow.step("cross-device: the phone's next poll signs it in", () =>
    phonePoll(asked.requestId, asked.secret),
  );
  flow.check(
    "cross-device: the phone signs in as the account's first profile",
    `approved @${ada.handle}`,
    `${signedIn.status} @${signedIn.profile?.handle}`,
  );
  flow.check(
    "cross-device: the poll set the phone's session cookie",
    true,
    (await cookieNamed(crossDevicePhone, ORIGINS.osnApi, "osn_session")) !== undefined,
  );
  const pollAgain = await flow.step("cross-device: a second poll gets no session", () =>
    phonePoll(asked.requestId, asked.secret),
  );
  flow.check("cross-device: the session is handed out once", "expired", pollAgain.status);
  const phoneRenews = await flow.step("cross-device: the phone renews with its cookie", phoneGrant);
  flow.check("cross-device: the phone's session renews", "200", phoneRenews);

  const refusedGrantsBefore = flow.count("POST osn-api /token 400");
  const sentBefore = sum(securityGets());
  const signedOutNotice = page.getByRole("alert").filter({ hasText: "You've been signed out." });
  await flow.step("a refused refresh signs the page out", async () => {
    // The issuer no longer holds a session for this browser; the page still
    // holds the account and its stale token.
    await context.clearCookies({ name: "osn_session" });
    await pastExpiry();
    await settingsTab("Profile").click();
    await settingsTab("Security").click();
    await expect(page.getByText("Sign in to manage your settings.")).toBeVisible();
    await expect(shellSignIn()).toBeVisible();
    await expect(signedOutNotice).toBeVisible();
  });
  flow.check(
    "the page says it was signed out, once",
    1,
    await page.getByText("You've been signed out.", { exact: true }).count(),
  );
  flow.check("the signed-out notice is announced", 1, await signedOutNotice.count());
  await musubiNotice(flow, page, "signed-out", signedOutNotice, "--ui-ink-secondary");
  flow.check(
    "the refused grant was sent once",
    1,
    flow.count("POST osn-api /token 400") - refusedGrantsBefore,
  );
  flow.check("no Security GET sent after the refusal", 0, sum(securityGets()) - sentBefore);
  flow.check("the stored account is gone", "", await storedAccount());
  await signedOutSurfaces(flow, page, "Sign in to manage your settings.");

  // A phone mounts the top bar in place of the rail; both open their dialogs
  // from one store, which the notice opens too.
  const signInHeading = page.getByRole("heading", { name: "Sign in to Musubi" });
  const registerHeading = page.getByRole("heading", { name: "Create your Musubi account" });
  let phoneSignIn = false;
  let noticeSignInHeight = "";
  let phoneRegister = "";
  await flow.step("on a phone, the notice and the top bar open their dialogs", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      noticeSignInHeight = await signedOutNotice
        .getByRole("button", { name: "Sign in" })
        .evaluate((el) => getComputedStyle(el).height);
      await signedOutNotice.getByRole("button", { name: "Sign in" }).click();
      await expect(signInHeading).toBeVisible();
      phoneSignIn = true;
      await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      await page.getByRole("button", { name: "Create account" }).filter({ visible: true }).click();
      await expect(registerHeading).toBeVisible();
      phoneRegister = `${await registerHeading.count()} register, ${await signInHeading.count()} sign-in`;
      await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    } finally {
      if (viewport) await page.setViewportSize(viewport);
    }
  });
  flow.check("on a phone, the notice's Sign in is 40px tall", "40px", noticeSignInHeight);
  flow.check("on a phone, the notice's Sign in opens sign-in", true, phoneSignIn);
  flow.check(
    "on a phone, the top bar's Create account opens only the register dialog",
    "1 register, 0 sign-in",
    phoneRegister,
  );

  // The session list osn-api answers once signed in again, read for its
  // dates in the sessions step below.
  type Listed = {
    isCurrent: boolean;
    uaLabel: string | null;
    signedInAt?: number;
    lastUsedAt: number | null;
  };
  let listed: Promise<{ sessions: Listed[] }> | undefined;
  const onSessionList = (response: Response) => {
    if (response.url() === securityReads[3] && response.request().method() === "GET") {
      listed = response.json() as Promise<{ sessions: Listed[] }>;
    }
  };
  page.on("response", onSessionList);

  // The Security tab is still the one open. Signed in again, it is a first
  // load: the cache went with the session that ended, so with its reads held
  // (the shell's recovery prompt's read with them) it draws its placeholders
  // and none of the rows it had.
  const signInHolds = securityReads.map(() => holdMethod("GET"));
  for (const [i, url] of securityReads.entries()) await page.route(url, signInHolds[i]!.handler);
  let rowsAfterSignIn = -1;
  let placeholdersAfterSignIn = 0;
  try {
    await flow.step("signing in from the notice clears it", async () => {
      await signedOutNotice.getByRole("button", { name: "Sign in" }).click();
      await expect(signInHeading).toBeVisible();
      await identifierField.fill(`@${ada.handle}`);
      const sent = page.waitForRequest(
        (request) => request.url() === securityReads[0] && request.method() === "GET",
      );
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByRole("button", { name: `@${ada.handle}` })).toBeVisible();
      await sent;
      await expect(page.getByRole("heading", { name: "Passkeys", exact: true })).toBeVisible();
      rowsAfterSignIn = await page.getByRole("button", { name: /^Rename / }).count();
      placeholdersAfterSignIn = await page.locator('main [aria-busy="true"]').count();
    });
  } finally {
    for (const [i, url] of securityReads.entries()) {
      signInHolds[i]!.release();
      await page.unroute(url, signInHolds[i]!.handler);
    }
  }
  flow.check(
    "signed in again, the page no longer says it was signed out",
    0,
    await page.getByText("You've been signed out.", { exact: true }).count(),
  );
  flow.check("signed in again, no passkey row drawn before its read", 0, rowsAfterSignIn);
  flow.check(
    "signed in again, the Security tab draws its placeholders",
    true,
    placeholdersAfterSignIn > 0,
  );
  await flow.step("signed in again, the passkey list lands", async () => {
    await expect(page.getByRole("button", { name: `Rename ${newName}` })).toBeVisible();
  });

  // Three sessions now: this sign-in's; the one the refused renewal left on
  // osn-api, since only the browser's cookie was cleared; and the phone's.
  // Settings → Security lists them after Recovery codes, this device first,
  // tagged and with no Sign out, each other row with a Sign out named by its
  // device. The other two follow in osn-api's order, most recently used
  // first, and their times can fall in one second, so each is found by its
  // name. The phone's own Sign out asks nothing and signs only the phone out.
  // "Sign out everywhere else" asks in the confirm sheet, never the browser's
  // own dialog, and the list osn-api answers after it holds this device alone.
  const sessionsHeading = page.getByRole("heading", { name: "Active sessions" });
  const sessionsPanel = sessionsHeading.locator("xpath=../..");
  const sessionRows = sessionsPanel.getByRole("listitem");
  // A filter reads its inner locator inside each row, so this one starts at
  // the page, not the panel.
  const phoneSignOut = page.getByRole("button", { name: `Sign out ${PHONE}`, exact: true });
  const phoneRow = sessionRows.filter({ has: phoneSignOut });
  const leftoverRow = sessionRows
    .filter({ hasNotText: "This device" })
    .filter({ hasNot: phoneSignOut });
  const browserDialogs: string[] = [];
  const onBrowserDialog = (dialog: { type: () => string; dismiss: () => Promise<void> }) => {
    browserDialogs.push(dialog.type());
    void dialog.dismiss();
  };
  page.on("dialog", onBrowserDialog);
  let sessionsAfterRecovery = false;
  let firstRow = "";
  let otherDevice = "";
  let keptSignIn = false;
  let rowDates = "";
  await flow.step("sessions: three, after Recovery codes, this device first", async () => {
    await expect(sessionRows).toHaveCount(3);
    page.off("response", onSessionList);
    // The leftover is the sign-in the refused renewal left, renewed since it
    // signed in: its sign-in time stays before those renewals.
    const other = (await listed)?.sessions.find((s) => !s.isCurrent && s.uaLabel !== PHONE);
    keptSignIn =
      typeof other?.signedInAt === "number" &&
      other.lastUsedAt !== null &&
      other.signedInAt < other.lastUsedAt;
    // Each row's dates, the time of day written as {time}: the clocks tick in
    // real time, so the minutes differ from run to run.
    const datesOf = async (row: Locator) =>
      (await row.getByText(/^(Signed in|Last used|Never used)/).allTextContents())
        .map((line) => line.replace(/\d{1,2}:\d{2}[\s\u202f]*[ap]\.?m\.?/gi, "{time}"))
        .join(" · ");
    rowDates = (await Promise.all([sessionRows.nth(0), leftoverRow, phoneRow].map(datesOf))).join(
      " | ",
    );
    sessionsAfterRecovery = await page
      .getByRole("heading", { name: "Recovery codes" })
      .evaluate(
        (recovery, sessions) =>
          (recovery.compareDocumentPosition(sessions!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        await sessionsHeading.elementHandle(),
      );
    firstRow = `${(await sessionRows.nth(0).textContent())?.includes("This device")} ${await sessionRows.nth(0).getByRole("button").count()}`;
    otherDevice = (
      (await leftoverRow.getByRole("button").getAttribute("aria-label")) ?? ""
    ).replace(/^Sign out /, "");
  });
  flow.check("sessions: the list follows Recovery codes", true, sessionsAfterRecovery);
  flow.check("sessions: this device first, tagged, with no Sign out", "true 0", firstRow);
  flow.check(
    "sessions: osn-api lists the other device's sign-in, kept across its renewal",
    true,
    keptSignIn,
  );
  flow.check(
    "sessions: each row says when it signed in and was last used, in days with the time",
    [1, 2, 3].map(() => "Signed in today at {time} · Last used today at {time}").join(" | "),
    rowDates,
  );
  await sessionsSurfaces(flow, page, sessionsPanel);

  // The phone's Sign out sends its handle at once. The write reads the list
  // again, which is waited for here, so it cannot land inside "Sign out
  // everywhere else" below.
  let listedAfterPhone = "";
  let headingFocused = false;
  await flow.step("sessions: the phone's Sign out signs it out, asking nothing", async () => {
    const signedOut = page.waitForResponse(
      (response) =>
        response.request().method() === "DELETE" &&
        new URL(response.url()).pathname.startsWith("/sessions/"),
    );
    const reread = answered(securityReads[3]!);
    await phoneRow.getByRole("button").click();
    await signedOut;
    const body = (await (await reread).json()) as { sessions?: Listed[] };
    listedAfterPhone = (body.sessions ?? [])
      .map((s) => (s.isCurrent ? "this device" : s.uaLabel === PHONE ? PHONE : "other"))
      .toSorted()
      .join(", ");
    await expect(sessionRows).toHaveCount(2);
    await expect(phoneRow).toHaveCount(0);
    headingFocused = await sessionsHeading.evaluate((el) => el === document.activeElement);
  });
  flow.check(
    "sessions: the phone's Sign out sent one DELETE",
    1,
    flow.count("DELETE osn-api /sessions/:id 200"),
  );
  flow.check(
    "sessions: osn-api lists this device and the other after the phone's Sign out",
    "other, this device",
    listedAfterPhone,
  );
  flow.check(
    "sessions: after the phone's Sign out, focus is on the list's heading",
    true,
    headingFocused,
  );
  flow.check(
    "sessions: osn-api holds no session of the phone",
    0,
    queryOne<{ n: number }>(
      DB_FILES.osn,
      "SELECT COUNT(*) AS n FROM sessions WHERE ua_label = ? AND account_id = (SELECT account_id FROM users WHERE handle = ?)",
      PHONE,
      ada.handle,
    )?.n ?? -1,
  );
  // The phone still sends a cookie, so the refusal is the session's end, not
  // a missing cookie.
  flow.check(
    "cross-device: the phone, signed out, still holds its cookie",
    true,
    (await cookieNamed(crossDevicePhone, ORIGINS.osnApi, "osn_session")) !== undefined,
  );
  const phoneAfter = await flow.step("cross-device: the phone's cookie renews nothing", phoneGrant);
  flow.check(
    "cross-device: the phone, signed out, renews no session",
    "400 invalid_grant",
    phoneAfter,
  );
  await crossDevicePhone.close();

  const confirmSheet = page.getByRole("dialog", { name: "Sign out every other device?" });
  await flow.step(
    "sessions: Sign out everywhere else asks in a sheet, and Cancel leaves it",
    async () => {
      await sessionsPanel.getByRole("button", { name: "Sign out everywhere else" }).click();
      await expect(confirmSheet).toBeVisible();
      await sessionsSheetSurfaces(flow, page, confirmSheet);
      await confirmSheet.getByRole("button", { name: "Cancel" }).click();
      await expect(confirmSheet).toBeHidden();
      // The sheet has no trigger: focus goes back to what opened it.
      await expect(
        sessionsPanel.getByRole("button", { name: "Sign out everywhere else" }),
      ).toBeFocused();
    },
  );
  flow.check(
    "sessions: Cancel signed nothing out",
    0,
    flow.count("POST osn-api /sessions/revoke-all-other 200"),
  );

  flow.check(
    "sessions: the other device's Sign out is named by it",
    true,
    otherDevice.length > 0 && otherDevice !== "Unknown device",
  );

  // What osn-api answers, in order: the sign-out, then the list read after it.
  // `bothAnswered` settles once both are filed.
  const sessionAnswers: string[] = [];
  const bothAnswered = Promise.withResolvers<void>();
  const onSessionAnswer = async (response: Response) => {
    const { pathname } = new URL(response.url());
    const method = response.request().method();
    if (pathname === "/sessions/revoke-all-other" && method === "POST") {
      sessionAnswers.push(`signed out others ${response.status()}`);
    } else if (pathname === "/sessions" && method === "GET") {
      const body = (await response.json()) as { sessions?: unknown[] };
      sessionAnswers.push(`listed ${body.sessions?.length ?? "none"}`);
    }
    if (sessionAnswers.length === 2) bothAnswered.resolve();
  };
  await flow.step("sessions: Sign out everywhere else, confirmed", async () => {
    await sessionsPanel.getByRole("button", { name: "Sign out everywhere else" }).click();
    page.on("response", onSessionAnswer);
    await confirmSheet.getByRole("button", { name: "Sign out everywhere else" }).click();
    await expect(confirmSheet).toBeHidden();
    await expect(sessionRows).toHaveCount(1);
    await expect(sessionRows.nth(0)).toContainText("This device");
    await bothAnswered.promise;
    page.off("response", onSessionAnswer);
  });
  page.off("dialog", onBrowserDialog);
  flow.check(
    "sessions: osn-api lists this device alone after Sign out everywhere else",
    "signed out others 200 | listed 1",
    sessionAnswers.join(" | "),
  );
  flow.check(
    "sessions: every other device signed out once",
    1,
    flow.count("POST osn-api /sessions/revoke-all-other 200"),
  );
  flow.check("sessions: no browser dialog asked anything", "", browserDialogs.join(", "));

  // The account's events so far are all unacknowledged: its first passkey,
  // the authenticator added and removed, the recovery codes and the phone's
  // sign-in. The banner gives each its own headline and links to Settings →
  // Security, which the router opens in this tab. No check reads the device
  // line under a headline: it names a browser, which differs between the
  // machines the suite runs on.
  const added = page.getByText("An authenticator app was added to your Musubi account", {
    exact: true,
  });
  const removedApp = page.getByText("The authenticator app on your Musubi account was removed", {
    exact: true,
  });
  // The phone's headline is also the subject of the mail osn-api sends.
  const newDeviceSubject = "A new device signed in to your Musubi account";
  const newDevice = page.getByText(newDeviceSubject, { exact: true });
  const headlines = page.getByTestId("security-event-headline");
  const securityLink = page.getByRole("link", { name: "your security settings" });
  let securityHref = "";
  await flow.step("the security banner names each event and links to Security", async () => {
    await settingsTab("Profile").click();
    await expect(added).toBeVisible();
    await expect(removedApp).toBeVisible();
    await expect(newDevice).toBeVisible();
    await securityBannerSurfaces(flow, page, securityLink);
    securityHref = (await securityLink.getAttribute("href")) ?? "";
    // The tab draws from the page cache at once and reads all four behind
    // it; each is waited for, so the next step's wait meets none of them.
    const tabReads = Promise.all(securityReads.map(answered));
    await securityLink.click();
    await expect(sessionsHeading).toBeVisible();
    await tabReads;
  });
  flow.check(
    "security banner: its link goes to Settings → Security",
    "/settings#security",
    securityHref,
  );
  flow.check(
    "security banner: the link opened Security in this tab",
    "/settings#security",
    where(),
  );
  flow.check("security banner: one headline for each event", 5, await headlines.count());

  // Acknowledge puts every event away behind a step-up, here the passkey. The
  // banner then reads the list again, and with none left the shell's
  // recovery-code prompt reads the account's codes; both are waited for, so
  // neither is in flight when the reload below clears the cookies.
  const unacknowledged = () =>
    queryOne<{ n: number }>(
      DB_FILES.osn,
      "SELECT COUNT(*) AS n FROM security_events WHERE acknowledged_at IS NULL AND account_id = (SELECT account_id FROM users WHERE handle = ?)",
      ada.handle,
    )?.n ?? -1;
  const eventsList = `${ORIGINS.osnApi}/account/security-events`;
  await flow.step("security banner: Acknowledge, behind a passkey step-up", async () => {
    const listedAgain = answered(eventsList);
    const codesRead = answered(securityReads[2]!);
    await page.getByRole("button", { name: "Acknowledge" }).click();
    await page
      .getByRole("dialog", { name: "Confirm it's you" })
      .getByRole("button", { name: "Use passkey" })
      .click();
    await listedAgain;
    await codesRead;
    await expect(headlines).toHaveCount(0);
  });
  flow.check(
    "security banner: every event acknowledged once",
    1,
    flow.count("POST osn-api /account/security-events/ack-all 200"),
  );
  flow.check("security banner: osn-api holds no event unacknowledged", 0, unacknowledged());
  flow.check(
    "security banner: the events acknowledged, by kind",
    "cross_device_login passkey_register recovery_code_generate totp_disabled totp_enrolled",
    queryOne<{ kinds: string }>(
      DB_FILES.osn,
      `SELECT group_concat(kind, ' ') AS kinds FROM (
         SELECT kind FROM security_events
         WHERE acknowledged_at IS NOT NULL
           AND account_id = (SELECT account_id FROM users WHERE handle = ?)
         ORDER BY kind
       )`,
      ada.handle,
    )?.kinds ?? "",
  );
  // osn-api also mails the account about the phone's sign-in.
  const newDeviceMail = (await mailFor(ada.email, (m) => m.subject === newDeviceSubject)).filter(
    (m) => m.subject === newDeviceSubject,
  );
  flow.check("cross-device: the account is mailed about the phone once", 1, newDeviceMail.length);

  const refusedBeforeReload = flow.count("POST osn-api /token 400");
  await flow.step(
    "without the cookie, a reload with the stored account is signed out",
    async () => {
      await context.clearCookies();
      // What the page stored while signed in: an account and no token.
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
        ACCOUNT_KEY,
        signedInAccount,
      ] as const);
      await page.reload();
      await expect(shellSignIn()).toBeVisible();
    },
  );
  flow.check(
    "signed out with no cookie",
    false,
    await page.getByRole("button", { name: `@${ada.handle}` }).isVisible(),
  );
  flow.check(
    "a cold load with no session says nothing about signing out",
    0,
    await page.getByText("You've been signed out.", { exact: true }).count(),
  );
  flow.check(
    "the reload's grant was refused once",
    1,
    flow.count("POST osn-api /token 400") - refusedBeforeReload,
  );
  flow.check("the refused reload forgot the stored account", "", await storedAccount());

  // Pulse is a first-party app, so osn-api sends a browser with no session to
  // Musubi's `/authorize` to sign in, then on to consent, and back to Pulse.
  const authorizePages: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && frame.url().startsWith(`${ORIGINS.musubi}/authorize`)) {
      authorizePages.push(frame.url());
    }
  });
  const contextReadsBefore = flow.count("GET osn-api /authorize/context 200");
  const turnstileBefore = flow.turnstileServed();
  await flow.step("open Musubi's /authorize from Pulse", async () => {
    await page.goto(ORIGINS.pulseWeb);
    await page.getByRole("button", { name: "Continue with musubi" }).click();
    await expect(page.getByLabel("Email or @handle")).toBeVisible();
  });
  // Signed in, the account has two profiles and Pulse knows neither since
  // its revoke, so the picker leads, with none chosen: Continue waits for a
  // pick. Its radios choose; only Continue leaves.
  const picker = page.getByRole("heading", { name: "Choose a profile", exact: true });
  const radios = page.getByRole("radio");
  const radioOf = (handle: string) => page.getByRole("radio", { name: new RegExp(`@${handle}$`) });
  const radiosChecked = async () =>
    (
      await radios.evaluateAll((all) =>
        all.map((radio) => String((radio as HTMLInputElement).checked)),
      )
    ).join(" ");
  const pickerContinue = page.getByRole("button", { name: "Continue", exact: true });
  const allow = page.getByRole("button", { name: "Allow" });
  const change = page.getByRole("button", { name: "Change", exact: true });
  // The row consent shows the profile in, beside its Change.
  const consentHandle = async () =>
    (await change.locator("xpath=..").getByText(/^@/).textContent()) ?? "";
  await flow.step("sign in to Pulse through Musubi's /authorize", async () => {
    await page.getByLabel("Email or @handle").fill(`@${ada.handle}`);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(picker).toBeVisible();
    await expect(radios).toHaveCount(2);
  });
  flow.check("authorize picker: names its tab", AUTHORIZE_TITLES.picker, await page.title());
  await authorizeShots(flow, page, "picker", picker);
  flow.check("authorize picker: a radio per profile", 2, await radios.count());
  flow.check("authorize picker: no profile chosen to start", "false false", await radiosChecked());
  flow.check(
    "authorize picker: Continue waits for a pick",
    true,
    await pickerContinue.isDisabled(),
  );
  await flow.step("authorize picker: ArrowDown chooses a profile", async () => {
    await radioOf(ada.handle).focus();
    await page.keyboard.press("ArrowDown");
    await expect(radioOf(second.handle)).toBeChecked();
    await expect(pickerContinue).toBeEnabled();
  });
  flow.check("authorize picker: ArrowDown leaves the picker on screen", 1, await picker.count());
  flow.check("authorize picker: ArrowDown moved the choice", "false true", await radiosChecked());
  await flow.step("authorize picker: ArrowUp back, then Continue to consent", async () => {
    await page.keyboard.press("ArrowUp");
    await expect(radioOf(ada.handle)).toBeChecked();
    await pickerContinue.click();
    await expect(allow).toBeVisible();
  });
  flow.check(
    "authorize consent: the profile Continue kept",
    `@${ada.handle}`,
    await consentHandle(),
  );
  flow.check("authorize consent: names its tab", AUTHORIZE_TITLES.consent, await page.title());
  await flow.step("authorize consent: Change opens the picker again", async () => {
    await change.click();
    await expect(picker).toBeVisible();
  });
  flow.check(
    "authorize picker from Change: the profile in force is checked",
    "true false",
    await radiosChecked(),
  );
  await flow.step("authorize picker from Change: choose the other profile's row", async () => {
    await page
      .locator("[data-profile-choice]")
      .filter({ hasText: `@${second.handle}` })
      .click();
    await expect(radioOf(second.handle)).toBeChecked();
    await pickerContinue.click();
    // The picker draws the client card too, mark and all; Allow is what says
    // the consent screen has replaced it, so nothing read below is swapped
    // out mid-read.
    await expect(allow).toBeVisible();
    await expect(page.getByText("Verified by Musubi")).toBeVisible();
  });
  flow.check(
    "authorize consent: the profile chosen from Change",
    `@${second.handle}`,
    await consentHandle(),
  );
  await authorizeVerifiedSurfaces(flow, page, second.name);
  const decision = page.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url() === `${ORIGINS.osnApi}/authorize/decision`,
  );
  // Allow is busy for its decision, and Cancel, which would decline, is
  // disabled meanwhile.
  const decisionUrl = `${ORIGINS.osnApi}/authorize/decision`;
  const decisionHeld = holdMethod("POST");
  const allowing = page.getByRole("button", { name: "Allowing…", exact: true });
  await page.route(decisionUrl, decisionHeld.handler);
  try {
    await flow.step("allow Pulse: Allow waits on the decision", async () => {
      await allow.click();
      await expect(allowing).toBeVisible();
    });
    await busyButtonHeld(flow, allowing, "Allowing…", "allow busy");
    flow.check(
      "allow busy: Cancel is disabled",
      true,
      await page.getByRole("button", { name: "Cancel", exact: true }).isDisabled(),
    );
    await flow.step("allow Pulse as the profile chosen", async () => {
      decisionHeld.release();
      await expect(page).toHaveURL(`${ORIGINS.pulseWeb}/welcome`);
    });
  } finally {
    decisionHeld.release();
    await page.unroute(decisionUrl, decisionHeld.handler);
  }
  const decidedId = ((await decision).postDataJSON() as { profileId?: string }).profileId ?? "";
  flow.check(
    "authorize: the decision names the profile chosen",
    second.handle,
    queryOne<{ handle: string }>(DB_FILES.osn, "SELECT handle FROM users WHERE id = ?", decidedId)
      ?.handle ?? "",
  );
  const turnstileAfter = flow.turnstileServed();
  flow.check("Musubi's /authorize page shown", true, authorizePages.length > 0);
  flow.check(
    "the consent screen read its context",
    true,
    flow.count("GET osn-api /authorize/context 200") > contextReadsBefore,
  );
  flow.check(
    "/authorize loaded Turnstile's script and frame",
    true,
    turnstileAfter.script > turnstileBefore.script && turnstileAfter.frame > turnstileBefore.frame,
  );

  // A third-party client always asks for consent. It asks with
  // `prompt=select_account`, so, signed in to OSN by the step above, the
  // browser goes from osn-api straight to Musubi's account screen, which
  // lists the account's two profiles; the first is picked, and Continue
  // brings the consent screen. The flow reads it and leaves without deciding,
  // so the client's redirect URI is never loaded.
  const signedInAs = page.getByRole("heading", { name: "Signed in as", exact: true });
  await flow.step("open a third-party client's account screen", async () => {
    const request = new URLSearchParams({
      client_id: THIRD_PARTY_OIDC.clientId,
      redirect_uri: THIRD_PARTY_OIDC.redirectUri,
      response_type: "code",
      scope: "openid profile",
      state: "e2e-third-party",
      prompt: "select_account",
      // RFC 7636's example challenge: any 43-character S256 value is accepted
      // here, and no code is ever redeemed against it.
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    });
    await page.goto(`${ORIGINS.osnApi}/authorize?${request}`);
    await expect(page).toHaveURL(new RegExp(`^${ORIGINS.musubi}/authorize\\?`));
    await expect(signedInAs).toBeVisible();
    await expect(radios).toHaveCount(2);
  });
  flow.check("authorize account: names its tab", AUTHORIZE_TITLES.account, await page.title());
  await authorizeShots(flow, page, "account", signedInAs);
  await flow.step("authorize account: pick a profile, then Continue to consent", async () => {
    await page
      .locator("[data-profile-choice]")
      .filter({ hasText: `@${ada.handle}` })
      .click();
    await expect(radioOf(ada.handle)).toBeChecked();
    await pickerContinue.click();
    await expect(allow).toBeVisible();
    await expect(page.getByText("Third-party app", { exact: true })).toBeVisible();
  });
  flow.check("third-party consent: names its tab", AUTHORIZE_TITLES.consent, await page.title());
  await authorizeThirdPartySurfaces(flow, page);

  flow.check(
    "no Content-Security-Policy message on a Musubi page",
    "",
    flow.cspMessages(ORIGINS.musubi).join("\n"),
  );
  // osn-api allows 10 profile lists a minute per client address
  // (`profileList`, osn/api/src/routes/auth/limiters.ts), in memory and shared
  // by the whole run. Two short of it leaves room for musubi-org-detail's one
  // and musubi-recovery's one; musubi-step-up-email lists none from the
  // suite's address.
  flow.check(
    "the flow lists profiles no more than eight times",
    true,
    flow.count("GET osn-api /profiles/list 200") <= 8,
  );
});
