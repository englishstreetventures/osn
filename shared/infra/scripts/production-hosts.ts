#!/usr/bin/env bun
import { appendFileSync } from "node:fs";

import { productionHostOutputs } from "../src/production-sites";

const lines = [...productionHostOutputs()].map(([key, value]) => `${key}=${value}\n`).join("");
const outputFile = process.env.GITHUB_OUTPUT ?? "";
if (outputFile === "") process.stdout.write(lines);
else appendFileSync(outputFile, lines);
