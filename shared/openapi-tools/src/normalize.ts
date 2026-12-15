/**
 * One node of the OpenAPI document as it sits in memory: the JSON value space,
 * plus `undefined` for a key `JSON.stringify` will drop on the way out.
 *
 * The document arrives from `JSON.parse` of the app's own `/openapi/json`, so
 * nothing outside this set can be in it — which is what lets {@link sortKeys}
 * promise a real type instead of handing `unknown` back to its caller.
 */
export type JsonNode =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly JsonNode[]
  | { readonly [key: string]: JsonNode };

/**
 * An object node of that same document, spelled mutably: every fix below
 * rewrites the parsed document in place rather than rebuilding it, so they all
 * take the writable twin of {@link JsonNode}'s object member.
 */
export type Doc = { [key: string]: JsonNode };

const isSchema = (value: unknown): value is Doc =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function asJsonScalar(value: unknown): string | number | boolean | null | undefined {
  if (value === null || value === undefined) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  throw new Error(
    `OpenAPI document holds a ${typeof value}, which JSON cannot represent — ` +
      "the plugin's output is expected to be plain parsed JSON.",
  );
}

export function sortKeys(value: unknown): JsonNode {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, JsonNode> = {};
    for (const key of Object.keys(value as Doc).toSorted()) {
      sorted[key] = sortKeys((value as Doc)[key]);
    }
    return sorted;
  }
  return asJsonScalar(value);
}

export function stripVoidContent(doc: Doc): Doc {
  const paths = doc["paths"];
  if (paths === null || typeof paths !== "object") return doc;
  for (const operations of Object.values(paths as Doc)) {
    if (operations === null || typeof operations !== "object") continue;
    for (const operation of Object.values(operations as Doc)) {
      if (operation === null || typeof operation !== "object") continue;
      const responses = (operation as Doc)["responses"];
      if (responses === null || typeof responses !== "object") continue;
      for (const response of Object.values(responses as Doc)) {
        if (response === null || typeof response !== "object") continue;
        const holder = response as Doc;
        const content = holder["content"];
        if (content === null || typeof content !== "object") continue;
        const keys = Object.keys(content as Doc);
        if (keys.length > 0 && keys.every((key) => !key.includes("/"))) {
          delete holder["content"];
        }
      }
    }
  }
  return doc;
}

export function stripRedundantNullable(node: unknown): void {
  if (Array.isArray(node)) {
    for (const child of node) stripRedundantNullable(child);
    return;
  }
  if (node === null || typeof node !== "object") return;
  const schema = node as Doc;
  if (schema["nullable"] === true) {
    const anyOf = schema["anyOf"];
    const type = schema["type"];
    const expressesNull =
      (Array.isArray(anyOf) &&
        anyOf.some((member) => isSchema(member) && member["type"] === "null")) ||
      (Array.isArray(type) && type.includes("null"));
    if (expressesNull) delete schema["nullable"];
  }
  for (const child of Object.values(schema)) stripRedundantNullable(child);
}

export function collapseNullUnions(node: unknown, unhandled: string[], path = "#"): void {
  if (Array.isArray(node)) {
    for (const [index, child] of node.entries()) {
      collapseNullUnions(child, unhandled, `${path}/${index}`);
    }
    return;
  }
  if (node === null || typeof node !== "object") return;

  for (const [key, child] of Object.entries(node as Doc)) {
    collapseNullUnions(child, unhandled, `${path}/${key}`);
  }

  const schema = node as Doc;
  const anyOf = schema["anyOf"];
  if (!Array.isArray(anyOf)) return;

  const isNullMember = (value: unknown) =>
    isSchema(value) && value["type"] === "null" && Object.keys(value).length === 1;

  if (!anyOf.some(isNullMember)) return;

  let members = anyOf.filter((member) => !isNullMember(member));
  const [only] = members;
  if (
    members.length === 1 &&
    isSchema(only) &&
    Array.isArray(only["anyOf"]) &&
    Object.keys(only).length === 1
  ) {
    members = only["anyOf"];
  }

  const rest = Object.fromEntries(Object.entries(schema).filter(([key]) => key !== "anyOf"));
  const replace = (replacement: Doc) => {
    for (const key of Object.keys(schema)) delete schema[key];
    Object.assign(schema, rest, replacement);
  };

  if (
    members.length > 0 &&
    members.every((member) => isSchema(member) && member["const"] !== undefined)
  ) {
    const first = members[0] as Doc;
    replace({
      type: [first["type"] ?? "string", "null"],
      enum: members.map((member) => (member as Doc)["const"]),
    });
    return;
  }

  const [single] = members;
  if (members.length === 1 && isSchema(single) && typeof single["type"] === "string") {
    replace({ ...single, type: [single["type"], "null"] });
    return;
  }

  unhandled.push(path);
}

export function resolveBareRefs(doc: Doc): void {
  const components = doc["components"];
  const schemas =
    components !== null && typeof components === "object"
      ? (components as Doc)["schemas"]
      : undefined;
  const known = new Set(
    schemas !== null && typeof schemas === "object" ? Object.keys(schemas as Doc) : [],
  );

  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const schema = node as Doc;
    const ref = schema["$ref"];
    if (typeof ref === "string" && !ref.startsWith("#/")) {
      if (!known.has(ref)) {
        throw new Error(
          `$ref "${ref}" matches no entry in components/schemas — ` +
            `register it with \`.model({ ${ref}: … })\` on the route's Elysia instance.`,
        );
      }
      schema["$ref"] = `#/components/schemas/${ref}`;
    }
    for (const child of Object.values(schema)) walk(child);
  };
  walk(doc);
}

export function stripComponentIds(doc: Doc): void {
  const components = doc["components"];
  if (components === null || typeof components !== "object") return;
  const schemas = (components as Doc)["schemas"];
  if (schemas === null || typeof schemas !== "object") return;
  for (const schema of Object.values(schemas as Doc)) {
    if (schema === null || typeof schema !== "object") continue;
    delete (schema as Doc)["$id"];
  }
}

export function excludePaths(doc: Doc, patterns: readonly (string | RegExp)[]): void {
  const paths = doc["paths"];
  if (paths === null || typeof paths !== "object") return;
  for (const path of Object.keys(paths as Doc)) {
    const excluded = patterns.some((pattern) =>
      typeof pattern === "string" ? pattern === path : pattern.test(path),
    );
    if (excluded) delete (paths as Doc)[path];
  }
}

export interface NormalizedDocument {
  /** The serialised document, key-sorted and newline-terminated. */
  output: string;
  /**
   * JSON Pointers to null unions left untouched because their shape isn't one
   * of the handled ones. Non-empty means a new route shape needs a branch in
   * {@link collapseNullUnions} — the caller should print these, loudly.
   */
  unhandledNullUnions: string[];
}

const NAME_MAPS = new Set(["properties", "patternProperties"]);

/**
 * Removes the `~`-prefixed keys Elysia 2 leaves on TypeBox schemas (`~elyTyp`).
 * They are not OpenAPI (an extension must start `x-`), so a generator either
 * warns on them or reads them as schema. The keys of a `properties` or
 * `patternProperties` map are names, not keywords, and stay.
 */
export function stripElysiaKeys(node: unknown, names = false): void {
  if (Array.isArray(node)) {
    for (const item of node) stripElysiaKeys(item);
    return;
  }
  if (!isSchema(node)) return;
  for (const key of Object.keys(node)) {
    if (!names && key.startsWith("~")) {
      delete node[key];
      continue;
    }
    stripElysiaKeys(node[key], !names && NAME_MAPS.has(key));
  }
}

/**
 * Runs every fix in the order they depend on, then serialises. Mutates `doc`.
 */
export function normalizeOpenApiDocument(doc: Doc): NormalizedDocument {
  stripElysiaKeys(doc);
  resolveBareRefs(doc);
  stripComponentIds(doc);

  stripRedundantNullable(doc);
  const unhandledNullUnions: string[] = [];
  collapseNullUnions(doc, unhandledNullUnions);

  return {
    output: `${JSON.stringify(sortKeys(stripVoidContent(doc)), null, 2)}\n`,
    unhandledNullUnions,
  };
}
