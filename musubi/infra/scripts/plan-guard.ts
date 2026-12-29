#!/usr/bin/env bun
import { runPlanGuardCli } from "@shared/infra/no-alchemy";

import {
  PRODUCTION_ADOPTED,
  PRODUCTION_DOMAINS,
  PRODUCTION_RESOURCE_KINDS,
} from "../src/declaration";

process.exit(
  runPlanGuardCli({
    stack: "musubi",
    kinds: PRODUCTION_RESOURCE_KINDS,
    declared: PRODUCTION_DOMAINS,
    adopted: PRODUCTION_ADOPTED,
    argv: process.argv.slice(2),
    env: process.env,
    out: (text) => process.stdout.write(text),
  }),
);
