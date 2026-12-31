/** One span as the Workers trace mirror wrote it: its name and every attribute it set. */
export interface CapturedSpan {
  readonly name: string;
  readonly attributes: Record<string, unknown>;
}

/**
 * A `ctx.tracing` that keeps every span opened on it. The Workers trace mirror
 * hands spans to it as on a deployed Worker: these attributes, and
 * `error.type` for one that failed, are what leaves the process.
 */
export function capturingSpans(): {
  readonly tracing: object;
  readonly spans: readonly CapturedSpan[];
} {
  const spans: CapturedSpan[] = [];
  const tracing = {
    startSpan: (name: string) => {
      const span: CapturedSpan = { name, attributes: {} };
      spans.push(span);
      return {
        isTraced: true,
        setAttribute: (key: string, value: unknown) => {
          span.attributes[key] = value;
        },
        setStatus: () => undefined,
        end: () => undefined,
      };
    },
  };
  return { tracing, spans };
}
