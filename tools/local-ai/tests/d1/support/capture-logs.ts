const METHODS = ["debug", "error", "group", "groupCollapsed", "info", "log", "warn"] as const;

/** What `run` came to, with everything this process wrote to its console meanwhile, less the colours. */
export async function captureLogs<Answer>(
  run: () => Promise<Answer>,
): Promise<{ readonly answer: Answer; readonly logs: string }> {
  const written: string[] = [];
  const held = METHODS.map((method) => [method, console[method]] as const);
  for (const method of METHODS) {
    console[method] = (...parts: readonly unknown[]) => {
      written.push(
        parts.map((part) => (typeof part === "string" ? part : Bun.inspect(part))).join(" "),
      );
    };
  }
  try {
    const answer = await run();
    return { answer, logs: Bun.stripANSI(written.join("\n")) };
  } finally {
    for (const [method, write] of held) console[method] = write;
  }
}
