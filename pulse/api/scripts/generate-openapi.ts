import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { generateOpenApiDocument } from "@shared/openapi-tools";

import { createApp } from "../src/app";

const SCRIPT_DIR = fileURLToPath(new URL(".", import.meta.url));
const OUTPUT_PATH = resolve(join(SCRIPT_DIR, "../../../shared/openapi/pulse.json"));

const app = createApp();
await generateOpenApiDocument({
  handle: (request) => app.handle(request),
  outputPath: OUTPUT_PATH,
});

// eslint-disable-next-line no-console -- CLI script output
console.log(`Wrote ${OUTPUT_PATH}`);
