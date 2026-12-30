# @tools/merge-desk

## 1.0.1

### Patch Changes

- 95ff4ec: The merge desk counts a flaky test only when the test failed and then passed with no new commit. Two pull requests that each break one test no longer open an issue and start a session. When a run passes on its third attempt, every test an earlier attempt failed on counts.

## 1.0.0

### Major Changes

- 642b9b9: The merge desk is a package with a version and a changelog. `version` prints the version, `status` names the installed one and `main`'s when that is newer, and the owner's list says what each newer version changes. `install` takes the script and its version from one commit and logs both. A copy older than the state it finds stops and says so. The commands the desk gives a session name its installed copy, so they work in a worktree of any age.
