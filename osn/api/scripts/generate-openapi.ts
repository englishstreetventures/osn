import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { DbLive } from "@osn/db/service";
import { makeLogEmailLive } from "@shared/email";
import { generateOpenApiDocument } from "@shared/openapi-tools";
import { Layer } from "effect";

import { createApp } from "../src/app";
import { buildAppDeps } from "../src/build-deps";
import { createInMemoryCoordination } from "../src/lib/coordination/memory";
import { osnLoggerLayer } from "../src/observability";

const SCRIPT_DIR = fileURLToPath(new URL(".", import.meta.url));
const OUTPUT_PATH = resolve(join(SCRIPT_DIR, "../../../shared/openapi/osn.json"));

const built = await buildAppDeps(
  {},
  {
    coordination: () => createInMemoryCoordination(),
    dbAndEmailLayer: Layer.merge(DbLive, makeLogEmailLive().layer),
    observabilityLayer: osnLoggerLayer,
    includeObservabilityPlugin: false,
  },
);

const app = createApp(built.deps);
await generateOpenApiDocument({
  handle: (request) => app.handle(request),
  outputPath: OUTPUT_PATH,
  excludePaths: [/^\/graph\/internal\//, /^\/organisations\/internal\//, /^\/internal\//],
});

// eslint-disable-next-line no-console -- CLI script output
console.log(`Wrote ${OUTPUT_PATH}`);
