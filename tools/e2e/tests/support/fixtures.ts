import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  test as base,
  expect,
  type BrowserContext,
  type CDPSession,
  type Page,
  type Route,
} from "@playwright/test";

import {
  API_LABELS,
  BIRTHDATE,
  CIRE_GIFT_LIST,
  CIRE_DECLINE_ADDRESS,
  CIRE_ORGANISER,
  CLOCK_T0,
  DB_FILES,
  DEV_LOGIN_SECRET,
  LOG_DIR,
  MUSUBI_ORG,
  ORGANISER_ADDRESS,
  ORIGINS,
  REALTIME_KEEPALIVE,
  SCREENSHOT_DIR,
  TURNSTILE_ORIGIN,
} from "../../src/config";
import type { CapturedMail } from "../../src/mail";
import { heldPasskey } from "../../src/passkey";
import { requestLine, requestSet, type Assertion, type FlowRecord } from "../../src/record";
import { RECORD_ATTACHMENT } from "../../src/reporter";

const REAL_START = Number(process.env["E2E_CLOCK_R0"] ?? Date.now());
/** Now on the suite's clock, in epoch ms, as the stack's servers read it. */
export const suiteNow = (): number => CLOCK_T0 + (Date.now() - REAL_START);

const CIRE_REALTIME_PATH = "/realtime/";
const CIRE_REALTIME_SOCKETS = `${ORIGINS.cireApi.replace(/^http/, "ws")}${CIRE_REALTIME_PATH}**`;

/**
 * Stands in for cire's realtime hub in `ctx` until englishstreetventures/osn#1653
 * lands. The stack's cire-api has no hub and answers `/realtime/*` with 404, so
 * without this every portal subscription fails, retries on the client's
 * jittered backoff and gives up at a moment that differs from run to run,
 * sending the fallback beacon (`POST /api/realtime/fallback`) into one run's
 * `results.json` and not the next. Here each socket opens, stays open and has
 * its ping answered, as `TopicHub` answers it; no subscription gives up, and no
 * signal is ever sent. `seen` collects each socket's topic as it arrives, and
 * counts the pings the stand-in receives.
 */
export async function standInForCireHub(ctx: BrowserContext, seen: HubStandInLog): Promise<void> {
  await ctx.routeWebSocket(CIRE_REALTIME_SOCKETS, (ws) => {
    const { pathname } = new URL(ws.url());
    seen.topics.push(decodeURIComponent(pathname.slice(CIRE_REALTIME_PATH.length)));
    ws.onMessage((message) => {
      if (message !== REALTIME_KEEPALIVE.ping) return;
      seen.pings += 1;
      ws.send(REALTIME_KEEPALIVE.pong);
    });
  });
}

const CSP_VIOLATION_REPORTER = `document.addEventListener("securitypolicyviolation", function (e) {
  if (typeof window.__e2eCspViolation !== "function") return;
  window.__e2eCspViolation({
    documentURI: e.documentURI,
    directive: e.effectiveDirective,
    blockedURI: e.blockedURI,
    sourceFile: e.sourceFile,
    disposition: e.disposition,
  });
});`;

interface CspViolation {
  readonly documentURI: string;
  readonly directive: string;
  readonly blockedURI: string;
  readonly sourceFile: string;
  readonly disposition: string;
}

const TURNSTILE_FRAME = `${TURNSTILE_ORIGIN}/e2e-stand-in/frame`;

const TURNSTILE_STAND_IN = `(function () {
  var widgets = {};
  var next = 0;
  function issue(opts) {
    Promise.resolve().then(function () { if (opts.callback) opts.callback("XXXX.DUMMY.TOKEN.XXXX"); });
  }
  window.turnstile = {
    render: function (el, opts) {
      var frame = document.createElement("iframe");
      frame.src = ${JSON.stringify(TURNSTILE_FRAME)};
      frame.title = "Turnstile";
      el.appendChild(frame);
      next += 1;
      var id = "e2e-turnstile-" + next;
      widgets[id] = opts;
      issue(opts);
      return id;
    },
    remove: function (id) { delete widgets[id]; },
    reset: function (id) { if (widgets[id]) issue(widgets[id]); },
  };
})();`;

async function standInForTurnstile(ctx: BrowserContext, served: TurnstileLog): Promise<void> {
  await ctx.route(`${TURNSTILE_ORIGIN}/**`, async (route) => {
    const url = route.request().url();
    if (url === `${TURNSTILE_ORIGIN}/turnstile/v0/api.js`) {
      served.script += 1;
      await route.fulfill({ contentType: "text/javascript", body: TURNSTILE_STAND_IN });
    } else if (url === TURNSTILE_FRAME) {
      served.frame += 1;
      await route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Turnstile</title>",
      });
    } else {
      await route.fulfill({ status: 404, body: "" });
    }
  });
}

interface VisitCountTraffic {
  requests: number;
}

const CLOUDFLARE_ANALYTICS_HOSTS = new Set([
  "static.cloudflareinsights.com",
  "cloudflareinsights.com",
]);

// WARNING: never an HTTP route here: a route turns off the browser cache in every flow.
function countCloudflareAnalytics(ctx: BrowserContext, asked: VisitCountTraffic): void {
  ctx.on("request", (request) => {
    if (CLOUDFLARE_ANALYTICS_HOSTS.has(new URL(request.url()).hostname)) asked.requests += 1;
  });
}

interface TurnstileLog {
  script: number;
  frame: number;
}

/** What the hub stand-in has seen in one flow, across its contexts. */
export interface HubStandInLog {
  /** Each socket's topic, in the order the sockets arrived. */
  readonly topics: string[];
  /** Pings received from the pages' sockets. */
  pings: number;
}

export interface Flow {
  /** A named step: recorded in order and shown in the trace. */
  step<T>(name: string, body: () => Promise<T>): Promise<T>;
  /** Records a named check and fails the flow when `actual !== expected`. */
  check(name: string, expected: string | number | boolean, actual: string | number | boolean): void;
  /**
   * A new page in `context` on the suite clock, with its API requests recorded.
   * Playwright's clock brings its own `performance`, which answers `[]` for how
   * the page was opened; the fixture hands back the browser's own navigation
   * entry, and leaves every other entry type empty.
   */
  newPage(context: BrowserContext): Promise<Page>;
  /** True when an API request recorded so far normalises to `line` (`POST osn-api /token 200`). */
  saw(line: string): boolean;
  /** How many recorded API request lines start with `prefix`, repeats and every status included. */
  count(prefix: string): number;
  /** A request made outside the browser (the API request context), recorded like a browser one. */
  recordRequest(method: string, url: string, status: number): void;
  /** The realtime topics the pages' sockets have reached the hub stand-in with, in order. */
  realtimeTopics(): readonly string[];
  /** How many pings the hub stand-in has received so far. */
  realtimePings(): number;
  /** How many times the Turnstile stand-in has served its script and its frame. */
  turnstileServed(): { readonly script: number; readonly frame: number };
  /** How many requests the flow's contexts have made to Cloudflare Web Analytics' two hosts. */
  visitCountRequests(): number;
  /**
   * Every Content-Security-Policy refusal so far in a document whose address
   * starts with `origin` — a blocked script, frame or connection, enforced or
   * report-only, whatever script caused it — as `<page path>: <message>`,
   * from the browser's violation event and from its console line.
   */
  cspMessages(origin: string): readonly string[];
  /** The page whose final state is the flow's screenshot. Defaults to `page`. */
  finalPage: Page;
}

/**
 * Takes the HTML-in-Canvas API away before any page script runs, so the cire
 * invite's boot script finds the browser unable to play an envelope opening
 * and the page is the page without one. Every flow's contexts get it unless
 * the flow sets `envelope: true`; the envelope flow adds it itself to the one
 * context that checks an unsupported browser.
 */
export const NO_HTML_IN_CANVAS = "delete HTMLCanvasElement.prototype.requestPaint;";

const NAVIGATION_ENTRY = `performance.getEntriesByType = (type) =>
  type === "navigation" ? __pwClock.builtins.performance.getEntriesByType(type) : [];`;

export const test = base.extend<{ flow: Flow; envelope: boolean; turnstile: boolean }>({
  /**
   * Whether the cire invite may play its envelope opening in this flow's
   * contexts. Off by default, so no flow meets the envelope by accident once
   * the bundled Chromium has the API on.
   */
  envelope: [false, { option: true }],
  /**
   * Whether this flow's contexts get the Turnstile stand-in. Every flow that
   * opens a Musubi sign-in or registration form needs it.
   */
  turnstile: [false, { option: true }],
  flow: async ({ page, context, envelope, turnstile: standIn }, use, testInfo) => {
    const steps: string[] = [];
    const lines: string[] = [];
    const assertions: Assertion[] = [];
    const hub: HubStandInLog = { topics: [], pings: 0 };
    const turnstile: TurnstileLog = { script: 0, frame: 0 };
    const visitCount: VisitCountTraffic = { requests: 0 };
    const csp: { readonly url: string; readonly text: string }[] = [];
    const watched = new WeakSet<BrowserContext>();
    const watch = async (ctx: BrowserContext): Promise<void> => {
      if (watched.has(ctx)) return;
      watched.add(ctx);
      if (!envelope) await ctx.addInitScript(NO_HTML_IN_CANVAS);
      ctx.on("response", (response) => {
        const request = response.request();
        const line = requestLine(request.method(), request.url(), response.status(), API_LABELS);
        if (line) lines.push(line);
      });
      await ctx.exposeBinding("__e2eCspViolation", (_source, report: CspViolation) => {
        csp.push({
          url: report.documentURI,
          text: `${report.disposition} ${report.directive} refused ${report.blockedURI || "inline"} (from ${report.sourceFile || "the document"})`,
        });
      });
      await ctx.addInitScript(CSP_VIOLATION_REPORTER);
      ctx.on("console", (message) => {
        const text = message.text();
        if (!/Content[- ]Security[- ]Policy/i.test(text)) return;
        csp.push({ url: message.page()?.url() || message.location().url, text });
      });
      await standInForCireHub(ctx, hub);
      countCloudflareAnalytics(ctx, visitCount);
      if (standIn) await standInForTurnstile(ctx, turnstile);
    };

    const clocked = new WeakSet<BrowserContext>();
    const startClock = async (p: Page): Promise<void> => {
      await p.clock.install({ time: suiteNow() });
      if (clocked.has(p.context())) return;
      clocked.add(p.context());
      await p.context().addInitScript(NAVIGATION_ENTRY);
    };

    const flow: Flow = {
      finalPage: page,
      async step(name, body) {
        steps.push(name);
        return test.step(name, body);
      },
      check(name, expected, actual) {
        const pass = actual === expected;
        assertions.push({ name, expected: String(expected), actual: String(actual), pass });
        expect(actual, name).toBe(expected);
      },
      async newPage(ctx) {
        await watch(ctx);
        const p = await ctx.newPage();
        await startClock(p);
        return p;
      },
      saw(line) {
        return lines.includes(line);
      },
      count(prefix) {
        return lines.filter((recorded) => recorded.startsWith(prefix)).length;
      },
      recordRequest(method, url, status) {
        const line = requestLine(method, url, status, API_LABELS);
        if (line) lines.push(line);
      },
      realtimeTopics() {
        return [...hub.topics];
      },
      realtimePings() {
        return hub.pings;
      },
      turnstileServed() {
        return { ...turnstile };
      },
      visitCountRequests() {
        return visitCount.requests;
      },
      cspMessages(origin) {
        return csp
          .filter((entry) => entry.url.startsWith(origin))
          .map((entry) => `${new URL(entry.url).pathname}: ${entry.text}`);
      },
    };

    await watch(context);
    await startClock(page);
    try {
      await use(flow);
    } finally {
      mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await flow.finalPage
        .screenshot({
          path: resolve(SCREENSHOT_DIR, `${testInfo.title}.png`),
          animations: "disabled",
        })
        .catch(() => undefined);
      const record: FlowRecord = {
        flow: testInfo.title,
        status: testInfo.status ?? "unknown",
        steps,
        requests: requestSet(lines),
        assertions,
      };
      await testInfo.attach(RECORD_ATTACHMENT, {
        body: JSON.stringify(record),
        contentType: "application/json",
      });
    }
  },
});

export { expect };

/**
 * Every message sent to `email` so far, oldest first, once one of them matches
 * `until` — by default, once any has landed.
 */
export async function mailFor(
  email: string,
  until: (message: CapturedMail) => boolean = () => true,
): Promise<CapturedMail[]> {
  let messages: CapturedMail[] = [];
  await expect
    .poll(
      async () => {
        const response = await fetch(`${ORIGINS.mail}/__e2e/mail?to=${encodeURIComponent(email)}`);
        messages = (await response.json()) as CapturedMail[];
        return messages.some(until);
      },
      { message: `no matching message reached ${email}`, timeout: 15_000 },
    )
    .toBe(true);
  return messages;
}

/** An emailed link as the email carries it: `<musubi>/verify/<request id>#<secret>`. */
export interface MailedLink {
  readonly url: string;
  readonly requestId: string;
  readonly linkSecret: string;
}

const LINK_RE =
  /(https?:\/\/[^\s"<>]+\/verify\/((?:signup|recovery|stepup|emailchange)_[a-f0-9]{12})#([a-f0-9]{64}))/;

/**
 * The newest emailed link (any flow's) sent to `email` after its
 * first `after` messages, waiting for the mail to land: osn-api sends it after
 * it answers.
 */
export async function linkFor(email: string, after = 0): Promise<MailedLink> {
  let link: MailedLink | undefined;
  await expect
    .poll(
      async () => {
        const response = await fetch(`${ORIGINS.mail}/__e2e/mail?to=${encodeURIComponent(email)}`);
        const messages = (await response.json()) as Array<{ text: string }>;
        const match = messages
          .slice(after)
          .map((m) => LINK_RE.exec(m.text))
          .findLast((m) => m !== null);
        link = match ? { url: match[1]!, requestId: match[2]!, linkSecret: match[3]! } : undefined;
        return link !== undefined;
      },
      { message: `no emailed link reached ${email}`, timeout: 15_000 },
    )
    .toBe(true);
  return link!;
}

/**
 * The number the waiting screen ("Check your email") shows, which the link's
 * page asks for: the digits after the hidden "Your number:" label.
 */
export async function waitingScreenNumber(page: Page): Promise<string> {
  const number = page.locator("p", { hasText: "Your number:" }).locator('span[translate="no"]');
  await expect(number).toBeVisible();
  return ((await number.textContent()) ?? "").trim();
}

/** The numbers an emailed link's confirm card offers, one button each. */
export function offeredNumbers(page: Page) {
  return page.getByRole("group", {
    name: "Pick the number shown on the screen where you started.",
  });
}

/**
 * On a page showing an emailed link's confirm card, taps `pairingCode` — the
 * number the tab that began shows — which confirms. `flows.test.ts` counts the
 * calls against osn-api's confirm budget.
 */
export async function confirmLinkOnPage(page: Page, pairingCode: string): Promise<void> {
  await offeredNumbers(page).getByRole("button", { name: pairingCode, exact: true }).click();
}

/**
 * On a page showing an emailed link's confirm card, taps a number that is not
 * `pairingCode`, and answers the number tapped. Counted as a confirm by
 * `flows.test.ts`.
 */
export async function pickWrongNumberOnPage(page: Page, pairingCode: string): Promise<string> {
  const offered = await offeredNumbers(page).getByRole("button").allTextContents();
  const wrong = offered.map((text) => text.trim()).find((text) => text !== pairingCode);
  if (wrong === undefined) throw new Error("the confirm card offered no other number");
  await offeredNumbers(page).getByRole("button", { name: wrong, exact: true }).click();
  return wrong;
}

/**
 * On a page showing a recovery link's confirm card, where the reader types the
 * number the tab that began shows, types `number` and confirms. Counted as a
 * confirm by `flows.test.ts`. The card is `ConfirmLinkPage` with
 * `typeNumber`: one text field and its Confirm button.
 */
export async function typeNumberOnPage(page: Page, number: string): Promise<void> {
  await page.getByRole("textbox").fill(number);
  await page.getByRole("button", { name: /^Confirm/ }).click();
}

/** On a page showing an emailed link's confirm card, says "I didn't ask for this". Counted as a confirm by `flows.test.ts`. */
export async function declineLinkOnPage(page: Page): Promise<void> {
  await page.getByRole("button", { name: "I didn't ask for this", exact: true }).click();
}

/** Makes the mail stand-in refuse the next send to `email`, as Resend refuses an unverified sender. */
export async function refuseNextMailTo(email: string): Promise<void> {
  const response = await fetch(`${ORIGINS.mail}/__e2e/mail/refuse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ to: email }),
  });
  expect(response.status, "arm the mail stand-in's refusal").toBe(204);
}

/** How many sends to `email` the mail stand-in has refused. */
export async function refusedMailCount(email: string): Promise<number> {
  const response = await fetch(
    `${ORIGINS.mail}/__e2e/mail/refused?to=${encodeURIComponent(email)}`,
  );
  return ((await response.json()) as { count: number }).count;
}

/**
 * The last `email.dispatch_failed` entry in osn-api's log, once it is whole:
 * its first line through the line before the next entry (a line starting `[`)
 * or the end of the file. The pretty logger writes the header and each
 * annotation as separate lines, so this waits until the entry holds its
 * `template:` line rather than returning a header written on its own.
 */
export async function osnDispatchFailureLog(): Promise<string> {
  const path = resolve(LOG_DIR, "osnApi.log");
  let entry = "";
  await expect
    .poll(
      () => {
        const lines = readFileSync(path, "utf8").split("\n");
        const start = lines.findLastIndex((line) => line.includes("email.dispatch_failed"));
        if (start === -1) return "";
        const next = lines.findIndex((line, i) => i > start && line.startsWith("["));
        entry = lines.slice(start, next === -1 ? lines.length : next).join("\n");
        return entry;
      },
      { message: "no email.dispatch_failed entry reached osn-api's log", timeout: 15_000 },
    )
    .toMatch(/^template: /m);
  return entry;
}

/**
 * Registers an OSN account through the API, the way Musubi's dialog and the
 * emailed link's page do between them — begin, confirm with the pairing code
 * begin answered, claim — then adds its first passkey on `page`, at Musubi's
 * origin, with a virtual authenticator, as `Register`'s last step does. The
 * claim's session is a restricted one until that passkey is in; the
 * enrolment lifts it, so `page`'s context ends holding an ordinary session
 * cookie. For flows whose subject is not registration.
 */
export async function registerThroughApi(
  flow: Flow,
  page: Page,
  person: { readonly email: string; readonly handle: string; readonly name: string },
): Promise<void> {
  const request = page.context().request;
  const headers = { Origin: ORIGINS.musubi };
  const beginUrl = `${ORIGINS.osnApi}/register/begin`;
  const begin = await request.post(beginUrl, {
    headers,
    data: {
      email: person.email,
      handle: person.handle,
      birthdate: BIRTHDATE,
      displayName: person.name,
    },
  });
  flow.recordRequest("POST", beginUrl, begin.status());
  expect(begin.status(), "register/begin").toBe(200);
  const begun = (await begin.json()) as { claimSecret: string; pairingCode: string };

  const link = await linkFor(person.email);
  const confirmUrl = `${ORIGINS.osnApi}/email-link/${link.requestId}/confirm`;
  const confirm = await request.post(confirmUrl, {
    headers,
    data: { linkSecret: link.linkSecret, pairingPick: begun.pairingCode },
  });
  flow.recordRequest("POST", confirmUrl, confirm.status());
  expect(confirm.status(), "email-link confirm").toBe(200);

  const statusUrl = `${ORIGINS.osnApi}/register/${link.requestId}/status`;
  const status = await request.post(statusUrl, {
    headers,
    data: { claimSecret: begun.claimSecret },
  });
  flow.recordRequest("POST", statusUrl, status.status());
  expect(status.status(), "register status").toBe(201);
  const made = (await status.json()) as { profileId: string; session: { access_token: string } };

  await addVirtualAuthenticator(page);
  await page.goto(`${ORIGINS.musubi}/privacy`);
  const enrolled = await page.evaluate(
    async ({ api, bearer, profileId }) => {
      const sent = { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" };
      const passkeyBegin = await fetch(`${api}/passkey/register/begin`, {
        method: "POST",
        credentials: "include",
        headers: sent,
        body: JSON.stringify({ profileId }),
      });
      if (!passkeyBegin.ok) return `begin ${passkeyBegin.status}`;
      const created = await navigator.credentials.create({
        publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(await passkeyBegin.json()),
      });
      if (!(created instanceof PublicKeyCredential)) return "no credential";
      const complete = await fetch(`${api}/passkey/register/complete`, {
        method: "POST",
        credentials: "include",
        headers: sent,
        body: JSON.stringify({ profileId, attestation: created.toJSON() }),
      });
      return `complete ${complete.status}`;
    },
    { api: ORIGINS.osnApi, bearer: made.session.access_token, profileId: made.profileId },
  );
  expect(enrolled, "first passkey").toBe("complete 200");
}

/**
 * A virtual platform authenticator on `page`, through the Chrome DevTools
 * Protocol. `hold` puts a seeded person's passkey on it (`src/passkey.ts`):
 * discoverable, for the RP ID the stack runs osn-api with, under the
 * account's user handle, so a sign-in with no identifier finds the account.
 */
export async function addVirtualAuthenticator(page: Page): Promise<{
  cdp: CDPSession;
  credentials(): Promise<Array<{ rpId?: string; isResidentCredential: boolean }>>;
  hold(passkeyId: string, passkeyUserId: string): Promise<void>;
}> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return {
    cdp,
    async credentials() {
      const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
      return credentials;
    },
    async hold(passkeyId, passkeyUserId) {
      const { credentialId, privateKey } = heldPasskey(passkeyId);
      await cdp.send("WebAuthn.addCredential", {
        authenticatorId,
        credential: {
          credentialId,
          isResidentCredential: true,
          rpId: "localhost",
          privateKey,
          userHandle: Buffer.from(passkeyUserId, "utf8").toString("base64"),
          signCount: 0,
        },
      });
    },
  };
}

const STACK_DB_BUSY_TIMEOUT_MS = 5000;

function openStackDb(dbPath: string, readOnly: boolean): DatabaseSync {
  const db = new DatabaseSync(dbPath, { readOnly });
  db.exec(`PRAGMA busy_timeout = ${STACK_DB_BUSY_TIMEOUT_MS}`);
  return db;
}

/**
 * One row from a stack database, opened read-only for this query alone.
 * Waits out a server's write lock.
 */
export function queryOne<T>(
  dbPath: string,
  sql: string,
  ...params: Array<string | number>
): T | undefined {
  const db = openStackDb(dbPath, true);
  try {
    return db.prepare(sql).get(...params) as T | undefined;
  } finally {
    db.close();
  }
}

/**
 * Writes to a stack database, for a state the browser cannot reach: a race the
 * servers refuse from any page, or a deadline the suite's real-time clock does
 * not reach (`musubi-account-deletion` moves its deletion job past its window).
 * Waits out the server's own write lock, and throws unless one row changed.
 */
export function writeRow(dbPath: string, sql: string, ...params: Array<string | number>): void {
  const db = openStackDb(dbPath, false);
  try {
    const changed = db.prepare(sql).run(...params).changes;
    if (changed !== 1) throw new Error(`writeRow: ${changed} rows changed by ${sql}`);
  } finally {
    db.close();
  }
}

/**
 * Sends `context`'s invitation claims (`POST /api/claim`) from
 * `ORGANISER_ADDRESS` rather than from the machine the suite runs on.
 *
 * cire-api limits claims per client address, five a minute, and every other
 * flow claims from the same one; an organiser previews from their own network,
 * so this flow's claim spends its own window. The headers are the request's
 * own (`allHeaders`, which keeps `Origin` for the origin guard) plus the
 * address. `tools/e2e/tests/flows.test.ts` counts such flows apart.
 *
 * The route stays for the rest of the flow, on purpose. While any route is
 * installed Playwright pauses every request in the context, and removing the
 * route while the page is still loading strands whichever request was paused
 * at that moment: a module import the claim's reveal waits on never settles,
 * and the invitation stays on its code form.
 */
export async function claimFromOrganiserAddress(context: BrowserContext): Promise<void> {
  await context.route(`${ORIGINS.cireApi}/api/claim`, async (route: Route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    return route.continue({
      headers: { ...(await request.allHeaders()), "cf-connecting-ip": ORGANISER_ADDRESS },
    });
  });
}

/**
 * Sends every osn-api request `context` makes from `address` rather than from
 * the machine the suite runs on, as `claimFromOrganiserAddress` does for
 * cire-api's claims: the stack's osn-api keeps a sent `cf-connecting-ip`
 * (`OSN_E2E_CLIENT_ADDRESS`), so the context's sign-ins, step-ups and profile
 * lists spend that address's limiter windows, not the suite's. The headers are
 * the request's own (`allHeaders`, which keeps `Origin` for CORS) plus the
 * address. The route stays for the rest of the flow, for the reason
 * `claimFromOrganiserAddress` gives.
 */
export async function callOsnApiFrom(context: BrowserContext, address: string): Promise<void> {
  await context.route(`${ORIGINS.osnApi}/**`, async (route: Route) =>
    route.continue({
      headers: { ...(await route.request().allHeaders()), "cf-connecting-ip": address },
    }),
  );
}

/**
 * Sends an app's two OIDC redirect legs, `<api>/api/auth/oidc/start` and
 * `/callback`, from `address`, and counts each one sent so. Playwright routes
 * only the first address of a redirect chain, so `callOsnApiFrom` never sees
 * osn-api's `/authorize`, which the start leg redirects to; but a header added
 * here rides that redirect, so `/authorize` spends `address`'s window too.
 * cire-api keeps a sent `cf-connecting-ip` on this stack, so its legs spend
 * that address's window as well; pulse-api keys on the socket and spends the
 * suite's. A flow that starts an app's sign-in itself checks the counts, so a
 * leg this misses fails the flow rather than spending the suite's windows.
 */
export async function routeOidcLegsFrom(
  context: BrowserContext,
  apiOrigin: string,
  address: string,
): Promise<{ readonly sent: () => number }> {
  let sent = 0;
  const origin = apiOrigin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const leg = new RegExp(`^${origin}/api/auth/oidc/(?:start|callback)(?:[?#]|$)`);
  await context.route(leg, async (route: Route) => {
    sent += 1;
    await route.continue({
      headers: { ...(await route.request().allHeaders()), "cf-connecting-ip": address },
    });
  });
  return { sent: () => sent };
}

/**
 * A route handler that answers an osn-api request with `status` and the
 * error `code` osn-api would send, as a cross-origin answer the page can read
 * (a preflight included), so the page meets the refusal and not a network
 * failure. Only `method` is refused; anything else goes on to osn-api.
 */
export function refuse(method: string, status: number, code: string) {
  const cors = {
    "access-control-allow-origin": ORIGINS.musubi,
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": method,
  };
  return (route: Route) => {
    const sent = route.request().method();
    if (sent === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (sent !== method) return route.fallback();
    return route.fulfill({
      status,
      headers: cors,
      contentType: "application/json",
      body: JSON.stringify({ error: code }),
    });
  };
}

/**
 * Holds the browser's `method` requests to the URL it is routed on until
 * `release` runs; the preflight and every other method go on. Route it with
 * `page.route(url, handler)`, and once released undo it with
 * `page.unroute(url, handler)`, both in a `finally`.
 */
export function holdMethod(method: string): {
  handler: (route: Route) => Promise<void>;
  release: () => void;
} {
  let release = () => {};
  const released = new Promise<void>((done) => {
    release = done;
  });
  const handler = async (route: Route) => {
    if (route.request().method() === method) await released;
    await route.fallback();
  };
  return { handler, release };
}

/**
 * Sends every request `context` makes to the first osn-api to the second,
 * `osnApiEvt`, which takes browser Email Verification API tokens. Musubi's
 * build names one osn-api; this is how one flow signs up against the other.
 * The browser still sees `localhost:4000` (cookies ignore the port either
 * way), and every begin it makes spends the second osn-api's limiter window,
 * which `tools/e2e/tests/flows.test.ts` counts apart for the flows that call
 * this. The route stays for the rest of the flow, as `claimFromOrganiserAddress`
 * explains.
 */
export async function throughEmailVerificationApi(context: BrowserContext): Promise<void> {
  await context.route(`${ORIGINS.osnApi}/**`, (route: Route) =>
    route.continue({
      url: route.request().url().replace(ORIGINS.osnApi, ORIGINS.osnApiEvt),
    }),
  );
}

/**
 * Sends every request `context` makes to cire-api to the stack's second
 * cire-api, `cireApiKeyOnly`, which holds a Stripe key and no Connect webhook
 * secret: a deployment that must offer guests no money gift. The guest site
 * names one cire-api; this is how a flow reaches the other. Playwright fires
 * `request` before the route runs, so a `request` listener reads the address the
 * page asked for, on `ORIGINS.cireApi`. Once the route has run, the request and
 * its response read at the second server's URL, so the flow waits on
 * `ORIGINS.cireApiKeyOnly` and its request lines read `cire-api-key-only`. The
 * guest site's server render still reads the first cire-api. Every claim spends
 * the second server's limiter window, which `tools/e2e/tests/flows.test.ts`
 * counts apart for the flows that call this. The route stays for the rest of the
 * flow, as `claimFromOrganiserAddress` explains; it does not chain with that
 * one, so a flow calls one or the other.
 */
export async function throughKeyOnlyCireApi(context: BrowserContext): Promise<void> {
  await context.route(`${ORIGINS.cireApi}/**`, (route: Route) =>
    route.continue({
      url: route.request().url().replace(ORIGINS.cireApi, ORIGINS.cireApiKeyOnly),
    }),
  );
}

/**
 * The value a browser with the Email Verification API would put in the
 * sign-up form's hidden field: a token the issuer stand-in signs for `email`,
 * bound to `nonce` and to Musubi's origin (`src/issuer.ts`).
 */
export async function emailVerificationTokenFor(email: string, nonce: string): Promise<string> {
  const response = await fetch(`${ORIGINS.issuer}/__e2e/evt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, nonce, aud: ORIGINS.musubi }),
  });
  if (!response.ok) throw new Error(`issuer stand-in answered ${response.status}`);
  return ((await response.json()) as { token: string }).token;
}

/** How many sign-up links have reached `email` so far, without waiting for one. */
export async function signUpLinksTo(email: string): Promise<number> {
  const response = await fetch(`${ORIGINS.mail}/__e2e/mail?to=${encodeURIComponent(email)}`);
  const messages = (await response.json()) as Array<{ text: string }>;
  return messages.filter((m) => LINK_RE.test(m.text)).length;
}

/** A cookie in `context` by name, or undefined. */
export async function cookieNamed(context: BrowserContext, url: string, name: string) {
  return (await context.cookies(url)).find((c) => c.name === name);
}

/**
 * The code an authenticator app shows for `secret` (the base32 setup key) at
 * the suite clock's now, which is the servers' now: RFC 6238 with SHA-1, six
 * digits and a 30-second step, as `@shared/crypto/totp` verifies it.
 *
 * `stepsAhead` moves it that many steps on. osn-api refuses a code from a step
 * the account has already spent, and accepts one step either side of its own,
 * so a second code within the same 30 seconds is the next step's.
 */
export function totpCode(secret: string, stepsAhead = 0): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.replace(/[\s=]/g, "").toUpperCase()]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(suiteNow() / 30_000) + stepsAhead));
  const mac = createHmac("sha1", key).update(counter).digest();
  const at = mac[mac.length - 1]! & 0xf;
  const value = (mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000;
  return value.toString().padStart(6, "0");
}

/**
 * True when a row timestamp (unix seconds) was written on the suite clock: at
 * or after its start, within the hour a run takes. A server that missed the
 * clock preload writes the real date and fails this whatever day it runs.
 */
export function onSuiteClock(unixSeconds: number | undefined): boolean {
  const start = Math.floor(CLOCK_T0 / 1000);
  return unixSeconds !== undefined && unixSeconds >= start && unixSeconds < start + 3600;
}

/**
 * Which of the gift list's private strings (`CIRE_GIFT_LIST`: every gift title,
 * the couple's headline, their message, the gift section's intro, and the cash
 * fund's name and words) `text` holds, comma-joined, or `"none"`. Read off a
 * page's HTML or an API body: what a visitor without a claim must never receive.
 */
export function giftListTextIn(text: string): string {
  const secret = [
    ...CIRE_GIFT_LIST.gifts,
    CIRE_GIFT_LIST.headline,
    CIRE_GIFT_LIST.message,
    CIRE_GIFT_LIST.intro,
    CIRE_GIFT_LIST.fund.title,
    CIRE_GIFT_LIST.fund.description,
  ];
  return secret.filter((s) => text.includes(s)).join(", ") || "none";
}

/**
 * Modules of the guest site's gift list, by the path the stack's `astro dev`
 * serves each at: one request per source module.
 *
 * `band` and `display` are the invitation's gift band and the helpers it shows
 * the list with. The band's island loads both only once the summary read finds
 * a list, so a guest of a wedding without one requests neither. `client`
 * holds the claim, release and money calls, which only the gift list's own
 * page imports: no invitation requests it.
 */
export const GIFT_LIST_MODULES = {
  band: "/src/components/gift-registry/GiftRegistryTeaser.tsx",
  display: "/src/lib/gift-registry-display.ts",
  client: "/src/lib/gift-registry.ts",
} as const;

/**
 * Every path `page` requests from the guest site from now on, in order, with
 * no query string (`astro dev` adds `?t=` to a module it has reloaded).
 *
 * A `?url` request is left out: `astro dev` links every stylesheet a page's
 * modules can name, and answers this one with a script holding the file's
 * address, which no browser applies. The built site has no such request.
 */
export function guestSitePaths(page: Page): readonly string[] {
  const paths: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === ORIGINS.cireInvites && url.search !== "?url") paths.push(url.pathname);
  });
  return paths;
}

async function holdSessionUntilWeddingsRefused(page: Page): Promise<() => Promise<void>> {
  const refused = page.waitForResponse(
    (response) =>
      response.url() === `${ORIGINS.cireApi}/api/organiser/weddings` && response.status() === 401,
  );
  await page.route(
    (url) => url.origin === ORIGINS.cireApi && url.pathname.endsWith("/session"),
    async (route) => {
      await refused;
      await route.fallback().catch(() => undefined);
    },
    { times: 1 },
  );
  return async () => {
    await refused;
  };
}

/**
 * Signs `page`'s context in to the cire organiser portal as the dev profile,
 * which owns every `CIRE_ORGANISER` wedding, and leaves the page on the
 * portal's wedding list, or at `landsAt`.
 *
 * osn-api's `/dev/login` mints the OSN session, since no passkey can be enrolled
 * for an account a seed wrote. Everything after it is the real sign-in: the
 * portal's "Continue with Musubi", cire-api's OIDC start leg, osn-api's
 * `/authorize`, which hands the first-party portal a code with no screen, and
 * cire-api's callback, which exchanges it and sets `cire_org_session`.
 *
 * With `{ arriveAt }`, the portal root with a query the portal reads and drops
 * (`/?name=…`), the page first opens that address signed out, as a link from
 * elsewhere would, and the sign-in starts from the `/login/?returnTo=` the
 * portal sends it to. It checks that `returnTo` is that address; the callback
 * lands on it, and the portal leaves it for the wedding list, or for `landsAt`
 * where that address opens something else.
 *
 * With `"login-page"`, the page already sits on the portal's `/login/`, as
 * `declineCireHostSignIn` leaves it, and the sign-in starts there with no
 * navigation, so whatever that page holds is what the sign-in resumes from.
 *
 * Each call spends two of cire-api's OIDC redirect legs (15 a minute per
 * address), one `/dev/login` (10) and one osn-api `/authorize` (20);
 * `tests/flows.test.ts` caps how many flows may call it.
 */
export async function signInToCireHost(
  flow: Flow,
  page: Page,
  from?: { readonly arriveAt: string; readonly landsAt?: string } | "login-page",
): Promise<void> {
  const { arriveAt, landsAt = "/#/weddings" } = typeof from === "object" ? from : {};
  const authorizePages: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && frame.url().startsWith(`${ORIGINS.musubi}/authorize`)) {
      authorizePages.push(frame.url());
    }
  });

  await flow.step("organiser: get an OSN session from /dev/login", async () => {
    const url = `${ORIGINS.osnApi}/dev/login/form`;
    const response = await page.context().request.post(url, { form: { secret: DEV_LOGIN_SECRET } });
    flow.recordRequest("POST", url, response.status());
    expect(response.status(), "dev login").toBe(200);
  });

  const sessionsBefore = organiserSessions();
  const returnTo = await flow.step("organiser: sign in to the portal with Musubi", async () => {
    let carried: string | null = null;
    if (from === "login-page") {
      const here = new URL(page.url());
      expect(here.origin + here.pathname, "already on the portal's sign-in page").toBe(
        `${ORIGINS.cireHost}/login/`,
      );
    } else if (arriveAt === undefined) {
      await page.goto(`${ORIGINS.cireHost}/login/`);
    } else {
      const untilRefused = await holdSessionUntilWeddingsRefused(page);
      await page.goto(`${ORIGINS.cireHost}${arriveAt}`);
      await untilRefused();
      await page.waitForURL((url) => url.origin === ORIGINS.cireHost && url.pathname === "/login/");
      carried = new URL(page.url()).searchParams.get("returnTo");
    }
    await page.getByRole("button", { name: "Continue with Musubi" }).click();
    await expect(page).toHaveURL(`${ORIGINS.cireHost}${landsAt}`);
    return carried;
  });
  if (arriveAt !== undefined) {
    flow.check(
      "organiser: signed out, the portal sends the address on to sign-in",
      arriveAt,
      returnTo ?? "no returnTo",
    );
  }

  flow.check("organiser: Musubi /authorize page not shown", 0, authorizePages.length);
  const cookie = await cookieNamed(page.context(), ORIGINS.cireApi, "cire_org_session");
  flow.check("organiser: cire_org_session set by cire-api", true, cookie !== undefined);
  flow.check("organiser: cire_org_session is HttpOnly", true, cookie?.httpOnly ?? false);
  flow.check(
    "organiser: one organiser_sessions row added for the dev profile",
    1,
    organiserSessions() - sessionsBefore,
  );
}

/**
 * Starts the cire organiser portal's sign-in signed out, from the portal root,
 * and cancels it on Musubi's sign-in form, leaving `page` on the portal's
 * `/login/` with the notice the decline brings. Resolves to a counter of the
 * cire-api OIDC legs routed from `CIRE_DECLINE_ADDRESS` so far.
 *
 * It must run before the context holds an OSN session: with one, osn-api's
 * `/authorize` hands the first-party portal a code with no screen, and there
 * is nothing to cancel. The flow then signs in from the page this leaves, with
 * `"login-page"` as the sign-in fixture's third argument.
 *
 * cire-api's two legs and osn-api's `/authorize`, `/authorize/decline` and the
 * form's own calls go from `CIRE_DECLINE_ADDRESS`; the routes stay for the
 * rest of the flow, so its later sign-in spends that address as well. Musubi's
 * signed-out form starts a conditional passkey request as it settles; the step
 * waits for its answer before Cancel, so the line is in the record on every
 * run. Needs `test.use({ turnstile: true })`.
 */
export async function declineCireHostSignIn(
  flow: Flow,
  page: Page,
): Promise<{ readonly sent: () => number }> {
  const context = page.context();
  const legs = await routeOidcLegsFrom(context, ORIGINS.cireApi, CIRE_DECLINE_ADDRESS);
  await callOsnApiFrom(context, CIRE_DECLINE_ADDRESS);
  const sessionsBefore = allOrganiserSessions();

  const returnTo = await flow.step("organiser, signed out, opens the portal root", async () => {
    const untilRefused = await holdSessionUntilWeddingsRefused(page);
    await page.goto(`${ORIGINS.cireHost}/`);
    await untilRefused();
    await page.waitForURL((url) => url.origin === ORIGINS.cireHost && url.pathname === "/login/");
    return new URL(page.url()).searchParams.get("returnTo");
  });
  flow.check("decline: the portal sends the root on to sign-in", "/", returnTo ?? "no returnTo");

  await flow.step("decline: Continue with Musubi, then Cancel on Musubi's form", async () => {
    const passkeyBegin = page.waitForResponse(
      (response) =>
        response.url() === `${ORIGINS.osnApi}/login/passkey/begin` &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Continue with Musubi" }).click();
    await page.waitForURL((url) => url.href.startsWith(`${ORIGINS.musubi}/authorize`));
    await passkeyBegin;
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
  });

  const notice = page.getByRole("alert");
  await flow.step("decline: back on the portal's sign-in page with the notice", async () => {
    await page.waitForURL((url) => url.origin === ORIGINS.cireHost && url.pathname === "/login/");
    await expect(notice).toBeVisible();
  });
  flow.check(
    "decline: the sign-in page says the sign-in was cancelled",
    "Error: Sign-in was cancelled. Nothing was shared with Cire.",
    ((await notice.textContent()) ?? "").trim(),
  );
  const landed = new URL(page.url());
  flow.check(
    "decline: the notice's marker is gone from the address",
    false,
    landed.searchParams.has("auth_error"),
  );
  flow.check(
    "decline: the root carries no page to resume",
    false,
    landed.searchParams.has("returnTo"),
  );
  flow.check(
    "decline: Musubi's form asked for a passkey",
    true,
    flow.saw("POST osn-api /login/passkey/begin 200"),
  );
  flow.check(
    "decline: the decline was taken",
    true,
    flow.saw("POST osn-api /authorize/decline 200"),
  );
  flow.check("decline: cire-api's two legs went from the decline address", 2, legs.sent());
  const cookie = await cookieNamed(context, ORIGINS.cireApi, "cire_org_session");
  flow.check("decline: no cire_org_session set", false, cookie !== undefined);
  flow.check(
    "decline: no organiser_sessions row added",
    0,
    allOrganiserSessions() - sessionsBefore,
  );
  return legs;
}

/**
 * Signs `page`'s context in to Musubi as the dev profile and opens Musubi at
 * `path`. Resolves to the access token Musubi holds, for API calls the flow
 * makes as the same profile.
 *
 * osn-api's `/dev/login/form` leaves the session cookie, and the marker cookie
 * Musubi reads, in the context's jar; Musubi then trades the cookie for a token
 * through a credentialed `POST /token` on load, the one call this reads the
 * token from. Only the first page load does that, so a flow that keeps its token
 * valid navigates inside the app afterwards.
 *
 * Each call spends one `/dev/login` (10 a minute per address);
 * `tests/flows.test.ts` counts the calls.
 */
export async function signInToMusubiAsDev(flow: Flow, page: Page, path: string): Promise<string> {
  await devLogin(flow, page);

  return flow.step("owner: open Musubi signed in", async () => {
    const tokenUrl = `${ORIGINS.osnApi}/token`;
    const grant = page.waitForResponse(
      (response) =>
        response.url() === tokenUrl && response.request().method() === "POST" && response.ok(),
    );
    await page.goto(`${ORIGINS.musubi}${path}`);
    const body = (await (await grant).json()) as { access_token?: string };
    await expect(page.getByRole("button", { name: `@${MUSUBI_ORG.owner.handle}` })).toBeVisible();
    expect(body.access_token, "access token from POST /token").toBeTruthy();
    return body.access_token ?? "";
  });
}

/**
 * Signs `page`'s context in as the dev profile, as `signInToMusubiAsDev` does,
 * but never loads Musubi's app: `page` opens an empty document at Musubi's
 * origin and makes the app's credentialed `POST /token` itself. Resolves to the
 * access token, for API calls the flow makes as the dev profile; `page` stays
 * at Musubi's origin, for the passkey ceremonies.
 *
 * Musubi lists the account's profiles on every signed-in page load, and
 * osn-api takes 10 lists a minute per address, one window shared by the whole
 * run; a flow that drives osn-api alone spends none of them this way.
 *
 * Each call spends one `/dev/login`, counted with `signInToMusubiAsDev`'s in
 * `tests/flows.test.ts`.
 */
export async function signInToMusubiAsDevWithoutApp(flow: Flow, page: Page): Promise<string> {
  await devLogin(flow, page);

  return flow.step("owner: take a token at Musubi's origin, without the app", async () => {
    const empty = `${ORIGINS.musubi}/e2e-empty`;
    await page.route(empty, (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><title>empty</title>" }),
    );
    await page.context().grantPermissions(["local-network-access"], { origin: ORIGINS.musubi });
    await page.goto(empty);
    const token = await page.evaluate(async (api) => {
      const response = await fetch(`${api}/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        credentials: "include",
        body: new URLSearchParams({ grant_type: "refresh_token" }).toString(),
      });
      if (!response.ok) return "";
      return ((await response.json()) as { access_token?: string }).access_token ?? "";
    }, ORIGINS.osnApi);
    expect(token, "access token from POST /token").toBeTruthy();
    return token;
  });
}

async function devLogin(flow: Flow, page: Page): Promise<void> {
  await flow.step("owner: get an OSN session from /dev/login", async () => {
    const url = `${ORIGINS.osnApi}/dev/login/form`;
    const response = await page.context().request.post(url, { form: { secret: DEV_LOGIN_SECRET } });
    flow.recordRequest("POST", url, response.status());
    expect(response.status(), "dev login").toBe(200);
  });
}

function allOrganiserSessions(): number {
  const row = queryOne<{ n: number }>(
    DB_FILES.cire,
    "SELECT count(*) AS n FROM organiser_sessions",
  );
  return row?.n ?? 0;
}

function organiserSessions(): number {
  const row = queryOne<{ n: number }>(
    DB_FILES.cire,
    "SELECT count(*) AS n FROM organiser_sessions WHERE osn_profile_id = ?",
    CIRE_ORGANISER.profileId,
  );
  return row?.n ?? 0;
}

/**
 * Signs in to Pulse through OSN, which lands a new account on Pulse's
 * first-run onboarding at `/welcome`. With `onboarding` "skip" it presses
 * "Skip for now" there and ends on `/`, and pulse-api writes no onboarding row. With
 * "stay" it checks the page is on `/welcome` and leaves it there, so the
 * caller can walk the steps (`walkPulseOnboarding` in `pulse-onboarding.ts`).
 */
export async function signInToPulse(
  flow: Flow,
  page: Page,
  who: string,
  onboarding: "skip" | "stay" = "skip",
): Promise<void> {
  const authorizePages: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && frame.url().startsWith(`${ORIGINS.musubi}/authorize`)) {
      authorizePages.push(frame.url());
    }
  });

  await flow.step(`${who}: sign in to Pulse with Musubi`, async () => {
    await page.goto(ORIGINS.pulseWeb);
    await page.getByRole("button", { name: "Continue with musubi" }).click();
  });

  if (onboarding === "skip") {
    await flow.step(`${who}: finish onboarding`, async () => {
      await expect(page).toHaveURL(`${ORIGINS.pulseWeb}/welcome`);
      await page.getByRole("button", { name: "Skip for now" }).click();
      await expect(page).toHaveURL(`${ORIGINS.pulseWeb}/`);
    });
  } else {
    await flow.step(`${who}: land on /welcome`, async () => {
      await expect(page).toHaveURL(`${ORIGINS.pulseWeb}/welcome`);
    });
  }

  flow.check(`${who}: Musubi /authorize page not shown`, 0, authorizePages.length);
  flow.check(`${who}: /authorize/context reads`, 0, flow.count("GET osn-api /authorize/context "));
  const cookie = await cookieNamed(page.context(), ORIGINS.pulseApi, "pulse_web_session");
  flow.check(`${who}: pulse_web_session set by pulse-api`, true, cookie !== undefined);
  flow.check(`${who}: pulse_web_session is HttpOnly`, true, cookie?.httpOnly ?? false);
}
