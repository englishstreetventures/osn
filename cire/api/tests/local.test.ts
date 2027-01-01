import { beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";

import { jsonBody } from "./test-helpers";

const GUEST_SITE = "http://localhost:4999";
const MARKETING_SITE = "http://localhost:4998";
const SERVER_LIFETIME_MS = 20_000;

async function linesUntil(
  stdout: ReadableStream<Uint8Array>,
  wanted: RegExp,
): Promise<{ readonly text: string; readonly match: RegExpExecArray }> {
  let text = "";
  const decoder = new TextDecoder();
  for await (const chunk of stdout) {
    text += Bun.stripANSI(decoder.decode(chunk, { stream: true }));
    const match = wanted.exec(text);
    if (match) return { text, match };
  }
  throw new Error(`src/local.ts stopped before it printed ${wanted}: ${text}`);
}

const startLocal = (env: Readonly<Record<string, string>>) =>
  Bun.spawn([process.execPath, "--no-env-file", "src/local.ts"], {
    cwd: join(import.meta.dir, ".."),
    env: { CIRE_LOCAL_HOSTNAME: "127.0.0.1", PORT: "0", WEB_ORIGIN: GUEST_SITE, ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
    timeout: SERVER_LIFETIME_MS,
  });

async function claimFirstPrintedCode() {
  await using server = startLocal({ CIRE_LOCAL_MINTED_CODES: "1" });
  const { text, match } = await linesUntil(
    server.stdout,
    /dev: claim code (\S+) for (.+) at (\S+)\n/,
  );
  const [, code, household, page] = match;
  const port = /port: (\d+)/.exec(text)?.[1];
  const res = await fetch(`http://127.0.0.1:${port}/api/claim`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: GUEST_SITE },
    body: JSON.stringify({ publicId: code }),
  });
  return { code, household, page, status: res.status, invite: await jsonBody(res) };
}

describe("src/local.ts with CIRE_LOCAL_MINTED_CODES=1", () => {
  let claimed: Awaited<ReturnType<typeof claimFirstPrintedCode>>;

  beforeAll(async () => {
    claimed = await claimFirstPrintedCode();
  }, 2 * SERVER_LIFETIME_MS);

  it("prints each code with its wedding's page on the guest site", () => {
    expect(claimed.page).toBe(`${GUEST_SITE}/minted-simple-codes`);
  });

  it("claims the household's invite with a printed code", () => {
    expect(claimed.status).toBe(200);
    expect(claimed.invite).toMatchObject({
      publicId: claimed.code,
      familyName: claimed.household,
    });
  });
});

async function openSupportForm(env: Readonly<Record<string, string>>) {
  await using support = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) =>
      Response.json(
        request.url.endsWith("/status")
          ? { ok: true, signedOutFull: false }
          : { ok: true, reference: "CS-222222" },
      ),
  });
  await using server = startLocal({
    MARKETING_ORIGIN: MARKETING_SITE,
    SUPPORT_HTTP_URL: `http://127.0.0.1:${support.port}`,
    SUPPORT_OPEN: "true",
    ...env,
  });
  const { match } = await linesUntil(server.stdout, /dev server listening[\s\S]*?port: (\d+)/);
  const open = `http://127.0.0.1:${match[1]}/api/support/open`;
  const headers = { "content-type": "application/json", origin: MARKETING_SITE };
  const read = await fetch(open, { headers });
  const sent = await fetch(open, {
    method: "POST",
    headers,
    body: JSON.stringify({
      from: "signed_out",
      sendKey: "00000000-0000-4000-8000-000000000003",
      text: "Help",
      page: "help",
      replyTo: "someone@example.test",
    }),
  });
  return {
    admitted: sent.headers.get("access-control-allow-origin"),
    read: await jsonBody(read),
    sent: { status: sent.status, body: await jsonBody(sent) },
  };
}

describe("src/local.ts and the support form for someone signed out", () => {
  let noSecret: Awaited<ReturnType<typeof openSupportForm>>;
  let withSecret: Awaited<ReturnType<typeof openSupportForm>>;

  beforeAll(async () => {
    [noSecret, withSecret] = await Promise.all([
      openSupportForm({}),
      openSupportForm({ SUPPORT_TURNSTILE_SECRET_KEY: "support-secret" }),
    ]);
  }, 2 * SERVER_LIFETIME_MS);

  it("opens it to MARKETING_ORIGIN, with no check for a bot", () => {
    expect(noSecret).toEqual({
      admitted: MARKETING_SITE,
      read: { on: true },
      sent: { status: 201, body: { reference: "CS-222222" } },
    });
  });

  it("checks the token where SUPPORT_TURNSTILE_SECRET_KEY is set", () => {
    expect(withSecret).toEqual({
      admitted: MARKETING_SITE,
      read: { on: true },
      sent: { status: 403, body: { error: "turnstile_failed" } },
    });
  });
});
