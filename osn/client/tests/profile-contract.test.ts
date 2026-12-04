/**
 * The display-name bound `@osn/client` exports against the one osn-api
 * declares on every route that takes a display name, as
 * `shared/openapi/osn.json` (regenerated from the routes, CI failing on any
 * difference) states it. A form that holds a name to the client's number
 * then never sends one the route refuses, nor stops one it would take.
 *
 * Reads a file outside the package, so it runs as the `repo` project
 * (`test:repo`), which turbo reruns when the spec changes.
 */

import { describe, expect, it } from "vitest";

import openapi from "../../../shared/openapi/osn.json";
import { DISPLAY_NAME_MAX_LENGTH } from "../src/index";

interface Schema {
  properties?: Record<string, Schema>;
  maxLength?: number;
}

interface Operation {
  requestBody?: { content: Record<string, { schema: Schema }> };
}

const spec = openapi as unknown as { paths: Record<string, Record<string, Operation>> };

const bodyField = (path: string, method: string, field: string) =>
  spec.paths[path]?.[method]?.requestBody?.content["application/json"]?.schema.properties?.[field];

describe("DISPLAY_NAME_MAX_LENGTH", () => {
  it.each([
    ["/profiles/{profileId}", "patch", "display_name"],
    ["/profiles/create", "post", "display_name"],
    ["/register/begin", "post", "displayName"],
  ])("is the bound %s (%s) declares on %s", (path, method, field) => {
    expect(bodyField(path, method, field)?.maxLength).toBe(DISPLAY_NAME_MAX_LENGTH);
  });
});
