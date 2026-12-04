/**
 * What a log line may say about a failure: the class of each error on its
 * chain and the first code-shaped `code` among them. Never a message: an
 * error's text can carry a bound value, a body field or a database's own
 * wording, and none of that belongs in a log line.
 */
export type ErrorClasses = {
  /** Each error's `name`, outermost first, joined by ` > `. */
  readonly error_class: string;
  /** The first upper-case `code` on the chain, such as `SQLITE_BUSY`. */
  readonly error_code?: string;
};

/** Deep enough for a route's wrapper, drizzle's error and the driver's. */
const MAX_DEPTH = 8;
/** A class name. Anything else is logged as `?`, so a `name` cannot carry text. */
const CLASS_NAME = /^[A-Za-z_$][\w$]{0,63}$/;
/** A driver or system code (`SQLITE_BUSY`, `ECONNRESET`); anything else is skipped. */
const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * Names `error` for a log line. Reads by shape, not `instanceof`, follows
 * `cause` and the errors and defects of an Effect `Cause`'s `reasons`, visits
 * each object once and stops at {@link MAX_DEPTH}, so a chain that loops back
 * on itself still ends.
 */
export function errorClasses(error: unknown): ErrorClasses {
  const names: string[] = [];
  const seen = new Set<object>();
  let code: string | undefined;

  const visit = (node: unknown, depth: number): void => {
    if (depth >= MAX_DEPTH || typeof node !== "object" || node === null || seen.has(node)) return;
    seen.add(node);
    if ("name" in node && typeof node.name === "string") {
      names.push(CLASS_NAME.test(node.name) ? node.name : "?");
    }
    if (code === undefined && "code" in node && typeof node.code === "string") {
      if (CODE.test(node.code)) code = node.code;
    }
    if ("cause" in node) visit(node.cause, depth + 1);
    if ("reasons" in node && Array.isArray(node.reasons)) {
      for (const reason of node.reasons) {
        if (typeof reason !== "object" || reason === null) continue;
        if ("error" in reason) visit(reason.error, depth + 1);
        if ("defect" in reason) visit(reason.defect, depth + 1);
      }
    }
  };
  visit(error, 0);

  const error_class = names.length > 0 ? names.join(" > ") : typeof error;
  return code === undefined ? { error_class } : { error_class, error_code: code };
}
