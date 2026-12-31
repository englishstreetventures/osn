# @tools/merge-desk

## 1.2.1

### Patch Changes

- 2abc668: The desk takes .local-support, the local support Worker's database, for a generated folder and does not archive it.

## 1.2.0

### Minor Changes

- e05c006: The desk names flaky-test fixes on its board, and the heavy test queue lets their runs go before ordinary ones, after the fix for a red `main` and the pull request with the merge turn. It names the sessions it started for a flaky test, and the worktree of each open pull request that closes an issue it opened or commented on for one.

## 1.1.0

### Minor Changes

- d8d1236: The desk clears up more by itself, and sooner. A merged worktree goes 12 hours after its last use, even while the session that used it works on something else. A subagent's worktree goes too, once nothing uses it and GitHub holds its commits. Review reports and pull-request bodies left in a merged worktree are archived, and the worktree goes. Screenshots and test output go with their worktree. Once a day the desk deletes screenshot folders in `main/` untouched for 14 days, entries of the shared temporary folder untouched for 7 days, and its own archives after 30 days. `tick --dry-run` says why it keeps each worktree. The script is at `tools/merge-desk/index.ts` only: the link at its old path is gone.

## 1.0.1

### Patch Changes

- 95ff4ec: The merge desk counts a flaky test only when the test failed and then passed with no new commit. Two pull requests that each break one test no longer open an issue and start a session. When a run passes on its third attempt, every test an earlier attempt failed on counts.

## 1.0.0

### Major Changes

- 642b9b9: The merge desk is a package with a version and a changelog. `version` prints the version, `status` names the installed one and `main`'s when that is newer, and the owner's list says what each newer version changes. `install` takes the script and its version from one commit and logs both. A copy older than the state it finds stops and says so. The commands the desk gives a session name its installed copy, so they work in a worktree of any age.
