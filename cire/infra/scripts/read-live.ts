#!/usr/bin/env bun
import { runReadLiveCli } from "@shared/infra/no-alchemy";

import { PRODUCTION_ADOPTED } from "../src/declaration";

process.exit(
  await runReadLiveCli({
    adopted: PRODUCTION_ADOPTED,
    argv: process.argv.slice(2),
    env: process.env,
    fetch,
    sleep: (ms) => Bun.sleep(ms),
    out: (text) => process.stdout.write(text),
  }),
);
