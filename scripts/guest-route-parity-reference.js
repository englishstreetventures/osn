#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** Whether the Worker's own request to cire-api carried a user agent: `present` or `absent`. */
export const WORKER_UA_HEADER = "x-parity-worker-ua";

/** The run's relay token, without which the relay serves nothing. */
export const RELAY_TOKEN_HEADER = "x-parity-relay-token";

/**
 * The function Miniflare hands every outbound request of the Worker to. A
 * request whose origin is exactly `apiOrigin` goes to the relay; any other
 * goes where it was sent. Miniflare's request comes from its own undici,
 * which Node's fetch does not take as a request, so it is rebuilt from its
 * URL, method, headers and body, the body streamed (`duplex: "half"`).
 */
export function makeForward({ apiOrigin, relayPort, token, fetchImpl }) {
  return (request) => {
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    const init = {
      method: request.method,
      headers,
      body: request.body,
      duplex: "half",
      redirect: "manual",
    };
    if (url.origin !== apiOrigin) return fetchImpl(request.url, init);
    headers.set(WORKER_UA_HEADER, request.headers.has("user-agent") ? "present" : "absent");
    headers.set(RELAY_TOKEN_HEADER, token);
    return fetchImpl(`http://127.0.0.1:${relayPort}${url.pathname}${url.search}`, init);
  };
}

function oneLine(error) {
  const messages = [];
  let at = error;
  while (at !== undefined && at !== null && messages.length < 4) {
    messages.push(at instanceof Error ? at.message : String(at));
    at = at instanceof Error ? at.cause : undefined;
  }
  return messages
    .join(": ")
    .replaceAll(/\s*\n\s*/g, " ")
    .trim();
}

function describeEvent(event) {
  if (event instanceof Error) return oneLine(event);
  const what = [event?.source, event?.reason].filter((part) => typeof part === "string");
  const cause = event?.cause === undefined ? "" : ` (${oneLine(event.cause)})`;
  return `${what.join(": ")}${cause}`;
}

function fail(code, message) {
  process.stderr.write(`guest-route-parity-reference: ${message}\n`);
  process.exit(code);
}

const USAGE =
  "usage: guest-route-parity-reference.js --port <n> --relay-port <n> --api-origin <origin> --persist <dir> --env-file <file> [--config <wrangler.json>], with PARITY_RELAY_TOKEN set";

async function main(args) {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      strict: true,
      options: {
        config: { type: "string", default: "dist/server/wrangler.json" },
        port: { type: "string" },
        "relay-port": { type: "string" },
        "api-origin": { type: "string" },
        persist: { type: "string" },
        "env-file": { type: "string" },
      },
    }));
  } catch (error) {
    fail(2, `${oneLine(error)}; ${USAGE}`);
  }
  const port = Number(values.port);
  const relayPort = Number(values["relay-port"]);
  const apiOrigin = values["api-origin"] ?? "";
  const token = process.env.PARITY_RELAY_TOKEN ?? "";
  const given = [apiOrigin, values.persist ?? "", values["env-file"] ?? "", token];
  if (!Number.isInteger(port) || !Number.isInteger(relayPort) || given.includes("")) {
    fail(2, USAGE);
  }

  let wrangler;
  try {
    wrangler = createRequire(join(process.cwd(), "package.json"))("wrangler");
  } catch (error) {
    fail(3, `cannot load wrangler from ${process.cwd()}: ${oneLine(error)}`);
  }

  let worker;
  try {
    worker = await wrangler.unstable_startWorker({
      config: values.config,
      envFiles: [values["env-file"]],
      dev: {
        server: { hostname: "127.0.0.1", port },
        origin: { hostname: `127.0.0.1:${port}` },
        persist: values.persist,
        inspector: false,
        remote: false,
        watch: false,
        logLevel: "warn",
        registry: undefined,
        outboundService: makeForward({
          apiOrigin,
          relayPort,
          token,
          fetchImpl: (url, init) => globalThis.fetch(url, init),
        }),
      },
    });
  } catch (error) {
    fail(3, `wrangler refused to start: ${oneLine(error)}`);
  }

  let ready = false;
  worker.raw.on("error", (event) => {
    if (!ready) fail(3, `wrangler failed while starting: ${describeEvent(event)}`);
    process.stderr.write(`guest-route-parity-reference: wrangler: ${describeEvent(event)}\n`);
  });
  try {
    await worker.ready;
  } catch (error) {
    fail(3, `wrangler did not become ready: ${oneLine(error)}`);
  }
  ready = true;
}

function startedHere() {
  try {
    const entry = process.argv[1];
    return (
      entry !== undefined && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (startedHere()) await main(process.argv.slice(2));
