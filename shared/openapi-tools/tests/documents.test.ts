import { describe, expect, it } from "vitest";

const documents = ["osn", "pulse"] as const;

const load = async (name: (typeof documents)[number]): Promise<unknown> =>
  (await import(`../../openapi/${name}.json`)).default;

const walk = (
  node: unknown,
  visit: (schema: Record<string, unknown>, path: string) => void,
  path = "#",
): void => {
  if (Array.isArray(node)) {
    node.forEach((child, i) => walk(child, visit, `${path}/${i}`));
    return;
  }
  if (node === null || typeof node !== "object") return;
  const schema = node as Record<string, unknown>;
  visit(schema, path);
  for (const [key, child] of Object.entries(schema)) walk(child, visit, `${path}/${key}`);
};

const collect = (
  doc: unknown,
  predicate: (schema: Record<string, unknown>) => boolean,
): string[] => {
  const hits: string[] = [];
  walk(doc, (schema, path) => {
    if (predicate(schema)) hits.push(path);
  });
  return hits;
};

describe.each(documents)("the committed %s document", (name) => {
  it("carries no OpenAPI 3.0 `nullable` keyword", async () => {
    expect(collect(await load(name), (schema) => schema["nullable"] !== undefined)).toEqual([]);
  });

  it("expresses nullability as a type array, never an `anyOf` null member", async () => {
    expect(
      collect(
        await load(name),
        (schema) =>
          Array.isArray(schema["anyOf"]) &&
          schema["anyOf"].some(
            (member) =>
              member !== null &&
              typeof member === "object" &&
              (member as Record<string, unknown>)["type"] === "null",
          ),
      ),
    ).toEqual([]);
  });

  it("carries no leftover `$id` on a component schema", async () => {
    expect(collect(await load(name), (schema) => schema["$id"] !== undefined)).toEqual([]);
  });

  it("declares an OpenAPI 3.1 version", async () => {
    const doc = (await load(name)) as { openapi?: string };
    expect(doc.openapi).toMatch(/^3\.1\.\d+$/);
  });
});
