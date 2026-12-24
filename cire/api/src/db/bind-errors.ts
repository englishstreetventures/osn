const typeOf = (value: unknown): string => {
  if (value === null) return "null";
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return "bytes";
  return Array.isArray(value) ? "array" : typeof value;
};

const plainBindError = (thrown: unknown, values: readonly unknown[]): Error => {
  const refusedType = thrown instanceof Error && thrown.message.startsWith("D1_TYPE_ERROR");
  const name = thrown instanceof Error ? thrown.name : typeof thrown;
  const types = `(types bound, in order: ${values.map(typeOf).join(", ")})`;
  return new Error(
    refusedType
      ? `D1_TYPE_ERROR: a bound value's type is not supported ${types}`
      : `D1 bind failed: ${name} ${types}`,
  );
};

/**
 * `statement`, with a `bind` whose failure names the types bound, in order, and
 * never a value. It keeps neither the text nor the `cause` of the runtime's own
 * error, so a log line or a trace may carry it whole.
 *
 * `bind` returns D1's own bound statement, which is what `batch` needs.
 */
export function withPlainBindErrors(statement: D1PreparedStatement): D1PreparedStatement {
  const bind = (...values: unknown[]): D1PreparedStatement => {
    try {
      return statement.bind(...values);
    } catch (thrown) {
      throw plainBindError(thrown, values);
    }
  };
  // WARNING: D1's statement has private fields, so its methods run on `statement`, never on the proxy.
  return new Proxy(statement, {
    get(target, key) {
      if (key === "bind") return bind;
      const value: unknown = target[key as keyof D1PreparedStatement];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
