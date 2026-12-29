import { DB_FILES, ORIGINS, PEOPLE, PULSE_OIDC } from "../../src/config";
import {
  addVirtualAuthenticator,
  cookieNamed,
  emailVerificationTokenFor,
  expect,
  linkFor,
  queryOne,
  signUpLinksTo,
  test,
  throughEmailVerificationApi,
} from "../support/fixtures";
import { AUTHORIZE_TITLES } from "../support/musubi-surfaces";

const hedy = PEOPLE.musubiVerified;
const joan = PEOPLE.musubiVerifiedControl;
const TOKEN_FIELD = 'input[type="hidden"][autocomplete="email-verification-token"]';

test.use({ turnstile: true });

test("musubi-email-verification", async ({ page, context, browser, flow }) => {
  await throughEmailVerificationApi(context);
  const authenticator = await addVirtualAuthenticator(page);
  await page.addInitScript(() => {
    PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
  });

  const landing = `${PULSE_OIDC.redirectUri}?*`;
  await page.route(landing, (route) => route.fulfill({ contentType: "text/html", body: "" }));
  await flow.step("Pulse sends a new person over to make an account", async () => {
    const request = new URLSearchParams({
      client_id: PULSE_OIDC.clientId,
      redirect_uri: PULSE_OIDC.redirectUri,
      response_type: "code",
      scope: "openid profile",
      state: "e2e-sign-up",
      prompt: "create",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    });
    await page.goto(`${ORIGINS.osnApi}/authorize?${request}`);
    await expect(page).toHaveTitle(AUTHORIZE_TITLES.signUp);
  });

  await flow.step("control: a sign-up whose token field stays empty", async () => {
    await expect(page.locator(TOKEN_FIELD)).toBeAttached();
    await page.getByLabel("Email").fill(joan.email);
    await page.getByLabel("Handle").fill(joan.handle);
    await page.getByLabel("Date of birth").fill("1990-01-01");
    await expect(page.getByRole("button", { name: "Send verification link" })).toBeEnabled();
    await page.getByRole("button", { name: "Send verification link" }).press("Enter");
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  });
  const control = await linkFor(joan.email);
  flow.check(
    "with no token the link goes",
    true,
    control.url.startsWith(`${ORIGINS.musubi}/verify/`),
  );

  await flow.step("register: details again, with the browser's token", async () => {
    await page.getByRole("button", { name: "Start again" }).click();
    await page.getByLabel("Email").fill(hedy.email);
    await page.getByLabel("Handle").fill(hedy.handle);
    await page.getByLabel("Display name (optional)").fill(hedy.name);
    await expect(page.getByRole("button", { name: "Send verification link" })).toBeEnabled();
    await expect(page.locator(TOKEN_FIELD)).toBeAttached();
  });

  const nonce = await page.locator(TOKEN_FIELD).evaluate((el) => el.getAttribute("nonce") ?? "");
  flow.check("the field carries a nonce", true, nonce.length > 0);
  const token = await emailVerificationTokenFor(hedy.email, nonce);

  await flow.step("register: submit; the browser fills the field", async () => {
    await page.evaluate(() => {
      const w = window as unknown as { sawCheckEmail: boolean };
      w.sawCheckEmail = false;
      new MutationObserver(() => {
        if (document.body.innerText.includes("Check your email")) w.sawCheckEmail = true;
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await page.locator(TOKEN_FIELD).evaluate((el, value) => {
      (el as HTMLInputElement).value = value;
    }, token);
    await expect(page.getByRole("button", { name: "Send verification link" })).toBeEnabled();
    await page.getByRole("button", { name: "Send verification link" }).press("Enter");
    await expect(page.getByRole("button", { name: "Add a passkey" })).toBeVisible();
  });

  flow.check(
    "no waiting screen was shown",
    false,
    await page.evaluate(() => (window as unknown as { sawCheckEmail: boolean }).sawCheckEmail),
  );
  flow.check(
    "the account was made by the first poll",
    true,
    flow.saw("POST osn-api /register/:id/status 201") ||
      flow.saw("POST osn-api-evt /register/:id/status 201"),
  );
  flow.check(
    "the browser holds the session cookie",
    true,
    (await cookieNamed(context, ORIGINS.osnApi, "osn_session")) !== undefined,
  );
  const evtAccount = queryOne<{ email: string }>(
    DB_FILES.osnEvt,
    "SELECT email FROM accounts WHERE email = ?",
    hedy.email,
  );
  flow.check("the account is on the osn-api with the flag on", hedy.email, evtAccount?.email ?? "");
  flow.check(
    "and not on the other",
    false,
    queryOne(DB_FILES.osn, "SELECT email FROM accounts WHERE email = ?", hedy.email) !== undefined,
  );

  const landed = await flow.step(
    "register: the passkey, and nothing more, opens Pulse",
    async () => {
      await page.getByRole("button", { name: "Add a passkey" }).click();
      await page.waitForURL(landing);
      return new URL(page.url()).searchParams;
    },
  );
  flow.check("Pulse is sent a code", true, landed.has("code"));
  flow.check(
    "Pulse is on for the new profile",
    hedy.handle,
    queryOne<{ handle: string }>(
      DB_FILES.osnEvt,
      `SELECT users.handle FROM profile_apps JOIN users ON users.id = profile_apps.profile_id
       WHERE profile_apps.app = 'pulse' AND profile_apps.disabled_at IS NULL AND users.handle = ?`,
      hedy.handle,
    )?.handle ?? "",
  );
  flow.check("authenticator holds one passkey", 1, (await authenticator.credentials()).length);
  flow.check("no sign-up link was mailed", 0, await signUpLinksTo(hedy.email));

  const offContext = await browser.newContext();
  const off = await flow.newPage(offContext);
  const nonceAnswer = await flow.step("flag off: the sign-up form", async () => {
    await off.goto(ORIGINS.musubi);
    const answered = off.waitForResponse((r) =>
      r.url().endsWith("/register/email-verification-nonce"),
    );
    await off.getByRole("button", { name: "Create account" }).first().click();
    await expect(off.getByLabel("Email")).toBeVisible();
    return (await answered).status();
  });
  flow.check("osn-api with the flag off hands out no nonce", 404, nonceAnswer);
  flow.check("and the form has no token field", 0, await off.locator(TOKEN_FIELD).count());
  await offContext.close();
});
