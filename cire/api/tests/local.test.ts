import { beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";

import { jsonBody } from "./test-helpers";

const GUEST_SITE = "http://localhost:4999";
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

async function claimFirstPrintedCode() {
  await using server = Bun.spawn([process.execPath, "--no-env-file", "src/local.ts"], {
    cwd: join(import.meta.dir, ".."),
    env: {
      CIRE_LOCAL_HOSTNAME: "127.0.0.1",
      CIRE_LOCAL_MINTED_CODES: "1",
      PORT: "0",
      WEB_ORIGIN: GUEST_SITE,
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
    timeout: SERVER_LIFETIME_MS,
  });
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
