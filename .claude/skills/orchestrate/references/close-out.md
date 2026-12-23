# Closing out a project

Run once, when every phase's pull request has merged or been dropped. It leaves no file of the project in `main/`, and nothing worth keeping only in the archive.

## 1. Find the project's files

They sit untracked at the root of `/Users/ac/.work/osn.git/main`: `HANDOFF-<feature>*`, `ORCHESTRATE-<feature>*`, and any brief, plan or draft those name. A shared prefix is not proof: read the top of each file, and leave one that belongs to another project or that an open session still uses. When you cannot tell, leave it and name it to the owner.

`ORCHESTRATE.md` is shared by many projects. A block in it is this project's when its `project:` line says so, or, with no such line, when its issue, branch or pull request is one the handoff names. A task label proves nothing: runs use the same ones again, and status lines can sit under another task's heading, so match line by line. Only blocks whose task is merged or dropped are yours to move. An open task, and any line you cannot place, stays where it is.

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

**Private findings stay private.** These files name findings from `englishstreetventures/osn-tracker`. Nothing about one, its ID, title or detail, goes to the wiki, a public issue or a public pull request. Unfinished work on one goes to its own tracker issue. The same holds for a security, performance or compliance gap the files describe that nobody has filed: it goes to the tracker, through `write-issue`, and nowhere public.

Wiki text goes through a pull request like any other change: a worktree on a new `docs/` branch from `origin/main` (`new-feat` Step 1), then `prep-pr`, and this session sees it merged. Move the files only once that pull request is open and the issues are filed.

## 3. Archive the files

Move them; never delete them. The archive folder is in the bare repository, beside the worktrees. Run this as one command, since `$archive` does not last into the next:

```bash
cd /Users/ac/.work/osn.git/main
archive=/Users/ac/.work/osn.git/handoff-archive-$(date +%F); mkdir -p "$archive"
for f in <file> <file>; do
  if git ls-files --error-unmatch -- "$f" >/dev/null 2>&1; then echo "tracked, left: $f"; continue; fi
  if [ -e "$archive/$f" ]; then echo "name taken, left: $f"; continue; fi
  mv -n "$f" "$archive/"
done
cp -n ORCHESTRATE.md "$archive/ORCHESTRATE-before-<feature>.md"; ls "$archive"
```

A file left because its name is taken goes in as `<name>-2.md`.

The copy of `ORCHESTRATE.md` holds this project's finished blocks, and is the way back if you remove a wrong line. Check that it is there, then remove the finished blocks from `ORCHESTRATE.md` itself with Edit, a block at a time. Never write the whole file again: other sessions add to it. The owner's standing rules stay, wherever in the file they sit.

An archive folder more than 30 days old, by the date in its name, may be deleted.

## 4. Report

Tell the owner, in the closing summary: the files archived and the folder, the issues opened, the wiki pages changed or "nothing for the wiki", and any file left because its project was unclear.
