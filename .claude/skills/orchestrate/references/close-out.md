# Closing out a project

Run once, when every phase's pull request has merged or been dropped. It leaves no file of the project in `main/`, and nothing worth keeping only in the archive.

## 1. Find the project's files

They sit untracked at the root of `/Users/ac/.work/osn.git/main`: `HANDOFF-<feature>*`, `ORCHESTRATE-<feature>*`, and any brief, plan or draft those name. A shared prefix is not proof: read the top of each file, and leave one that belongs to another project or that an open session still uses. When you cannot tell, leave it and name it to the owner.

`ORCHESTRATE.md` is shared by many projects. Only this project's blocks in it are yours, and only those whose task is merged or dropped. An open task stays where it is.

## 2. Sort each fact

Read the files through and send each fact to one place:

| The fact | Where it goes |
|---|---|
| Work not finished: a follow-up, a known gap, a step left for the owner | An issue, through `write-issue`, unless one already covers it. Check first that the work is still undone on `origin/main` |
| A decision that no pull request or issue records | The wiki, through `write-wiki` |
| Knowledge that passes the test below | The wiki, through `write-wiki` |
| Anything else: progress, commands run, shas, claims, what a session tried | Nowhere |

**The test for the wiki.** Someone would get something wrong without the fact, and could not readily find it in the code, the pull request or the issue. Both halves must hold.

An investigation, a measurement, a write-up or an evaluation may also go in when its result would save someone doing the work again. Write what was asked, what was found, how, and the date; leave out the session's story. A measured number takes the marker `write-wiki` §8 gives.

Most files leave nothing for the wiki. A close-out that adds no wiki text is a normal result: do not look for something to add.

**Private findings stay private.** These files name findings from `englishstreetventures/osn-tracker`. Nothing about one, its ID, title or detail, goes to the wiki, a public issue or a public pull request. Unfinished work on one goes to its own tracker issue.

Wiki text goes on a `docs/` branch and through a pull request like any other change. Move the files only once that branch is pushed and the issues are open.

## 3. Archive the files

Move them; never delete them. The archive folder is in the bare repository, beside the worktrees:

```bash
archive=/Users/ac/.work/osn.git/handoff-archive-$(date +%F)
mkdir -p "$archive"
git -C /Users/ac/.work/osn.git/main ls-files -- <file> …   # must print nothing: a tracked file is not yours to move
mv -n /Users/ac/.work/osn.git/main/<file> "$archive/"        # once per file; -n never overwrites
```

List `main/` afterwards. A file still there has a namesake in the archive: move it under its name with `-2` added.

For `ORCHESTRATE.md`, append this project's finished blocks to `$archive/ORCHESTRATE-<feature>-tasks.md`, check they are there, then remove them from `ORCHESTRATE.md` with Edit, a block at a time. Never write the whole file again: other sessions add to it. The owner's standing rules at its top stay.

An archive folder more than 30 days old, by the date in its name, may be deleted.

## 4. Report

Tell the owner, in the closing summary: the files archived and the folder, the issues opened, the wiki pages changed or "nothing for the wiki", and any file left because its project was unclear.
