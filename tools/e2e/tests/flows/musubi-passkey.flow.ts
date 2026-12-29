import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { devices, type Locator, type Request, type Response, type Route } from "@playwright/test";

import {
  CIRE_OIDC,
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
  authorizeSplashSurfaces,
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
const second = MUSUBI_SECOND_PROFILE;

const PHONE = "Chrome on Android";

const ACCOUNT_KEY = "@osn/client:account_session";

const STORED_ACCOUNT =
  /^\{"hasSession":true,"activeProfileId":"usr_[a-z0-9_]+","signInId":"[0-9a-f-]{36}","sessionEpoch":"[0-9a-f-]{36}"\}$/;

const JWT = /eyJ[\w-]+\.[\w-]+\./;

const ACCESS_TOKEN_TTL_MS = 300_000;

const STEP_UP_DEADLINE_MS = 15_000;

const MUSUBI_POLICY = `frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; script-src 'self' 'sha256-…' ${TURNSTILE_ORIGIN}; connect-src 'self' ${ORIGINS.osnApi}`;

const WAIT = "Too many attempts. Wait a while, then try again.";
const CONNECTION = "We couldn't connect. Check your connection and try again.";

test.use({ turnstile: true });

test("musubi-passkey", async ({ page, context, browser, flow }) => {
  const authenticator = await addVirtualAuthenticator(page);
  const shellSignIn = () => page.locator("aside, header").getByRole("button", { name: "Sign in" });
  const toast = (text: string) => page.locator("[data-toast-id]").getByText(text, { exact: true });
  await page.addInitScript(() => {
    PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
  });

  let servedPolicy = "";
  await flow.step("open Musubi", async () => {
    const response = await page.goto(ORIGINS.musubi);
    servedPolicy = (await response?.headerValue("content-security-policy")) ?? "";
    await expect(page.getByRole("button", { name: "Create account" }).first()).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeVisible();
  });
  flow.check("tab title", "Connections · Musubi", await page.title());
  flow.check(
    "Musubi is served the policy its build wrote",
    MUSUBI_POLICY,
    servedPolicy.replace(/'sha256-[A-Za-z0-9+/]+=*'/g, "'sha256-…'"),
  );

  const storedValues = () =>
    page.evaluate(() => [...Object.values(localStorage), ...Object.values(sessionStorage)]);
  const storedAccount = () => page.evaluate((key) => localStorage.getItem(key) ?? "", ACCOUNT_KEY);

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

  const registerDialog = page.getByRole("dialog");
  const registerCancel = registerDialog.getByRole("button", { name: "Cancel", exact: true });
  const registerBegin = `${ORIGINS.osnApi}/register/begin`;
  const sendHeld = holdMethod("POST");
  await page.route(registerBegin, sendHeld.handler);
  try {
    await flow.step("register: type the address", async () => {
      await page.getByLabel("Email").fill(ada.email);
    });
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
  const dialogLine = dialogAlert.locator("xpath=ancestor::div[@id][1]");

  const pairingCode = await flow.step("register: read the number on the waiting screen", () =>
    waitingScreenNumber(page),
  );
  flow.check("the waiting screen shows a two-digit number", true, /^\d{2}$/.test(pairingCode));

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

  const firstStatus = async () => {
    const url = `${ORIGINS.osnApi}/register/${link.requestId}/status`;
    const response = await page.request.post(url, {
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

  await flow.step("register: a reload returns to the same wait", async () => {
    const dialogs = /\/ShellDialogSet-[\w-]+\.js$/;
    const form = page.waitForRequest(/\/Register-[\w-]+\.js$/);
    await page.route(dialogs, async (route) => {
      await form;
      await route.continue();
    });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    await page.unroute(dialogs);
  });
  flow.check(
    "the reloaded waiting screen shows the same number",
    true,
    (await waitingScreenNumber(page)) === secondCode,
  );
  const secondLink = await linkFor(ada.email, 1);
  flow.check("the new link is a new request", true, secondLink.requestId !== link.requestId);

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
      await expect(identifierField).toHaveAccessibleDescription(
        `Account scheduled for deletion? Sign in with its email address. Error: ${WAIT} Lost your passkey?`,
      );
      rateLimitedLine = (await dialogLine.textContent()) ?? "";
      const lineId = (await dialogLine.getAttribute("id")) ?? "";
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
    await dialogLine.getByRole("button", { name: "Lost your passkey?" }).count(),
  );
  flow.check(
    "the alert holds the words and not the way out",
    0,
    await dialogAlert.getByRole("button", { name: "Lost your passkey?" }).count(),
  );
  flow.check(
    "no toast repeats the error",
    0,
    await page.locator('[data-toast-id][data-tone="error"]').count(),
  );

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
    "the stored account is its four fields",
    true,
    STORED_ACCOUNT.test(await storedAccount()),
  );

  const grantsBeforeReload = flow.count("POST osn-api /token 200");
  await flow.step("reload restores the session from the cookie alone", async () => {
    await page.reload();
    await expect(page.getByRole("button", { name: `@${ada.handle}` })).toBeVisible();
  });
  flow.check(
    "one POST /token restores the session",
    1,
    flow.count("POST osn-api /token 200") - grantsBeforeReload,
  );

  await musubiSurfaces(flow, page, ada.name);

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
  const settingsAdd = page.locator("main").getByText("Add a profile", { exact: true });
  const settingsCapLine = page
    .locator("main")
    .getByText(/^You've reached this account's limit of \d/);
  accountCap(1);
  const listsBeforeRefusal = flow.count("GET osn-api /profiles/list 200");
  await flow.step("a create past the account's cap says it has reached its limit", async () => {
    await page.getByRole("link", { name: "Settings" }).first().click();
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

  accountCap(2);
  await flow.step("the same sheet makes a second profile once the cap is two", async () => {
    await create.click();
    await expect(toast(`Profile @${second.handle} created`)).toBeVisible();
    await expect(createSheet).toHaveCount(0);
  });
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
  const profilesLine = profilesNotice.locator("..");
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
    (await profilesLine.textContent()) ?? "",
  );
  await musubiNotice(flow, page, "profiles-failed", profilesNotice, "--ui-danger");
  let rateLimitedList = "";
  await flow.step("a rate-limited retry of the profile list says to wait", async () => {
    const handler = refuse("GET", 429, "rate_limited");
    await page.route(profilesList, handler);
    try {
      await profilesLine.getByRole("button", { name: "Try again" }).click();
      await expect(profilesNotice).toContainText(WAIT);
      await expect(profilesLine.getByRole("button", { name: "Try again" })).toBeVisible();
      rateLimitedList = (await profilesLine.textContent()) ?? "";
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
    await profilesLine.getByRole("button", { name: "Try again" }).click();
    await expect(profilesNotice).toHaveCount(0);
  });
  flow.check(
    "Try again sent one list",
    1,
    flow.count("GET osn-api /profiles/list 200") - listsBeforeRetry,
  );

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
      pageLine = (await pageNotice.locator("..").textContent()) ?? "";
      await musubiNotice(flow, page, "page-failed", pageNotice, "--ui-danger");
      await nav.click();
      await expect(page.getByText("Handles cannot be changed.", { exact: true })).toBeVisible();
      await connectionsLink.click();
      await expect(pageNotice).toBeVisible();
    } finally {
      await page.unroute(connectionsList, handler);
    }
    await pageNotice.locator("..").getByRole("button", { name: "Try again" }).click();
    await expect(pageNotice).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Connection filters" })).toBeVisible();
  });
  flow.check(
    "the failed page says so in its own words, with Try again",
    "Error: This page didn't load. Try again",
    pageLine,
  );

  await flow.step("Discover with nothing to suggest", async () => {
    await page.getByRole("link", { name: "Discover" }).first().click();
    await expect(page.getByText("No suggestions yet.", { exact: false })).toBeVisible();
  });
  await discoverEmptySurfaces(flow, page);

  const settingsTab = (name: string) =>
    page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name, exact: true });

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
  let passkeyName = "";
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
  flow.check("a passkey row is as tall as its loading placeholder", placeholderHeight, rowHeight);
  flow.check(
    "the passkey is named after the browser that added it",
    true,
    /^Chrome on (Linux|macOS|Windows)$/.test(passkeyName),
  );

  const stepUpBegin = `${ORIGINS.osnApi}/step-up/passkey/begin`;
  const stepUpCancel = page.getByRole("button", { name: "Cancel", exact: true });
  const emailFactor = page.getByRole("button", { name: "Email me a link" });
  await flow.step("add an authenticator app: the emailed link's wait, and back", async () => {
    await page.getByRole("link", { name: "Settings" }).first().click();
    await settingsTab("Security").click();
    await page.getByRole("button", { name: "Add an authenticator app" }).click();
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
  let stalledBegin: Route | undefined;
  const stallBegin = async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    stalledBegin = route;
  };
  const pageNow = () => page.evaluate(() => Date.now());
  await page.route(stepUpBegin, stallBegin);
  try {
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
    await stalledBegin?.abort().catch(() => undefined);
    await page.unroute(stepUpBegin, stallBegin);
  }
  await flow.step("add an authenticator app: the step-up again", async () => {
    await page.getByRole("button", { name: "Use passkey" }).click();
  });
  let secret = "";
  await flow.step("add an authenticator app: the setup key", async () => {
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
  const removeApp = page.getByRole("button", { name: "Remove Authenticator app", exact: true });
  await flow.step("add an authenticator app", async () => {
    await expect(removeApp).toBeVisible();
  });
  flow.check(
    "the authenticator app was enrolled",
    true,
    flow.saw("POST osn-api /totp/enroll/complete 200"),
  );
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
  const securityReads = ["/passkeys", "/totp/status", "/recovery/status", "/sessions"].map(
    (path) => `${ORIGINS.osnApi}${path}`,
  );
  const factorReads = securityReads.slice(0, 3);
  const answered = (url: string) =>
    page.waitForResponse(
      (response) => response.url() === url && response.request().method() === "GET",
    );
  await flow.step("remove the authenticator app: step up with its code", async () => {
    await removal.getByRole("button", { name: "Use your authenticator app" }).click();
    const firstDigit = removal.getByRole("textbox", {
      name: "Code from your authenticator app Digit 1",
    });
    await expect(firstDigit).toBeFocused();
    await firstDigit.pressSequentially(totpCode(secret, 1));
  });
  await flow.step("remove the authenticator app", async () => {
    const reread = Promise.all(factorReads.map(answered));
    await removal.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByRole("button", { name: "Add an authenticator app" })).toBeVisible();
    await reread;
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
      const others = Promise.all(securityReads.slice(1).map(answered));
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Use passkey" }).click();
      await reread;
      await others;
      await expect(page.getByText(newName, { exact: true })).toBeVisible();
    });
    await flow.step("leave and come back while the read is out: the new name", async () => {
      const watch = await watchDraws(page, { words: [passkeyName, newName], within: passkeyRow });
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
  await settingsTab("Profile").click();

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

  const SECURITY_GETS = ["/passkeys", "/totp/status", "/recovery/status", "/sessions"];
  const securityGets = (suffix = "") =>
    SECURITY_GETS.map((path) => flow.count(`GET osn-api ${path}${suffix}`));
  const sum = (counts: number[]) => counts.reduce((a, b) => a + b, 0);
  const pastExpiry = () => page.clock.fastForward(ACCESS_TOKEN_TTL_MS + 60_000);
  const grantsBefore = flow.count("POST osn-api /token 200");
  const okBefore = securityGets(" 200");
  const refusedGetsBefore = sum(securityGets(" 401"));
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

  const code = page.getByRole("listitem").filter({ hasText: /^[0-9a-f]{4}(-[0-9a-f]{4}){7}$/ });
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
  const signedInAccount = await storedAccount();
  flow.check(
    "renewed, no stored value holds a token",
    false,
    (await storedValues()).some((v) => JWT.test(v)),
  );
  flow.check("still the stored account's four fields", true, STORED_ACCOUNT.test(signedInAccount));

  const signIn = await context.newPage();
  await signIn.route(`${PULSE_OIDC.redirectUri}?*`, (route) =>
    route.fulfill({ contentType: "text/html", body: "" }),
  );
  await flow.step("open Pulse's sign-in with two profiles and Pulse off for both", async () => {
    const request = new URLSearchParams({
      client_id: PULSE_OIDC.clientId,
      redirect_uri: PULSE_OIDC.redirectUri,
      response_type: "code",
      scope: "openid profile",
      state: "e2e-revoke",
      nonce: "e2e-revoke",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    });
    await signIn.goto(`${ORIGINS.osnApi}/authorize?${request}`);
    await expect(
      signIn.getByRole("heading", { name: "Choose a profile", exact: true }),
    ).toBeVisible();
  });
  flow.check(
    "a first-party app two profiles could use asks which",
    "select_account",
    new URL(signIn.url()).searchParams.get("reason") ?? "",
  );
  flow.check(
    "Pulse's chooser: the main profile is chosen to start",
    "true false",
    (
      await signIn
        .getByRole("radio")
        .evaluateAll((all) => all.map((radio) => (radio as HTMLInputElement).checked))
    ).join(" "),
  );
  const pulseAnswer = await flow.step(
    "sign in to Pulse as the second profile, with no consent screen",
    async () => {
      await signIn
        .locator("[data-profile-choice]")
        .filter({ hasText: `@${second.handle}` })
        .click();
      const codeRequest = signIn.waitForRequest((request) =>
        request.url().startsWith(`${PULSE_OIDC.redirectUri}?`),
      );
      await signIn.getByRole("button", { name: "Continue", exact: true }).click();
      return new URL((await codeRequest).url()).searchParams;
    },
  );
  await signIn.close();
  flow.check("Pulse is sent a code", true, pulseAnswer.has("code"));
  flow.check("Pulse is sent its own state", "e2e-revoke", pulseAnswer.get("state") ?? "");
  const onFor = (app: string) =>
    queryOne<{ handles: string | null }>(
      DB_FILES.osn,
      `SELECT group_concat(u.handle, ' ') AS handles
       FROM profile_apps pa JOIN users u ON u.id = pa.profile_id
       WHERE pa.app = ? AND pa.disabled_at IS NULL
         AND u.account_id = (SELECT account_id FROM users WHERE handle = ?)`,
      app,
      ada.handle,
    )?.handles ?? "";
  flow.check("Pulse is on for the second profile alone", second.handle, onFor("pulse"));
  const appsRegion = page.getByRole("group", { name: "Connected apps", exact: true });
  const appsOf = (handle: string) =>
    appsRegion.getByRole("region", { name: new RegExp(`@${handle}( Main profile)?$`) });
  let pageBearer = "";
  await flow.step("Connected apps lists Pulse under the second profile", async () => {
    const listed = page.waitForRequest(
      (request) =>
        request.url() === `${ORIGINS.osnApi}/oidc/connections` && request.method() === "GET",
    );
    await settingsTab("Profile").click();
    await settingsTab("Connected apps").click();
    pageBearer = (await (await listed).headerValue("authorization")) ?? "";
    await expect(appsOf(second.handle).getByText("Pulse", { exact: true })).toBeVisible();
    mkdirSync(join(SCREENSHOT_DIR, "musubi-connected-apps"), { recursive: true });
    await page.screenshot({
      path: join(SCREENSHOT_DIR, "musubi-connected-apps", "pulse-under-second.png"),
      animations: "disabled",
    });
  });
  flow.check(
    "Connected apps: Pulse is not under the main profile",
    0,
    await appsOf(ada.handle).getByText("Pulse", { exact: true }).count(),
  );
  flow.check(
    "Connected apps: the main profile has no apps",
    1,
    await appsOf(ada.handle).getByText("No apps yet.", { exact: true }).count(),
  );
  const pulseConnection = `${ORIGINS.osnApi}/oidc/connections/${PULSE_OIDC.clientId}`;
  const atPulseConnection = (url: URL) => url.origin + url.pathname === pulseConnection;
  const appsList = `${ORIGINS.osnApi}/oidc/connections`;
  const revokeHeld = holdMethod("DELETE");
  const rereadHeld = holdMethod("GET");
  await page.route(atPulseConnection, revokeHeld.handler);
  await page.route(appsList, rereadHeld.handler);
  try {
    await onPhone(page, async () => {
      await phoneTall(
        flow,
        page.getByRole("button", { name: `Revoke Pulse for @${second.handle}` }),
        "revoke",
      );
      await flow.step("revoke Pulse: Revoke waits on the DELETE", async () => {
        await page.getByRole("button", { name: `Revoke Pulse for @${second.handle}` }).click();
        await expect(
          page.getByRole("button", { name: `Revoking Pulse for @${second.handle}…` }),
        ).toBeVisible();
      });
      const revoking = page.getByRole("button", { name: `Revoking Pulse for @${second.handle}…` });
      await busyButtonHeld(flow, revoking, "Revoking…", "revoke busy");
      await phoneTall(flow, revoking, "revoke busy");
      await flow.step("revoke Pulse: the row stays while the list is read again", async () => {
        const reread = page.waitForRequest(
          (request) => request.url() === appsList && request.method() === "GET",
        );
        revokeHeld.release();
        await reread;
        await expect(revoking).toBeVisible();
      });
      flow.check(
        "revoke Pulse: the list stays while it is read again",
        1,
        await appsRegion.locator("[data-app]").count(),
      );
      flow.check(
        "revoke Pulse: no placeholder while the list is read again",
        0,
        await appsRegion.locator('div[aria-hidden="true"]').count(),
      );
    });
  } finally {
    revokeHeld.release();
    rereadHeld.release();
    await page.unroute(atPulseConnection, revokeHeld.handler);
    await page.unroute(appsList, rereadHeld.handler);
  }
  await flow.step("revoke Pulse", async () => {
    await expect(
      page.getByText("You haven't connected any apps to your Musubi account yet."),
    ).toBeVisible();
  });
  flow.check(
    "revoke Pulse: focus is on the note that took the list's place",
    "You haven't connected any apps to your Musubi account yet.",
    await page.evaluate(() =>
      document.activeElement === document.body
        ? ""
        : (document.activeElement?.textContent?.trim() ?? ""),
    ),
  );
  flow.check("revoked, Pulse is on for no profile", "", onFor("pulse"));
  flow.check(
    "one revoke sent for Pulse",
    1,
    flow.count(`DELETE osn-api /oidc/connections/${PULSE_OIDC.clientId} `),
  );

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
    const stepUpToken = await page.evaluate(
      async ({ api, authorization }) => {
        const headers = { Authorization: authorization, "Content-Type": "application/json" };
        const beginRes = await fetch(`${api}/step-up/passkey/begin`, {
          method: "POST",
          credentials: "include",
          headers,
        });
        if (!beginRes.ok) throw new Error(`step-up begin ${beginRes.status}`);
        const { options } = (await beginRes.json()) as {
          options: PublicKeyCredentialRequestOptionsJSON;
        };
        const asserted = await navigator.credentials.get({
          publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
        });
        if (!(asserted instanceof PublicKeyCredential)) {
          throw new Error("no passkey assertion");
        }
        const completeRes = await fetch(`${api}/step-up/passkey/complete`, {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({
            assertion: asserted.toJSON(),
            purpose: "cross_device_approve",
          }),
        });
        if (!completeRes.ok) throw new Error(`step-up complete ${completeRes.status}`);
        const { step_up_token } = (await completeRes.json()) as { step_up_token: string };
        return step_up_token;
      },
      { api: ORIGINS.osnApi, authorization: pageBearer },
    );
    const url = `${crossDevice}/${asked.requestId}/approve`;
    const response = await context.request.post(url, {
      headers: { ...fromMusubi, authorization: pageBearer },
      data: { secret: asked.secret, step_up_token: stepUpToken },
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
  const signedOutLine = signedOutNotice.locator("..");
  await flow.step("a refused refresh signs the page out", async () => {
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

  const signInHeading = page.getByRole("heading", { name: "Sign in to Musubi" });
  const registerHeading = page.getByRole("heading", { name: "Create your Musubi account" });
  let phoneSignIn = false;
  let noticeSignInHeight = "";
  let phoneRegister = "";
  await flow.step("on a phone, the notice and the top bar open their dialogs", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      noticeSignInHeight = await signedOutLine
        .getByRole("button", { name: "Sign in" })
        .evaluate((el) => getComputedStyle(el).height);
      await signedOutLine.getByRole("button", { name: "Sign in" }).click();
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

  const signInHolds = securityReads.map(() => holdMethod("GET"));
  for (const [i, url] of securityReads.entries()) await page.route(url, signInHolds[i]!.handler);
  let rowsAfterSignIn = -1;
  let placeholdersAfterSignIn = 0;
  try {
    await flow.step("signing in from the notice clears it", async () => {
      await signedOutLine.getByRole("button", { name: "Sign in" }).click();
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

  const sessionsHeading = page.getByRole("heading", { name: "Active sessions" });
  const sessionsPanel = sessionsHeading.locator("xpath=../..");
  const sessionRows = sessionsPanel.getByRole("listitem");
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
    const other = (await listed)?.sessions.find((s) => !s.isCurrent && s.uaLabel !== PHONE);
    keptSignIn =
      typeof other?.signedInAt === "number" &&
      other.lastUsedAt !== null &&
      other.signedInAt < other.lastUsedAt;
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

  const added = page.getByText("An authenticator app was added to your Musubi account", {
    exact: true,
  });
  const removedApp = page.getByText("The authenticator app on your Musubi account was removed", {
    exact: true,
  });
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
  const newDeviceMail = (await mailFor(ada.email, (m) => m.subject === newDeviceSubject)).filter(
    (m) => m.subject === newDeviceSubject,
  );
  flow.check("cross-device: the account is mailed about the phone once", 1, newDeviceMail.length);

  const refusedBeforeReload = flow.count("POST osn-api /token 400");
  await flow.step(
    "without the cookie, a reload with the stored account is signed out",
    async () => {
      await context.clearCookies();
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
  const chooser = page.getByRole("heading", { name: "Choose a profile", exact: true });
  const radios = page.getByRole("radio");
  const radioOf = (handle: string) =>
    page.getByRole("radio", { name: new RegExp(`@${handle}( Main profile)?$`) });
  const radiosChecked = async () =>
    (
      await radios.evaluateAll((all) =>
        all.map((radio) => String((radio as HTMLInputElement).checked)),
      )
    ).join(" ");
  const chooserContinue = page.getByRole("button", { name: "Continue", exact: true });
  const allow = page.getByRole("button", { name: "Allow" });
  const change = page.getByRole("button", { name: "Change", exact: true });
  const consentHandle = async () =>
    (await change.locator("xpath=..").getByText(/^@/).textContent()) ?? "";
  await flow.step("sign in to Pulse through Musubi's /authorize", async () => {
    await page.getByLabel("Email or @handle").fill(`@${ada.handle}`);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(chooser).toBeVisible();
    await expect(radios).toHaveCount(2);
  });
  flow.check("authorize chooser: names its tab", AUTHORIZE_TITLES.chooser, await page.title());
  await authorizeShots(flow, page, "chooser", chooser);
  flow.check("authorize chooser: a radio per profile", 2, await radios.count());
  flow.check(
    "authorize chooser: the main profile is chosen to start",
    "true false",
    await radiosChecked(),
  );
  flow.check(
    "authorize chooser: Continue needs no other choice",
    true,
    await chooserContinue.isEnabled(),
  );
  await authorizeVerifiedSurfaces(flow, page, second.name);
  await flow.step("authorize chooser: ArrowDown chooses a profile", async () => {
    await radioOf(ada.handle).focus();
    await page.keyboard.press("ArrowDown");
    await expect(radioOf(second.handle)).toBeChecked();
  });
  flow.check("authorize chooser: ArrowDown leaves the chooser on screen", 1, await chooser.count());
  flow.check("authorize chooser: ArrowDown moved the choice", "false true", await radiosChecked());
  await flow.step("authorize chooser: ArrowUp back, then the other profile's row", async () => {
    await page.keyboard.press("ArrowUp");
    await expect(radioOf(ada.handle)).toBeChecked();
    await page
      .locator("[data-profile-choice]")
      .filter({ hasText: `@${second.handle}` })
      .click();
    await expect(radioOf(second.handle)).toBeChecked();
  });
  const decisionUrl = `${ORIGINS.osnApi}/authorize/decision`;
  const nextDecision = () =>
    page.waitForRequest((request) => request.method() === "POST" && request.url() === decisionUrl);
  const answerOf = (request: Request) => {
    const body = request.postDataJSON() as { profileId?: string; consentShown?: boolean };
    const profile = queryOne<{ handle: string }>(
      DB_FILES.osn,
      "SELECT handle FROM users WHERE id = ?",
      body.profileId ?? "",
    );
    return `${profile?.handle ?? ""}, consent shown: ${String(body.consentShown)}`;
  };
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  const pulseDecision = nextDecision();
  const pulseHeld = holdMethod("POST");
  const continuing = page.getByRole("button", { name: "Continuing…", exact: true });
  await page.route(decisionUrl, pulseHeld.handler);
  try {
    await flow.step("continue to Pulse: Continue waits on the decision", async () => {
      await chooserContinue.click();
      await expect(continuing).toBeVisible();
    });
    await busyButtonHeld(flow, continuing, "Continuing…", "continue busy");
    flow.check("continue busy: Cancel is disabled", true, await cancel.isDisabled());
    await flow.step("land on Pulse as the profile chosen, with no consent screen", async () => {
      pulseHeld.release();
      await expect(page).toHaveURL(`${ORIGINS.pulseWeb}/welcome`);
    });
  } finally {
    pulseHeld.release();
    await page.unroute(decisionUrl, pulseHeld.handler);
  }
  flow.check(
    "authorize: the decision names the profile chosen",
    `${second.handle}, consent shown: false`,
    answerOf(await pulseDecision),
  );
  flow.check("Pulse is on for the profile chosen alone", second.handle, onFor("pulse"));
  const turnstileAfter = flow.turnstileServed();
  flow.check("Musubi's /authorize page shown", true, authorizePages.length > 0);
  flow.check(
    "the chooser read its context",
    true,
    flow.count("GET osn-api /authorize/context 200") > contextReadsBefore,
  );
  flow.check(
    "/authorize loaded Turnstile's script and frame",
    true,
    turnstileAfter.script > turnstileBefore.script && turnstileAfter.frame > turnstileBefore.frame,
  );

  const ownApp = async (client: typeof PULSE_OIDC | typeof CIRE_OIDC, prompt?: string) => {
    const landing = `${client.redirectUri}?*`;
    await page.route(landing, (route) => route.fulfill({ contentType: "text/html", body: "" }));
    const request = new URLSearchParams({
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      response_type: "code",
      scope: "openid profile",
      state: "e2e-own-app",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    });
    if (prompt) request.set("prompt", prompt);
    await page.goto(`${ORIGINS.osnApi}/authorize?${request}`);
    return async (whileOut = () => Promise.resolve()) => {
      const decision = nextDecision();
      const held = holdMethod("POST");
      await page.route(decisionUrl, held.handler);
      try {
        await page.getByLabel("Email or @handle").fill(`@${ada.handle}`);
        await page.getByRole("button", { name: "Continue", exact: true }).click();
        await decision;
        await whileOut();
      } finally {
        held.release();
      }
      await page.waitForURL(landing);
      await page.unroute(decisionUrl, held.handler);
      await page.unroute(landing);
      return {
        coded: new URL(page.url()).searchParams.has("code"),
        answer: answerOf(await decision),
      };
    };
  };
  const intoPulse = await flow.step(
    "signed out, an app of ours sends the person over",
    async () => {
      await context.clearCookies();
      const withPasskey = await ownApp(PULSE_OIDC);
      await expect(page.getByLabel("Email or @handle")).toBeVisible();
      return withPasskey;
    },
  );
  const pulseLanding = await flow.step(
    "the passkey alone signs in to Pulse, on for one of two profiles",
    () => intoPulse(() => authorizeSplashSurfaces(flow, page, "Pulse")),
  );
  flow.check("Pulse is sent a code with nothing more pressed", true, pulseLanding.coded);
  flow.check(
    "Pulse: the decision names the profile it is on for",
    `${second.handle}, consent shown: false`,
    pulseLanding.answer,
  );
  flow.check("Pulse is still on for that profile alone", second.handle, onFor("pulse"));
  const intoCire = await flow.step("cire asks which account, and another is wanted", async () => {
    const withPasskey = await ownApp(CIRE_OIDC, "select_account");
    await expect(page.getByRole("heading", { name: "Signed in as", exact: true })).toBeVisible();
    await expect(page).toHaveTitle(AUTHORIZE_TITLES.account);
    await page.getByRole("button", { name: "Use another account", exact: true }).click();
    await expect(page.getByLabel("Email or @handle")).toBeVisible();
    return withPasskey;
  });
  const cireLanding = await flow.step("the passkey alone signs in to cire", () => intoCire());
  flow.check("cire is sent a code with nothing more pressed", true, cireLanding.coded);
  flow.check(
    "cire: the decision names the main profile",
    `${ada.handle}, consent shown: false`,
    cireLanding.answer,
  );
  flow.check("cire is on for the main profile alone", ada.handle, onFor("cire"));

  const elsewhere = `${THIRD_PARTY_OIDC.redirectUri}?*`;
  await page.route(elsewhere, (route) => route.fulfill({ contentType: "text/html", body: "" }));
  await flow.step("open a third-party client's chooser", async () => {
    const request = new URLSearchParams({
      client_id: THIRD_PARTY_OIDC.clientId,
      redirect_uri: THIRD_PARTY_OIDC.redirectUri,
      response_type: "code",
      scope: "openid profile",
      state: "e2e-third-party",
      prompt: "select_account",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    });
    await page.goto(`${ORIGINS.osnApi}/authorize?${request}`);
    await expect(page).toHaveURL(new RegExp(`^${ORIGINS.musubi}/authorize\\?`));
    await expect(chooser).toBeVisible();
    await expect(radios).toHaveCount(2);
  });
  flow.check(
    "third-party chooser: no profile chosen to start",
    "false false",
    await radiosChecked(),
  );
  flow.check(
    "third-party chooser: Continue waits for a pick",
    true,
    await chooserContinue.isDisabled(),
  );
  await flow.step("third-party chooser: pick the main profile, then Continue", async () => {
    await page
      .locator("[data-profile-choice]")
      .filter({ hasText: `@${ada.handle}` })
      .click();
    await expect(radioOf(ada.handle)).toBeChecked();
    await chooserContinue.click();
    await expect(allow).toBeVisible();
    await expect(page.getByText("Third-party app", { exact: true })).toBeVisible();
  });
  flow.check(
    "third-party consent: the profile Continue kept",
    `@${ada.handle}`,
    await consentHandle(),
  );
  flow.check("third-party consent: names its tab", AUTHORIZE_TITLES.consent, await page.title());
  await flow.step("third-party consent: Change opens the chooser again", async () => {
    await change.click();
    await expect(chooser).toBeVisible();
  });
  flow.check(
    "third-party chooser from Change: the profile in force is chosen",
    "true false",
    await radiosChecked(),
  );
  await flow.step("third-party chooser from Change: choose the other profile's row", async () => {
    await page
      .locator("[data-profile-choice]")
      .filter({ hasText: `@${second.handle}` })
      .click();
    await expect(radioOf(second.handle)).toBeChecked();
    await chooserContinue.click();
    await expect(allow).toBeVisible();
  });
  flow.check(
    "third-party consent: the profile chosen from Change",
    `@${second.handle}`,
    await consentHandle(),
  );
  await authorizeThirdPartySurfaces(flow, page);
  const elsewhereDecision = nextDecision();
  const elsewhereHeld = holdMethod("POST");
  const allowing = page.getByRole("button", { name: "Allowing…", exact: true });
  await page.route(decisionUrl, elsewhereHeld.handler);
  try {
    await flow.step("allow the third party: Allow waits on the decision", async () => {
      await allow.click();
      await expect(allowing).toBeVisible();
    });
    await busyButtonHeld(flow, allowing, "Allowing…", "allow busy");
    flow.check("allow busy: Cancel is disabled", true, await cancel.isDisabled());
    const landed = await flow.step("the third party is sent its code", async () => {
      const codeRequest = page.waitForRequest((request) =>
        request.url().startsWith(`${THIRD_PARTY_OIDC.redirectUri}?`),
      );
      elsewhereHeld.release();
      return new URL((await codeRequest).url()).searchParams;
    });
    flow.check("the third party is sent a code", true, landed.has("code"));
    flow.check(
      "the third party is sent its own state",
      "e2e-third-party",
      landed.get("state") ?? "",
    );
  } finally {
    elsewhereHeld.release();
    await page.unroute(decisionUrl, elsewhereHeld.handler);
  }
  flow.check(
    "the third party is on for the profile chosen alone",
    second.handle,
    onFor(THIRD_PARTY_OIDC.clientId),
  );
  flow.check(
    "third party: the decision names the profile chosen",
    `${second.handle}, consent shown: true`,
    answerOf(await elsewhereDecision),
  );

  flow.check(
    "no Content-Security-Policy message on a Musubi page",
    "",
    flow.cspMessages(ORIGINS.musubi).join("\n"),
  );
  flow.check(
    "the flow lists profiles no more than seven times",
    true,
    flow.count("GET osn-api /profiles/list 200") <= 7,
  );
});
