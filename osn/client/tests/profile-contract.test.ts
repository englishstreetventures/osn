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
