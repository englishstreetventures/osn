export type RepoGate =
  | { verdict: "on"; root: string; clone: string | null; seen: string }
  | { verdict: "off"; root: null };

export type GateStatus = "pass" | "fail" | "pending" | "info";

export type Gate = { label: string; status: GateStatus };

export type ChangesetVerdict = "present" | "missing" | "not-needed" | "unknown";

export type Snapshot = {
  root: string;
  branch: string;
  head: string | null;
  statusMark: string | null;
  issue: string | null;
  complexity: string | null;
  hasPlan: boolean;
  gates: Gate[];
  ahead: number | null;
  changedFiles: number | null;
  dirtyFiles: number | null;
  changeset: ChangesetVerdict;
  refreshedAt: number;
};

export type CheckVerdict = "pass" | "fail" | "not-run" | "timed-out" | "could-not-start";

export type CheckRow = { name: string; verdict: CheckVerdict; detail: string | null };

export type Checks = {
  head: string | null;
  statusMark: string | null;
  at: number;
  isRunning: boolean;
  isStale: boolean;
  rows: CheckRow[];
};

export type CiVerdict = "passing" | "failing" | "pending";

export type ReviewVerdict = "approved" | "changes-requested" | "review-required";

export type PrState = "open" | "merged" | "closed";

export type PrView =
  | {
      kind: "found";
      number: number;
      state: PrState;
      ci: CiVerdict;
      review: ReviewVerdict | null;
      threads: string | null;
      url: string;
    }
  | { kind: "none" }
  | { kind: "gh-error"; line: string }
  | { kind: "gh-missing" }
  | { kind: "gh-timed-out" };

declare module "claude-code" {
  interface PluginState {
    "branch-gates": {
      // oxlint-disable anti-slop/no-shape-in-symbol-names -- `Shaped` is the engine's own name for a tagged state value
      repo: Shaped<RepoGate | null>;
      snapshot: Shaped<Snapshot | null>;
      checks: Shaped<Checks | null>;
      pr: Shaped<PrView | null>;
      // oxlint-enable anti-slop/no-shape-in-symbol-names
      fault: string | null;
    };
  }
}
