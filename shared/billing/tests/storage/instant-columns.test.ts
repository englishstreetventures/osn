import { describe, expect, it } from "vitest";

import { createTestStorage } from "../support/db";
import { instantColumns } from "./instant-columns";

instantColumns("bun:sqlite", () => createTestStorage(), { describe, it, expect });
