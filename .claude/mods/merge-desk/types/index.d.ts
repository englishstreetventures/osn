export type Question = {
  key: string;
  session: string;
  pull: number;
  waiting: readonly number[];
};

export type Shown = {
  session: string;
  bare: string;
  minutesOld: number | null;
  hasStopped: boolean;
  needs: readonly string[];
  question: Question | null;
};

export type Answer = { key: string; verb: "hold" | "bump"; at: number };

declare module "claude-code" {
  interface PluginState {
    "merge-desk": {
      // oxlint-disable anti-slop/no-shape-in-symbol-names -- `Shaped` is the engine's own name for a tagged state value
      shown: Shaped<Shown | null>;
      answer: Shaped<Answer | null>;
      // oxlint-enable anti-slop/no-shape-in-symbol-names
      sent: readonly string[];
      isOpen: boolean;
    };
  }
}
