import { Logger } from "effect";

/** One line as the logger got it. */
export interface CapturedLine {
  readonly level: string;
  readonly message: unknown;
  readonly annotations: Record<string, unknown>;
}

/** A logger layer that keeps what it is given, for the code a test gives it to and no other. */
export function capturedLogs() {
  const lines: CapturedLine[] = [];
  const layer = Logger.layer([
    Logger.map(Logger.formatStructured, (line) => {
      lines.push(line);
    }),
  ]);
  const errors = () => lines.filter((line) => line.level === "ERROR");
  return { lines, layer, errors };
}
