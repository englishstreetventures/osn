---
name: setup-osn
description: Use when setting up or repairing a development environment for this repository on a machine — Bun at the pinned version, the GitHub CLI and its auth, SSH commit signing and the recommended git config, workspace dependencies, lefthook hooks, the TypeScript language server agents use and the portless dev proxy — and verifying it with the type-check, lint and format gates. Also the place to start when bun, gh, turbo or a hook is missing or the wrong version.
---

Set up the development environment for this repository: check each requirement in order, install or configure what is missing, verify with the three gates, and report every requirement's state.

## What this run must produce

A working tree in which `bun run typecheck`, `bun run lint` and `bun run fmt:check` all pass, and a final table — requirement, state found, action taken — so the user sees what changed on their machine. A requirement that could not be met stays in the table with the reason, never silently dropped.

## Read the tree first — versions live there, not here

Every pinned value comes from the repository, so this skill does not go stale when a version bumps:

```bash
cat .bun-version                                  # the Bun the repo runs on
jq -r .packageManager package.json                # must agree with .bun-version
cat lefthook.yml                                  # what the hooks actually run
sed -n 1,20p scripts/setup.sh                     # the non-interactive tail this skill hands off to
```

`wiki/conventions/devloop-urls.md` holds the portless setup and the named hosts; `lefthook.yml` holds the hooks. If any of those disagree with what is below, the tree wins.

## When a step cannot run

- **Not macOS** — skip Homebrew and Xcode; install Bun with `curl -fsSL https://bun.sh/install | bash -s "bun-v$(cat .bun-version)"` and `gh` with the distribution's package manager. iOS work is macOS-only; say so in the table.
- **No sudo** — the portless proxy cannot bind 443 or trust its CA; record it as not installed and give the command for later.
- **No network** — nothing installs. Verify what is present, run the gates if `node_modules` exists, and report the rest as blocked.
- **Non-interactive** — every step that changes global state (git config, SSH keys, the CA trust store, `/etc/hosts`) needs a yes. With no user, report what would change and do not change it. Installing into the repo (`bun install --frozen-lockfile`, `lefthook install`) is fine.

Never claim a gate passed that did not run here.

## Step 1 — Homebrew (macOS)

`which brew`; if absent, install with the script at `https://brew.sh` and add its shellenv line to the shell profile. Then `brew install gitleaks` (8.30.1 or later): the pre-commit secret scan runs it, and without it the hook prints one line and CI still gates.

## Step 2 — Bun at the pinned version

```bash
bun --version
```

If absent: `brew install bun`. If it does not print the version in `.bun-version`, install that exact version: `curl -fsSL https://bun.sh/install | bash -s "bun-v$(cat .bun-version)"`. Verify again; Turborepo, oxlint, lefthook and changesets all run through `bunx --bun`, so this one gate decides all of them.

## Step 3 — Xcode Command Line Tools (macOS; Swift work only)

`xcode-select -p`; if it errors, `xcode-select --install`. The Swift package at `shared/swift/OSNShared` and the iOS targets need full Xcode from the App Store, not the CLI tools alone — `xcodebuild -version` confirms it. Skip when the user does no native work, and say so.

## Step 4 — GitHub CLI

`gh --version`; if absent, `brew install gh`. Then three checks, because an installed `gh` is not a working one:

1. `gh auth status` — if not logged in, `gh auth login` (GitHub.com, HTTPS, browser)
2. `gh repo view englishstreetventures/osn` — a failure means the token lacks `repo`; `gh auth refresh -s repo`
3. `gh pr list` from the repo root — an empty list is a pass; an error is not

`gh` is what `prep-pr` opens pull requests with and `new-feat` files issues with. Moving a Project item needs the `project` scope as well: `gh auth refresh -s project`, when the user wants that.

## Step 5 — SSH commit signing

Simpler than GPG. Check for a key with `ls ~/.ssh/*.pub`; generate one if none: `ssh-keygen -t ed25519 -C "<email>"`. Then, with the user's yes at each step:

1. Add the public key to GitHub as a **Signing Key** (Settings → SSH and GPG keys → New SSH key, key type *Signing Key*) — separate from the auth key
2. `git config --global gpg.format ssh` and `git config --global user.signingkey ~/.ssh/id_ed25519.pub`
3. An allowed-signers file so local `git log --show-signature` verifies:
   ```bash
   printf '%s namespaces="git" %s\n' "$(git config --global user.email)" "$(cat ~/.ssh/id_ed25519.pub)" >> ~/.ssh/allowed_signers
   git config --global gpg.ssh.allowedSignersFile ~/.ssh/allowed_signers
   ```

## Step 6 — Git configuration

For each row: run the check; if unset, show the user what it does and ask before applying.

| Setting | Check | Apply | Why |
|---|---|---|---|
| `rerere.enabled` | `git config --global rerere.enabled` | `… true` | Replays a conflict resolution the next time the same conflict appears — long-lived branches rebase often here |
| `push.autoSetupRemote` | `git config --global push.autoSetupRemote` | `… true` | `git push` works on a new branch without `-u origin HEAD` |
| `pull.rebase` | `git config --global pull.rebase` | `… false` | Merge on `git pull`; no surprise rebases |
| `commit.gpgsign` | `git config --global commit.gpgsign` | `… true` | Signs every commit with the key from Step 5 — verified commits on GitHub |

Confirm with `git config --global --list | grep -E 'rerere|push.auto|pull.rebase|gpgsign'`.

## Step 7 — Dependencies, hooks and the gates

`scripts/setup.sh` is the non-interactive tail of this procedure and the thing to run once Bun is right:

```bash
bash scripts/setup.sh
```

It runs `bun install --frozen-lockfile`, `bunx --bun lefthook install`, `bun run scripts/bootstrap-bare-root.ts`, and then `bun run typecheck`, `bun run lint` and `bun run fmt:check`. A frozen install stops the script before the hooks are installed when `bun.lock` is behind the manifests: take main's lockfile with `git checkout refs/remotes/origin/main -- bun.lock`, then run it again. Rebasing the branch is the other way, and on a branch with an open pull request it waits for the owner's word (`AGENTS.md` §How work runs). Never fall back to a bare `bun install`.

The bootstrap step is the one that changes something outside the checkout. Where the worktrees are subdirectories of the repository — `~/.work/osn.git`, with `main/` inside it — that parent is not a worktree and holds none of this repository's agent configuration, so a session started there runs with no hooks, no skills and no `AGENTS.md`, and nothing says so. The script writes a `SessionStart` hook there telling such a session to stop, and links that directory's `.claude/skills` to `main`'s. It never overwrites a `settings.json` or a `settings.local.json` already there — it reports instead — and in an ordinary clone it writes nothing. Tell the user what it wrote, or why it wrote nothing.

The same script creates the `claude-mods` worktree beside `main/`, detached at `origin/main`, when it is missing; it never moves an existing one. The Claude Code mods load from that folder, and with it gone they stop loading and nothing says so. In any layout the script then prints a `WARNING` for each account whose `settings.json` names a mods folder that does not exist: pass that line to the user, since the script does not edit those files. `mods: refused` inside the Bash sandbox means git could not create a worktree there: run `bun run scripts/bootstrap-bare-root.ts` again outside it. The settings entry is in `wiki/conventions/agent-tooling.md` §Mods.

On the owner's Mac the hooks run from an installed copy of main's scripts. Give the user the install command in `wiki/conventions/agent-tooling.md` §The installed copy to run in their own terminal; never run it for them.

Read `lefthook.yml` for what the hooks do — as of this writing pre-commit runs oxlint and `bun fmt` in write mode with `stage_fixed`, and pre-push runs the type check, `bun audit --audit-level=high`, the audit-ignore expiry check and the release-age check — and tell the user, because a pre-push that refuses on an advisory reads like a broken hook to someone who was not told.

`bunfig.toml` sets a three-day `minimumReleaseAge`, so a package published yesterday will not install; that is the gate working, not a network fault.

**The TypeScript language server for agents.** Claude Code's `LSP` tool comes from the `ts-lsp` plugin in `tools/claude-ts-lsp`, which starts the session's own `node_modules/.bin/tsc --lsp --stdio` (TypeScript 7's built-in server; TypeScript 7 ships no `tsserver`, so `typescript-language-server` no longer works here). It runs from the worktree the session starts in, so it works only after `bun install` there. It installs at user scope, from the `main` worktree, and so needs a yes:

```bash
claude plugin uninstall typescript-lsp@claude-plugins-official --scope user   # if present: two servers would claim .ts
claude plugin marketplace add ~/.work/osn.git/main/tools/claude-ts-lsp
claude plugin install ts-lsp@osn-local --scope user
claude plugin list                                          # must show ts-lsp@osn-local enabled
```

The row is done only when the plugin shows enabled: with no enabled plugin, every agent runs without `LSP` and nothing says so. If Claude Code later offers to install the official `typescript-lsp` plugin, decline it ("Never for this plugin") for the same reason. The plugin is loaded in place from `main`, so a change to it there applies at the next session start. Do not add it to `.claude/settings.json`: a project-scope `enabledPlugins` entry turns a plugin on without installing it. Cloud sessions never start plugin language servers, so on the remote environment record this row as not applicable. When and when not to trust what `LSP` returns: `wiki/conventions/agent-tooling.md` §Code search.

If a gate fails, paste the shortest decisive lines into the table and keep going — a failing type check on a clean checkout of `main` is a finding for the user, not a reason to stop the setup.

## Step 8 — The dev proxy (optional, needs sudo)

Every dev server answers on a named HTTPS host through portless (`https://musubi.localhost`, `https://host.cire.localhost`, …). One-time setup binds port 443, adds a local CA to the trust store and writes an `/etc/hosts` block, so it asks for sudo and for the user's yes:

```bash
bunx portless proxy start     # or: bunx portless service install, to start at boot
bunx portless doctor          # proxy, routes, DNS, CA trust
```

That CA can intercept TLS for every host the machine talks to, which is why `portless` is tilde-pinned in `package.json` — a version bump is a change to review. `bunx portless clean` undoes all of it. To skip the proxy entirely: `PORTLESS=0 bun run dev` runs on the fixed ports.

## Step 9 — Report

The table, then one line: ready, or what is still blocked. Two rows are not about this machine's toolchain, and both use the words `bootstrap-bare-root` printed: **bare-root guard** — created, merged, unchanged, refused or nothing to do — and **mods** — created, unchanged, skipped, refused, or nothing to do in an ordinary clone, with any `WARNING` line. Homebrew dependencies for reference: `bun` (everything), `gh` (`prep-pr`, `new-feat`), `node` 22.23.4 or later (`astro build` refuses older; the `.astro` content mapper in the Astro sites' `typecheck` also runs on it, with Bun standing in when it is missing), Xcode CLT (Swift and iOS only).
