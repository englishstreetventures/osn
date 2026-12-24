import { describe, expect, it } from "vitest";

import { buildAppDeps, type BuildParts, type EnvVars } from "../src/build-deps";
import { createInMemoryCoordination } from "../src/lib/coordination/memory";
import { osnLoggerLayer } from "../src/observability";
import { createTestLayer } from "./helpers/db";

const expectedWith = async (env: Partial<EnvVars>, ai?: unknown): Promise<boolean> => {
  const built = await buildAppDeps(
    { OSN_ENV: "local", ...env },
    {
      coordination: () => createInMemoryCoordination(),
      dbAndEmailLayer: createTestLayer(),
      observabilityLayer: osnLoggerLayer,
      includeObservabilityPlugin: false,
      ai: ai as BuildParts["ai"],
    },
  );
  return built.deps.aiExpected;
};

describe("whether the app expects the Musubi AI Worker", () => {
  it("does where AI_EXPECTED says so and a deploy dropped the binding", async () => {
    expect(await expectedWith({ AI_EXPECTED: "true" })).toBe(true);
    expect(await expectedWith({ AI_EXPECTED: "true" }, null)).toBe(true);
  });

  it("does where the Worker is bound and nothing says so", async () => {
    expect(await expectedWith({}, {})).toBe(true);
  });

  it("does not where there is neither, as on production", async () => {
    expect(await expectedWith({})).toBe(false);
  });
});
