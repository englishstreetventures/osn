import { ParseError } from "elysia";

/** A JSON value as `JSON.parse` reads it. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/**
 * A route `parse` for an optional JSON body: an empty body reads as `{}`, as
 * Elysia 1 read it, where Elysia 2's own JSON parser answers 400. Anything
 * else must be JSON, or the request is refused as Elysia refuses it. The
 * route's body schema then validates what this returns.
 */
export async function parseOptionalJson({ request }: { request: Request }): Promise<JsonValue> {
  const text = await request.text();
  if (text.trim() === "") return {};
  try {
    const value: JsonValue = JSON.parse(text);
    return value;
  } catch (error) {
    throw new ParseError(error instanceof Error ? error : undefined);
  }
}
