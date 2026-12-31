import { describe, expect, it } from "vitest";

import { buildAppDeps, type BuildParts, type EnvVars } from "../src/build-deps";
import { createInMemoryCoordination } from "../src/lib/coordination/memory";
import { osnLoggerLayer } from "../src/observability";
import { createTestLayer } from "./helpers/db";

const expectedWith = async (env: Partial<EnvVars>, support?: unknown): Promise<boolean> => {
  const built = await buildAppDeps(
    { OSN_ENV: "local", ...env },
    {
      coordination: () => createInMemoryCoordination(),
      dbAndEmailLayer: createTestLayer(),
      observabilityLayer: osnLoggerLayer,
      includeObservabilityPlugin: false,
      support: support as BuildParts["support"],
    },
  );
  return built.deps.supportExpected;
};

describe("whether the app expects the Musubi support Worker", () => {
  it("does where SUPPORT_EXPECTED says so and a deploy dropped the binding", async () => {
    expect(await expectedWith({ SUPPORT_EXPECTED: "true" })).toBe(true);
    expect(await expectedWith({ SUPPORT_EXPECTED: "true" }, null)).toBe(true);
  });

  it("does where the Worker is bound and nothing says so", async () => {
    expect(await expectedWith({}, {})).toBe(true);
  });

  it("does not where there is neither, as on production", async () => {
    expect(await expectedWith({ AI_EXPECTED: "true" })).toBe(false);
  });
});
